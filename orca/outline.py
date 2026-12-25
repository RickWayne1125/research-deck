"""Import a synced Research Deck outline without opening the server or modifying the project."""

import hashlib
import json
import os
import re
import stat
from contextlib import ExitStack
from pathlib import Path

_CACHE = ".research/outline/"
_LIMIT = 8 * 1024 * 1024
_KINDS = {"lit": "Survey", "code": "Coding", "fig": "Visualization", "exp": "Experiments"}
_TAG = re.compile(r"<!--\s*rd:(sec|item)\s+([a-z]+\.[A-Za-z0-9][A-Za-z0-9._-]*)\s*-->\s*$")
_HEADING = re.compile(r"##\s+(?:§\s*)?(\d+(?:\.\d+)*)\.?\s+(.+)")
_NUMBER = re.compile(r"\*\*(\d+(?:\.\d+)*)\*\*\s*(.+)")


def _read(root: Path, name: str) -> str:
    """Open each component relative to its parent fd. Reject symlinks, pipes and devices."""
    parts = name.split("/")
    if any(p in {"", ".", ".."} for p in parts) or "\\" in name or ":" in name or "\0" in name:
        raise ValueError("Expected a project-relative outline path")
    with ExitStack() as stack:
        flags = os.O_RDONLY | os.O_NOFOLLOW
        parent = os.open(root, flags | os.O_DIRECTORY)
        stack.callback(os.close, parent)
        for part in parts[:-1]:
            parent = os.open(part, flags | os.O_DIRECTORY, dir_fd=parent)
            stack.callback(os.close, parent)
        fd = os.open(parts[-1], flags | os.O_NONBLOCK, dir_fd=parent)
        stack.callback(os.close, fd)
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError("Expected a regular file")
        data = stack.enter_context(os.fdopen(fd, "rb", closefd=False)).read(_LIMIT + 1)
        if len(data) > _LIMIT:
            raise ValueError("Outline file exceeds 8 MiB")
        return data.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")


def _snapshot(root: Path) -> tuple[str, str, list]:
    state = json.loads(_read(root, _CACHE + "file.json"))
    if not isinstance(state, dict) or state.get("error"):
        raise ValueError("Resolve outline sync errors in Research Deck before importing")
    name = state.get("path")
    if not isinstance(name, str) or not name.lower().endswith((".md", ".markdown")):
        raise ValueError("Expected a Markdown outline")
    text = _read(root, name)
    if hashlib.sha256(text.encode()).hexdigest() != state.get("sha") or state.get("text", text) != text:
        raise ValueError("Outline changed since the last sync. Sync in Research Deck first")
    try:
        records = json.loads(_read(root, _CACHE + "tasks.json"))
    except FileNotFoundError:
        # Research Deck creates the task file only on the first task edit.
        records = {"tasks": []}
    if not isinstance(records, dict) or records.get("version", 1) != 1 or not isinstance(records.get("tasks"), list):
        raise ValueError("Invalid outline task cache")
    return text, "zh" if state.get("lang") == "zh" else "en", records["tasks"]


def _sections(text: str) -> list[dict]:
    sections = []
    seen = set()
    for line, raw in enumerate(text.split("\n"), 1):
        tag = _TAG.search(raw)
        if not tag:
            if re.search(r"<!--\s*rd:(?:sec|item)\b", raw) or (sections and raw.lstrip().startswith("## ")):
                raise ValueError(f"Invalid outline tag on line {line}")
            continue
        kind, key = tag.groups()
        body = raw[: tag.start()].strip()
        if key in seen or "<!-- rd:" in body:
            raise ValueError(f"Duplicate outline tag on line {line}")
        seen.add(key)
        if kind == "sec":
            heading = _HEADING.fullmatch(body)
            if not heading or not key.startswith("sec."):
                raise ValueError(f"Invalid section on line {line}")
            num, title = heading.groups()
            sections.append({"num": num, "id": key, "title": title, "line": line, "items": []})
        else:
            body = re.sub(r"^(?:[-*+]|\d+[.)])\s+", "", body)
            if not sections or not key.startswith("claim.") or not body:
                raise ValueError(f"Invalid item on line {line}")
            # Fork directions are tagged but have no number in the Markdown.
            numbered = _NUMBER.fullmatch(body)
            num, content = numbered.groups() if numbered else (f"L{line}", body)
            sections[-1]["items"].append({"num": num, "id": key, "s": content, "line": line})
    return sections


def _tasks(records: list, keys: dict[str, str], zh: bool) -> tuple[list, list]:
    tasks, old = [], []
    seen = set()
    for rec in records:
        if not isinstance(rec, dict):
            raise ValueError("Invalid outline task")
        tid, title, code, status, items = (rec.get(k) for k in ("id", "title", "type", "status", "items"))
        if (
            not all(isinstance(s, str) and s.strip() for s in (tid, title, code, status))
            or tid in seen
            or code not in _KINDS
            or status not in {"todo", "doing", "blocked", "done", "sugg"}
            or not isinstance(items, list)
            or not all(isinstance(i, str) and i.startswith("claim.") for i in items)
        ):
            raise ValueError("Invalid or duplicate outline task")
        seen.add(tid)
        old.append({"id": tid, "title": title, "type": code, "status": status, "items": items})
        refs = list(dict.fromkeys(keys[i] for i in items if i in keys))
        if not refs:
            continue  # Keep detached tasks only in the archive.
        tasks.append(
            {
                "key": f"T{len(tasks) + 1}",
                "title": title,
                "kind": _KINDS[code],
                "refs": refs,
                "state": "wait",
                "owner": "Research" if code == "lit" else "Engineering",
                "accept": "请确认范围和验收条件。" if zh else "Confirm scope and acceptance criteria.",
                "src": f"Research Deck · {tid}",
                "explicit": True,
                "needs": [],
                "note": "",
                "evidence": "",
                "version": "",
                "seq": 0,
            }
        )
    return tasks, old


def from_outline(project: Path, title: str) -> dict:
    """Build an unstarted board. The caller supplies the project key and update timestamp."""
    if not isinstance(title, str) or not title.strip():
        raise ValueError("Provide a board title")
    try:
        text, lang, records = _snapshot(project.resolve(strict=True))
    except OSError as exc:
        raise ValueError("Cannot read outline files. Use regular files within the selected project") from exc
    zh = lang == "zh"
    sections = _sections(text)
    stories, stages, keys = [], [], {}
    for index, section in enumerate(sections):
        stages.append({"title": section["title"], "goal": ""})
        for item in section["items"]:
            key = keys[item["id"]] = f"Q{len(stories) + 1}"
            stories.append(
                {
                    "key": key,
                    "stage": index,
                    "loc": f"§{item['num']} · {section['title']}",
                    "title": item["s"],
                    "context": "",
                    "goal": "",
                    "source": f"{item['id']} · L{item['line']}",
                    "prev": [],
                    "legacy": [item["num"]],
                }
            )
    if not stories:
        raise ValueError("No tagged outline items found")
    tasks, old = _tasks(records, keys, zh)
    return {
        "schema": 1,
        "lang": lang,
        "title": title,
        "revision": 0,
        "current": stories[0]["stage"],
        "stages": stages,
        "stories": stories,
        "tasks": tasks,
        "events": [],
        "sections": sections,
        "old": old,
        "summary": (
            "从 Research Deck 导入。阶段与任务待确认，原状态仅供参考。"
            if zh
            else "Imported from Research Deck. Confirm stages and tasks before use. Original statuses are archived."
        ),
    }
