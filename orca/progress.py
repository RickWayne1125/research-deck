"""Local, versioned progress ledger embedded in a single atomically replaced document.

Orca and its bots share one OS account. Role checks guard against mistakes, not
a malicious local process. Only the optional bridge looks up bot identities.
"""

import fcntl
import hashlib
import json
import os
import re
import secrets
import tempfile
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

ROLES = ("Lead", "Research", "Engineering", "Reviewer")
CATEGORIES = ("Writing", "Coding", "Experiments", "Visualization", "Survey")
# One complete record at the start of a bot reply. Never interpret the prose.
WIRE = re.compile(
    r"RD1\|([0-9a-f]{10})\|([A-Za-z0-9_-]{1,20})\|([0-9]{1,7})\|"
    r"(start|update|block|submit|pass|changes|close|reopen|release)\|"
    r"(-|[0-9a-f]{64})\|([A-Za-z0-9_./#-]{1,36})\|([^|\r\n\x00-\x1f]{1,80})\|END(?=\s|$)"
)


def now():
    return datetime.now(UTC).isoformat(timespec="seconds")


@contextmanager
def exclusive(path):
    if path.is_symlink():
        raise ValueError("Use a real local roadmap file")
    fd = os.open(str(path) + ".lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "rb+") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def save(path, doc):
    raw = json.dumps(doc, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf8") as tmp:
        try:
            tmp.write(raw)
            tmp.flush()
            os.fsync(tmp.fileno())
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def tasks(doc):
    return {t["key"]: t for t in doc["tasks"]}


def validate(doc):
    if doc["schema"] != 1 or doc["lang"] not in ("zh", "en") or not 0 <= doc["current"] < len(doc["stages"]):
        raise ValueError("Invalid board header")
    items = tasks(doc)
    stories = {s["key"] for s in doc["stories"]}
    if len(items) != len(doc["tasks"]) or len(stories) != len(doc["stories"]):
        raise ValueError("Duplicate key")
    for story in doc["stories"]:
        if not 0 <= story["stage"] < len(doc["stages"]) or not set(story["prev"]) <= stories:
            raise ValueError("Invalid question")
    for key, t in items.items():
        if not re.fullmatch("[A-Za-z0-9_-]{1,20}", key) or t["owner"] not in ROLES[1:3] or t["kind"] not in CATEGORIES:
            raise ValueError("Invalid task")
        if not t["refs"] or not set(t["refs"]) <= stories or not set(t["needs"]) <= items.keys():
            raise ValueError("Unknown question or dependency")
        if t["state"] not in {"wait", "ready", "blocked", "later", "doing", "review", "changes", "verified", "done"}:
            raise ValueError("Unknown state")
        if type(t["seq"]) is not int or t["seq"] < 0:
            raise ValueError("Invalid sequence number")
    remaining = set(items)
    while remaining:
        roots = {k for k in remaining if remaining.isdisjoint(items[k]["needs"])}
        if not roots:
            raise ValueError("Cyclic dependencies")
        remaining -= roots


def init(path, board):
    validate(board)
    if not path.name.endswith(".roadmap.json") or board["events"] or board["revision"]:
        raise ValueError("Use a new .roadmap.json board")
    with exclusive(path):
        if path.exists():
            raise FileExistsError(path)
        board.update(project=secrets.token_hex(5), updated=now())
        save(path, board)


def read(path):
    if path.is_symlink():
        raise ValueError("Unexpected symlink")
    doc = json.loads(path.read_text(encoding="utf8"))
    validate(doc)
    return doc


def transition(items, t, role, action, version, evidence):
    state = t["state"]
    lead = role == "Lead"
    owner = role == t["owner"]
    ready = all(items[k]["state"] == "done" for k in t["needs"])
    if action in {"submit", "pass", "changes", "close"}:
        if not version or not evidence:
            raise ValueError("A SHA-256 version and evidence locator are required")
        if action != "submit" and version != t["version"]:
            raise ValueError("Mismatched delivery")
    elif version or evidence:
        raise ValueError("No version or evidence expected")
    if owner and action == "submit" and state == "doing" and ready:
        t["version"] = version
        t["evidence"] = evidence
        return "review"
    if role == "Reviewer" and state == "review" and action in {"pass", "changes"} and ready:
        return "verified" if action == "pass" else "changes"
    if lead and action == "close" and state == "verified" and ready:
        return "done"
    if lead and action == "reopen" and state in {"done", "review", "verified"}:
        return "changes"
    if lead and action == "release" and state in {"blocked", "wait", "later"} and ready:
        return "ready"
    if (lead or owner) and action == "block" and state in {"ready", "doing", "changes"}:
        return "blocked"
    if (lead or owner) and ready:
        if action == "start" and state in {"ready", "changes"}:
            t.update(version="", evidence="")
            return "doing"
        if action == "update" and state == "doing":
            return "doing"
    raise ValueError("Role, dependencies or state do not allow this action")


def apply(path, role, text, *, guard=None):
    """Return True for a new event. Reject stale, conflicting or incomplete records."""
    match = WIRE.match(text)
    if not match or role not in ROLES:
        raise ValueError("Invalid progress line or role")
    board, key, seq, action, digest, ref, note = match.groups()
    version = "" if digest == "-" else digest
    evidence = "" if ref == "-" else ref
    if ".." in evidence or evidence.startswith("/") or not note.strip():
        raise ValueError("Use a short relative reference and note")
    eid = hashlib.sha256((role + " " + match[0]).encode()).hexdigest()
    with exclusive(path):
        doc = read(path)
        items = tasks(doc)
        if board != doc["project"] or key not in items:
            raise ValueError("Wrong board or task")
        if any(event["id"] == eid for event in doc["events"]):
            return False
        t = items[key]
        if int(seq) != t["seq"]:
            raise ValueError("Stale sequence")
        if doc.get("twoBots") and guard is None:
            raise ValueError("Use the two-Home reporting adapter")
        trace = guard(doc,t,action,version) if guard else {}
        state = transition(items, t, role, action, version, evidence)
        at = now()
        t.update(state=state, note=note, seq=t["seq"] + 1)
        doc.update(revision=doc["revision"] + 1, updated=at)
        doc["events"].append(
            {
                **trace,
                "id": eid,
                "at": at,
                "role": role,
                "task": key,
                "seq": t["seq"],
                "action": action,
                "state": state,
                "note": note,
                "version": version,
                "evidence": evidence,
            }
        )
        # Reopening invalidates only dependent work. Never start or approve it.
        if action == "reopen":
            invalid = {key}
            while True:
                downstream = {k for k, v in items.items() if invalid.intersection(v["needs"])} - invalid
                if not downstream:
                    break
                for k in sorted(downstream):
                    dep = items[k]
                    dep.update(seq=dep["seq"] + 1, state="blocked", note="Recheck / 需复核 · " + key, version="", evidence="")
                    doc["events"].append(
                        {
                            "id": eid + "-" + k,
                            "at": at,
                            "role": "Lead",
                            "task": k,
                            "seq": dep["seq"],
                            "action": "invalidate",
                            "state": "blocked",
                            "note": dep["note"],
                            "version": "",
                            "evidence": "",
                        }
                    )
                invalid |= downstream
        save(path, doc)
        return True
