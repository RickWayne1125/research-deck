"""Capture actual local gate transitions on fictional boards. No native references, services or subprocesses."""

import json
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from orca import control, progress

digest = "1" * 64
records = {}


def example(key, state):
    return {
        "key": key,
        "state": state,
        "needs": [],
        "seq": 0,
        "note": "",
        "title": "标牌 " + key,
        "owner": "Engineering",
        "kind": "Coding",
        "refs": ["Q"],
        "accept": "检查编号",
        "evidence": "",
        "version": digest,
        "native": {"number": ord(key), "status": "planned", "version": 1},
    }


def start(name, state="ready", needs=()):
    global series
    series = records[name] = []
    target = example("T", state)
    target["needs"] = list(needs)
    progress.save(
        path,
        {
            "project": config["project"],
            "title": "标牌检查",
            "lang": "zh",
            "schema": 1,
            "revision": 1,
            "stages": [{"title": "验收"}],
            "current": 0,
            "stories": [{"key": "Q", "stage": 0, "prev": [], "title": "编号"}],
            "tasks": [target, example("A", "verified"), example("B", "verified")],
            "events": [],
        },
    )
    config["dependencyOnly"] = []


def task(doc, key="T"):
    return progress.tasks(doc)[key]


def capture(label, state, gate=None, manual=False):
    doc = progress.read(path)
    t = task(doc)
    assert (t["state"], t.get("gateReturn")) == (state, gate), (label, t)
    waiting = [k for k in t["needs"] if task(doc, k)["state"] != "done"]
    print(
        label,
        json.dumps(
            {
                "state": state,
                "seq": t["seq"],
                "gateReturn": gate,
                "unmet": waiting,
                "note": t["note"],
                "receipt": t.get("controlNote"),
                "dependencyOnly": config["dependencyOnly"],
            },
            ensure_ascii=False,
        ),
    )
    series.append({"label": label, "doc": doc, "unmet": waiting, "manual": manual})


def report(key, action, note, role="Lead"):
    seq = task(progress.read(path), key)["seq"]
    evidence = digest + "|sample" if action in ("close", "changes", "submit", "pass") else "-|-"
    assert progress.apply(path, role, f"RD1|{config['project']}|{key}|{seq}|{action}|{evidence}|{note}|END")


def edit(needs):
    doc = progress.read(path)
    t = task(doc)
    values = control.fields(doc, t, dict(t, needs=needs))
    control.apply_fields(doc, t, values)
    control.change(doc, t, "edit", "已保存任务与依赖")
    progress.save(path, doc)


def rejected(key, action, note, role):
    original = path.read_bytes()
    try:
        report(key, action, note, role)
    except ValueError as error:
        print("rejected", action, role, error)
    else:
        raise AssertionError(action)
    assert original == path.read_bytes()


def run():
    start("manual")
    rejected("T", "block", "  ", "Engineering")
    report("T", "block", "标牌编号需核对", "Engineering")
    capture("manual-block", "blocked", manual=True)
    edit(["A", "B"])
    capture("manual-waits", "blocked", manual=True)
    rejected("T", "release", "待核对", "Lead")
    report("A", "close", "核对完成")
    capture("manual-partial", "blocked", manual=True)
    report("B", "close", "核对完成")
    config["dependencyOnly"] = ["T"]
    control.reconcile(path, config)
    capture("manual-with-note-not-cleared", "blocked", manual=True)
    rejected("T", "release", "核对完成", "Engineering")
    report("T", "release", "已核对编号")
    capture("manual-release", "ready")

    start("dependency", "blocked", ["A", "B"])
    capture("dependency-waits", "blocked")
    report("A", "close", "完成")
    capture("dependency-partial", "blocked")
    report("B", "close", "完成")
    capture("dependency-before-sync", "blocked")
    original = path.read_bytes()
    control.reconcile(path, config)
    assert original == path.read_bytes()
    capture("dependency-unconfigured", "blocked")
    config["dependencyOnly"] = ["T"]
    control.reconcile(path, config)
    capture("dependency-cleared", "ready")
    for field in ({"note": "  "}, {"pending": {"uncertain": True}}, {"run": {"state": "running"}}):
        doc = series[-2]["doc"]
        progress.save(path, doc)
        fresh = progress.read(path)
        task(fresh).update(field)
        progress.save(path, fresh)
        control.reconcile(path, config)
        assert task(progress.read(path))["state"] == "blocked"
        print("dependencyOnly still blocked", field)

    start("returned", "review")
    report("T", "changes", "审查退回，请调整字距", "Reviewer")
    capture("review-return", "changes")
    edit(["A"])
    capture("review-gate", "blocked", "changes")
    report("A", "close", "完成")
    capture("review-before-sync", "blocked", "changes")
    control.reconcile(path, config)
    capture("review-cleared", "changes")
    edit(["A", "B"])
    report("A", "reopen", "重新核对")
    capture("invalidate", "blocked", "changes")
    report("B", "close", "完成")
    capture("invalidate-partial", "blocked", "changes")
    report("A", "start", "调整")
    report("A", "submit", "完成调整", "Engineering")
    report("A", "pass", "已核对", "Reviewer")
    report("A", "close", "完成")
    capture("invalidate-before-sync", "blocked", "changes")
    control.reconcile(path, config)
    capture("invalidate-cleared", "changes")

    start("residual")
    edit(["A"])
    capture("temporary", "blocked", "ready")
    report("A", "close", "完成")
    report("T", "release", "监视器更新前已核对")
    capture("early-release", "ready", "ready")
    report("T", "block", "暂缓，等待人工核对")
    capture("manual-after-release", "blocked", "ready", True)
    edit(["A", "B"])
    control.reconcile(path, config)
    capture("manual-residual-waits", "blocked", "ready", True)
    report("B", "close", "完成")
    capture("manual-residual-before-sync", "blocked", "ready", True)
    control.reconcile(path, config)
    capture("existing-backend-clears-manual", "ready")
    t = task(progress.read(path))
    assert t["note"] == "暂缓，等待人工核对" and "run" not in t and "pending" not in t
    print("KNOWN BACKEND ISSUE reproduced: release leaves gateReturn and reconcile clears later manual block")

    start("edit")
    edit(["B"])
    capture("gate-edit", "blocked", "ready")
    edit([])
    capture("gate-removed", "ready")


if __name__ == "__main__":
    with TemporaryDirectory() as root, patch.object(control, "cli", side_effect=AssertionError("no CLI")) as cli:
        path = Path(root) / "mock.roadmap.json"
        config = {"control": True, "project": "1234567890", "jobs": root}
        run()
        cli.assert_not_called()
    Path(sys.argv[1]).write_text(json.dumps(records, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    print("Ledger snapshots", sum(map(len, records.values())), "no native calls")
