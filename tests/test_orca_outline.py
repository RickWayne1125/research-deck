"""Read-only imports from fictional Research Deck projects."""

import hashlib
import json

import pytest
from orca.outline import from_outline

MARKDOWN = """# A tiny stationery study
## 2 Summary <!-- rd:sec sec.summary -->
## 3.1 Test <!-- rd:sec sec.test -->
- **3.1.1** Try a pencil. <!-- rd:item claim.pencil -->
  - ↳ Direction 1 (chosen): Try a pen. <!-- rd:item claim.pen -->
## 5 评估 <!-- rd:sec sec.eval -->
- **5.1** 比较笔迹。 <!-- rd:item claim.ink -->
"""


def project(tmp_path, text=MARKDOWN, **kwargs):
    root = tmp_path / "study"
    cache = root / ".research" / "outline"
    cache.mkdir(parents=True)
    (root / "notes").mkdir()
    (root / "notes/plan.md").write_bytes(text.replace("\n", "\r\n").encode())
    state = {"path": "notes/plan.md", "sha": hashlib.sha256(text.encode()).hexdigest(), "text": text, **kwargs}
    (cache / "file.json").write_text(json.dumps(state), encoding="utf-8")
    return root, cache


def test_sections_items_and_task_references(tmp_path):
    root, cache = project(tmp_path, lang="zh")
    template = {
        "type": "lit",
        "id": "t-7f1131",
        "title": "Find definitions",
        "status": "done",
        "items": ["claim.pen", "claim.ink", "claim.pencil", "claim.ink", "claim.retired"],
        "links": {"path": "private"},
        "note": "private",
        "assignee": "private",
        "by": "private",
    }
    records = [template, {**template, "id": "t-afa122", "items": []}]
    for i, code in enumerate(("code", "fig", "exp")):
        records.append({**template, "type": code, "id": f"t-a5511{i}", "items": ["claim.pencil"]})
    (cache / "tasks.json").write_text(json.dumps({"version": 1, "tasks": records}), encoding="utf-8")

    def contents():
        return {f: f.read_bytes() for f in root.rglob("*") if f.is_file()}

    before = contents()
    board = from_outline(root, "Stationery")
    assert contents() == before
    assert board["title"] == "Stationery" and board["lang"] == "zh"
    assert board["revision"] == 0 and board["events"] == [] and board["current"] == 1
    assert [s["title"] for s in board["stages"]] == ["Summary", "Test", "评估"]
    assert [s["num"] for s in board["sections"]] == ["2", "3.1", "5"]
    assert board["sections"][1]["id"] == "sec.test"
    assert board["sections"][1]["items"][0] == {"id": "claim.pencil", "s": "Try a pencil.", "num": "3.1.1", "line": 4}
    assert [s["stage"] for s in board["stories"]] == [1, 1, 2]
    assert board["stories"][-1]["title"] == "比较笔迹。"
    assert board["stories"][1]["legacy"] == ["L5"]
    assert [t["key"] for t in board["tasks"]] == ["T1", "T2", "T3", "T4"]
    assert [t["kind"] for t in board["tasks"]] == ["Survey", "Coding", "Visualization", "Experiments"]
    assert board["tasks"][0]["refs"] == ["Q2", "Q3", "Q1"]
    assert board["tasks"][0]["owner"] == "Research" and board["tasks"][1]["owner"] == "Engineering"
    assert all(t["state"] == "wait" and t["seq"] == 0 for t in board["tasks"])
    assert len(board["old"]) == 5 and board["old"][0]["items"] == template["items"]
    assert board["old"][0]["status"] == "done"
    assert "private" not in json.dumps(board) and "plan.md" not in json.dumps(board)


def test_outline_with_no_task_file(tmp_path):
    root, _ = project(tmp_path)
    board = from_outline(root, "Ink")
    assert board["lang"] == "en" and board["tasks"] == board["old"] == []


@pytest.mark.parametrize("state", [{"sha": "bad"}, {"error": "pending"}, {"path": "../other.md"}, {"path": "/notes/plan.md"}])
def test_reject_invalid_cache(tmp_path, state):
    root, _ = project(tmp_path, **state)
    with pytest.raises(ValueError):
        from_outline(root, "Ink")


@pytest.mark.parametrize("name", ["notes/plan.md", "notes", ".research/outline/file.json", ".research"])
def test_reject_symlinks(tmp_path, name):
    root, _ = project(tmp_path)
    path = root / name
    external = path.rename(tmp_path / "external")
    path.symlink_to(external)
    with pytest.raises(ValueError):
        from_outline(root, "Ink")


@pytest.mark.parametrize("text", ["## 1 Empty <!-- rd:sec sec.empty -->\n", MARKDOWN.replace("claim.ink", "claim.pen")])
def test_reject_missing_or_duplicate_items(tmp_path, text):
    root, _ = project(tmp_path, text=text)
    with pytest.raises(ValueError):
        from_outline(root, "Ink")


def test_reject_malformed_tasks(tmp_path):
    root, cache = project(tmp_path)
    (cache / "tasks.json").write_text('{"tasks":[{"title":"Broken"}]}', encoding="utf-8")
    with pytest.raises(ValueError):
        from_outline(root, "Ink")
