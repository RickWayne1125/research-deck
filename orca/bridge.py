"""Loopback companion for Orca's paired browser, opt-in progress sync and task control."""

import argparse
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .progress import ROLES, WIRE, apply, exclusive, init, read, save, tasks
from .sample import example

HERE = Path(__file__).resolve().parent
ASSETS = {
    "/": ("mobile.html", "text/html"),
    "/view.css": ("roadmap/view.css", "text/css"),
    "/view.js": ("roadmap/view.js", "text/javascript"),
    "/dag.js": ("roadmap/dag.js", "text/javascript"),
    "/controls.js": ("roadmap/controls.js", "text/javascript"),
    "/controls.css": ("roadmap/controls.css", "text/css"),
    "/mobile.js": ("mobile.js", "text/javascript"),
}
# Serve static scripts together. Six simultaneous subresource connections
# can lose the final bootstrap script when the embedded browser reloads.
MOBILE_SCRIPTS = ("/view.js", "/dag.js", "/controls.js", "/mobile.js")
MAX_ACTION = 16 * 1024
THEME_COLORS = frozenset(
    "background foreground card card-foreground popover popover-foreground primary primary-foreground "
    "secondary secondary-foreground muted muted-foreground accent accent-foreground destructive destructive-foreground border input ring".split()
)
THEME_COLOR = re.compile(
    r"#(?:[a-fA-F0-9]{3,4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})|(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\([0-9+.,% eE/-]+\)|"
    r"color\((?:srgb|display-p3) [0-9+.% eE/-]+\)|transparent|black|white"
)


def theme_header(palette, key):
    """Encode only known, static Orca theme values. Never store a style sheet or board content."""
    if not isinstance(palette, dict) or set(palette) != {"mode", "vars"} or palette["mode"] not in ("light", "dark"):
        raise ValueError("Invalid mode")
    tokens = palette["vars"]
    if not isinstance(tokens, dict) or not {"background", "foreground"} <= tokens.keys():
        raise ValueError("Missing colors")
    for name, value in tokens.items():
        if not isinstance(value, str) or not value or key in value:
            raise ValueError("Invalid value")
        if name in THEME_COLORS:
            valid = len(value) <= 120 and THEME_COLOR.fullmatch(value)
        elif name in ("font-sans", "font-mono"):
            valid = len(value) <= 512 and re.fullmatch(r"""[\w '",.-]+""", value)
        elif name == "radius":
            valid = re.fullmatch(r"(?:0|(?:[0-9]{1,3}|[0-9]{0,3}\.[0-9]{1,6})(?:px|rem|em))", value)
        else:
            valid = False
        if not valid:
            raise ValueError("Invalid theme token")
    encoded = json.dumps(palette, ensure_ascii=True, separators=(",", ":"))
    if len(encoded) > 4096:
        raise ValueError("Theme too large")
    return encoded


class LoopbackServer(ThreadingHTTPServer):
    request_queue_size = 32
    palette = "none"  # Per-instance after first publication. Never persist theme data in the project.


def records(orca, name, project):
    # Never drain an orchestration inbox. Ignore user input and free-form replies.
    raw = subprocess.run(
        [str(orca), "bot", "chats", "--environment", "local", "--bot", name, "--json"],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=8,
        check=True,
    )
    result = json.loads(raw.stdout)["result"]
    if result["bot"] != name or not isinstance(result["chats"], list):
        raise ValueError("Unexpected bot")
    found = []
    for chat in result["chats"]:
        if not isinstance(chat, dict):
            raise ValueError("Malformed preview")
        marker = WIRE.match(chat.get("lastSaid") or "")
        if marker and marker[1] == project:
            found.append((int(marker[3]), marker[2], marker[4], marker[0]))
    return found


def report(path, config, role, line, *, from_chat=False):
    if config.get("twoBots") is True:
        from .collaboration import record
        return record(path,config,role,line,from_chat=from_chat)
    return apply(path,role,line)


