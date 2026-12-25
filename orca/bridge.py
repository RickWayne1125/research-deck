"""A local read-only companion for Orca's paired browser and opt-in progress sync."""

import argparse
import hashlib
import json
import os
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
    "/mobile.js": ("mobile.js", "text/javascript"),
}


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


def sync(path, config):
    doc = read(path)
    incoming, offline, rejected = [], [], []
    for role in ROLES:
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
                        changed += int(apply(path, role, line))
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


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # No chat text, URLs or headers in logs.

    def setup(self):
        super().setup()
        self.connection.settimeout(6)

    def respond(self, code, body=b"", typ="text/plain"):
        self.send_response(code)
        self.send_header("Content-Type", typ + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header(
            "Content-Security-Policy",
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; "
            "img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        )
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Deck-Sync", self.server.sync_state)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if self.headers.get("Host") != host or self.headers.get("Origin", "http://" + host) != "http://" + host:
            return self.respond(403)
        if self.path == "/board":
            key = self.headers.get("X-Deck-Key", "")
            if self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin" or not secrets.compare_digest(
                key.encode(), self.server.config["key"].encode()
            ):
                return self.respond(403)
            try:
                data = json.dumps(read(self.server.board), ensure_ascii=False, allow_nan=False).encode()
            except (OSError, ValueError, KeyError, TypeError):
                return self.respond(503)
            return self.respond(200, data, "application/json")
        if self.path in ASSETS:
            file, typ = ASSETS[self.path]
            return self.respond(200, (HERE / file).read_bytes(), typ)
        return self.respond(404)


def load_config(path):
    if path.is_symlink() or path.stat().st_mode & 0o077:
        raise ValueError("Use a private configuration file (chmod 600)")
    config = json.loads(path.read_text(encoding="utf8"))
    if not isinstance(config["key"], str) or len(config["key"]) < 32 or not config["key"].isalnum() or not config["key"].isascii():
        raise ValueError("Set a private random key of 32 or more alphanumeric characters")
    if type(config["port"]) is not int or not 1024 <= config["port"] <= 65535:
        raise ValueError("Invalid loopback port")
    if "bots" in config:
        bots = config["bots"]
        if set(bots) != set(ROLES) or len(set(bots.values())) != 4 or not all(isinstance(v, str) and v.strip() for v in bots.values()):
            raise ValueError("Assign four distinct bot names")
        if not Path(config["orca"]).is_absolute():
            raise ValueError("Use an absolute path to the Orca CLI")
    return config


def serve(path, config):
    read(path)
    stop = threading.Event()
    with ThreadingHTTPServer(("127.0.0.1", config["port"]), Handler) as server:
        server.board = path
        server.config = config
        server.sync_state = "disabled"
        if "bots" in config:
            server.sync_state = "offline"
            threading.Thread(target=watch, args=(server, stop), daemon=True).start()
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
            print(t["key"], t["seq"], t["owner"], t["state"], t["title"], f"[stages={labels}]")
    elif args.cmd == "report":
        print("Updated" if apply(args.board, args.role, args.record) else "Already applied")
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