def sync(path, config):
    doc = read(path)
    incoming, offline, rejected = [], [], []
    for role in (("Lead","Engineering") if config.get("twoBots") is True else ROLES):
        try:
            for seq, task, action, line in records(config["orca"], config["bots"][role], doc["project"]):
                incoming.append((seq, role, task, action, line))
        except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
            offline.append(role)
    # A stale preview must never execute just because an unrelated dependency later clears.
    # Keep only fingerprints of declined records. A direct CLI report is an explicit retry.
    changed = 0
    if incoming:
        quarantine = path.with_name(path.name + ".declined")
        with exclusive(quarantine):
            denied = set(json.loads(quarantine.read_text(encoding="utf8"))) if quarantine.exists() else set()
            for seq, role, task, action, line in sorted(incoming):
                fingerprint = hashlib.sha256((role + " " + line).encode()).hexdigest()
                current = tasks(read(path)).get(task)
                if current and seq < current["seq"]:
                    continue
                if fingerprint not in denied:
                    try:
                        changed += int(report(path, config, role, line, from_chat=True))
                        continue
                    except ValueError:
                        denied.add(fingerprint)
                        save(quarantine, sorted(denied))
                rejected.append(f"{role}/{task}/{seq}/{action}")
    return changed, rejected, offline


def watch(server, stop):
    while not stop.is_set():
        try:
            changed, rejected, offline = sync(server.board, server.config)
            if changed or (rejected, offline) != getattr(server, "last_status", ([], [])):
                print(f"Progress updates {changed}, rejected {rejected}, offline {offline}", flush=True)
            server.last_status = rejected, offline
            server.sync_state = "offline" if offline else "rejected" if rejected else "ok"
        except Exception as exc:  # The long-lived watcher must recover even from unexpected host errors.
            if server.sync_state != "offline":
                print("Sync offline. Check the local board:", type(exc).__name__, file=sys.stderr, flush=True)
            server.sync_state = "offline"
        stop.wait(15)


def controls(config, doc):
    project = config.get("project")
    return config.get("control") is True and bool(project) and project == doc.get("project")


def watch_native(server, stop):
    # Worker checks must not hold up the independent progress watcher.
    while not stop.is_set():
        try:
            from .control import reconcile

            if not controls(server.config, read(server.board)):
                raise ValueError("Board changed")
            reconcile(server.board, server.config)
            server.native_offline = False
        except Exception as exc:
            if not getattr(server, "native_offline", False):
                print("Native sync offline:", type(exc).__name__, file=sys.stderr, flush=True)
            server.native_offline = True
        stop.wait(6)


def provider_labels(config):
    """A missing label must not block dispatch, or stand in for an admitted author."""
    from .collaboration import defaults, home_provider
    labels = {}
    roles = ("Lead","Engineering") if config.get("twoBots") is True else ("Lead",)
    for role in roles:
        try:
            labels[role.lower() + "Provider"] = home_provider(config, role)
        except Exception:
            continue
    try:
        labels.update(defaults(config))
    except Exception:
        pass
    return labels


def watch_collaboration(server, stop):
    from .collaboration import tick
    cycle = 0
    while not stop.is_set():
        if cycle % 4 == 0:
            server.providers = provider_labels(server.config)
        cycle += 1
        try:
            tick(server.board, server.config)
            server.collab_offline = False
        except Exception as exc:
            if not getattr(server, "collab_offline", False):
                print("Collaboration queue paused:", type(exc).__name__, file=sys.stderr, flush=True)
            server.collab_offline = True
        stop.wait(8)


def unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("Duplicate field")
    return fields


def invalid_constant(_):
    raise ValueError("Invalid JSON number")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # No chat text, URLs or headers in logs.

    def setup(self):
        super().setup()
        self.connection.settimeout(6)

    def respond(self, code, body=b"", typ="text/plain", *, enabled=False):
        self.send_response(code)
        self.send_header("Content-Type", typ + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; "
            "img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Deck-Sync", "offline" if getattr(self.server, "native_offline", False) else self.server.sync_state)
        self.send_header("X-Deck-Control", "on" if enabled else "off")
        if enabled and self.path == "/board" and code == 200:
            self.send_header("X-Deck-Theme", self.server.palette)
        self.end_headers()
        self.wfile.write(body)

    def origin_ok(self, *, required):
        host = f"127.0.0.1:{self.server.server_port}"
        origin = "http://" + host
        return self.headers.get_all("Host") == [host] and self.headers.get_all("Origin", [] if required else [origin]) == [origin]

    def authorized(self):
        keys = self.headers.get_all("X-Deck-Key", [])
        return (
            len(keys) == 1
            and self.headers.get_all("Sec-Fetch-Site", ["same-origin"]) == ["same-origin"]
            and secrets.compare_digest(keys[0].encode(), self.server.config["key"].encode())
        )

    def board_response(self, doc):
        if self.server.config.get("collaboration") is True:
            from .collaboration import project
            try:
                doc = project(doc, self.server.config)
                if doc.get("collaborationEnabled"):
                    doc.update(getattr(self.server, "providers", {}))
            except Exception:
                doc.pop("collaborationEnabled", None)

        data = json.dumps(doc, ensure_ascii=False, allow_nan=False).encode()
        return self.respond(200, data, "application/json", enabled=controls(self.server.config, doc))

    def failure(self, status, message):
        return self.respond(status, json.dumps({"error": message}).encode(), "application/json")

    def do_GET(self):
        if not self.origin_ok(required=False):
            return self.respond(403)
        if self.path == "/board":
            if not self.authorized():
                return self.respond(403)
            try:
                return self.board_response(read(self.server.board))
            except (OSError, ValueError, KeyError, TypeError):
                return self.respond(503)
        if self.path == "/deck.js":
            bundle = b"\n;\n".join((HERE / ASSETS[key][0]).read_bytes() for key in MOBILE_SCRIPTS)
            return self.respond(200, bundle, "text/javascript")
        if self.path in ASSETS:
            file, typ = ASSETS[self.path]
            return self.respond(200, (HERE / file).read_bytes(), typ)
        return self.respond(404)

    def do_POST(self):
        self.close_connection = True
        if self.path not in ("/action", "/theme"):
            return self.failure(404, "Unknown endpoint")
        if not self.origin_ok(required=True) or not self.authorized() or self.server.config.get("control") is not True:
            return self.failure(403, "Access denied")
        names = [name.lower() for name in self.headers]
        if (
            self.headers.defects
            or len(names) != len(set(names))
            or {"transfer-encoding", "content-encoding", "expect", "trailer"} & set(names)
        ):
            return self.failure(400, "Invalid headers")
        if not re.fullmatch(r"application/json(?:\s*;\s*charset=utf-8)?", self.headers.get("Content-Type", ""), re.I):
            return self.failure(415, "Expected JSON")
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch("[1-9][0-9]{0,8}", length):
            return self.failure(400, "Invalid length")
        if int(length) > MAX_ACTION:
            return self.failure(413, "Action too large")
        try:
            raw = self.rfile.read(int(length))
            if len(raw) != int(length):
                raise ValueError("Truncated request")
            action = json.loads(raw.decode(), object_pairs_hook=unique_fields, parse_constant=invalid_constant)
            if not isinstance(action, dict):
                raise ValueError("Expected object")
            # Reject escaped lone surrogates and overflowing numeric literals before dispatch.
            json.dumps(action, ensure_ascii=False, allow_nan=False).encode()
        except (ValueError, OSError, RecursionError):
            return self.failure(400, "Invalid action")
        try:
            if not controls(self.server.config, action) or not controls(self.server.config, read(self.server.board)):
                return self.failure(403, "Project mismatch")
            if self.path == "/theme":
                if set(action) != {"project", "theme"}:
                    return self.failure(400, "Invalid theme request")
                try:
                    self.server.palette = theme_header(action["theme"], self.server.config["key"])
                except ValueError:
                    return self.failure(400, "Invalid theme")
                return self.respond(200, b'{"ok":true}', "application/json")
            if action.get("op") == "collaborate":
                if self.server.config.get("collaboration") is not True:
                    return self.failure(403, "Collaboration disabled")
                from .collaboration import request
            else:
                from .control import request

            try:
                doc = request(self.server.board, self.server.config, action)
            except ValueError as exc:
                return self.failure(409, str(exc))
            return self.board_response(doc)
        except Exception:
            return self.failure(503, "Check task state before retrying")


def load_config(path):
    if path.is_symlink() or path.stat().st_mode & 0o077:
        raise ValueError("Use a private configuration file (chmod 600)")
    config = json.loads(path.read_text(encoding="utf8"))
    if not isinstance(config["key"], str) or len(config["key"]) < 32 or not config["key"].isalnum() or not config["key"].isascii():
        raise ValueError("Set a private random key of 32 or more alphanumeric characters")
    if type(config["port"]) is not int or not 1024 <= config["port"] <= 65535:
        raise ValueError("Invalid loopback port")
    if "collaborationSkill" in config:
        from .collaboration import skill_reference

        skill_reference(config)
    if "bots" in config:
        bots = config["bots"]
        roles = ("Lead","Engineering") if config.get("twoBots") is True else ROLES
        if set(bots) != set(roles) or len(set(bots.values())) != len(roles) or not all(isinstance(v, str) and v.strip() for v in bots.values()):
            raise ValueError("Assign distinct bot names for all configured roles")
        if config.get("twoBots") is True:
            from .control import check_bot_scope, worker_choice
            from .progress import CATEGORIES
            check_bot_scope(config)
            for kind in CATEGORIES:
                worker_choice(config, {"kind":kind})
        if not Path(config["orca"]).is_absolute():
            raise ValueError("Use an absolute path to the Orca CLI")
    return config


def serve(path, config):
    doc = read(path)
    if config.get("control") is True and not controls(config, doc):
        raise ValueError("Check the control project before serving")
    stop = threading.Event()
    with LoopbackServer(("127.0.0.1", config["port"]), Handler) as server:
        server.board = path
        server.config = config
        server.sync_state = "disabled"
        if "bots" in config:
            server.sync_state = "offline"
            threading.Thread(target=watch, args=(server, stop), daemon=True).start()
        if controls(config, doc):
            threading.Thread(target=watch_native, args=(server, stop), daemon=True).start()
        if controls(config, doc) and config.get("collaboration") is True:
            threading.Thread(target=watch_collaboration, args=(server, stop), daemon=True).start()
        try:
            server.serve_forever()
        finally:
            stop.set()


def main():
    p = argparse.ArgumentParser(description=__doc__)
    commands = p.add_subparsers(dest="cmd", required=True)
    for name in ("init", "show", "report", "serve", "sync", "link"):
        sub = commands.add_parser(name)
        if name != "link":
            sub.add_argument("board", type=Path)
        if name == "init":
            sub.add_argument("--outline", type=Path)
            sub.add_argument("--title", default="Paper roadmap")
        if name == "show":
            sub.add_argument("--current", action="store_true", help="Only tasks linked to the current stage")
        if name == "report":
            sub.add_argument("role", choices=ROLES)
            sub.add_argument("record")
            sub.add_argument("--config",type=Path)
        if name in {"serve", "sync", "link"}:
            sub.add_argument("config", type=Path)
    args = p.parse_args()
    if args.cmd == "init":
        if args.outline:
            from .outline import from_outline

            board = from_outline(args.outline, args.title)
        else:
            board = example()
        init(args.board, board)
        print("Created", board["project"])
    elif args.cmd == "show":
        board = read(args.board)
        print(board["title"], board["project"], board["updated"])
        current = board["current"]
        stages = {story["key"]: story["stage"] for story in board["stories"]}
        print("Current stage", current + 1, board["stages"][current]["title"], "| scope", "current" if args.current else "all")
        for t in board["tasks"]:
            linked = {stages[key] for key in t["refs"]}
            if args.current and current not in linked:
                continue
            labels = ",".join(str(i + 1) for i in sorted(linked))
            owner = "Research Lead" if board.get("twoBots") and t["owner"]=="Research" else t["owner"]
            print(t["key"], t["seq"], owner, t["state"], t["title"], f"[stages={labels}]")
    elif args.cmd == "report":
        config = load_config(args.config) if args.config else {}
        print("Updated" if report(args.board,config,args.role,args.record) else "Already applied")
    else:
        config = load_config(args.config)
        if args.cmd == "link":
            print(f"http://127.0.0.1:{config['port']}/#{config['key']}")
        elif args.cmd == "sync":
            if "bots" not in config:
                p.error("Sync requires bots and orca in the configuration")
            print("Updated, rejected, offline:", sync(args.board, config))
        else:
            serve(args.board, config)


if __name__ == "__main__":
    os.umask(0o077)
    main()
