"""No Orca installation, actual chats, project paths, or network access required."""

import json
import threading
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from types import SimpleNamespace

import pytest
from orca import bridge
from orca.progress import ROLES, apply, init, read, tasks
from orca.sample import example


@pytest.fixture
def board(tmp_path):
    file = tmp_path / "paper.roadmap.json"
    init(file, example())
    return file


def record(board, n, action, *, version="-", ref="-", note="ok", task="C1"):
    return f"RD1|{read(board)['project']}|{task}|{n}|{action}|{version}|{ref}|{note}|END"


def test_create_once_and_protect(board):
    assert board.stat().st_mode & 0o777 == 0o600
    with pytest.raises(FileExistsError):
        init(board, example())
    assert read(board)["revision"] == 0


@pytest.mark.parametrize("bad", ["plain text", "## ", "copied: ", "\n", "RD1|"])
def test_ignore_unstructured_text(board, bad):
    with pytest.raises(ValueError):
        apply(board, "Engineering", bad + record(board, 0, "start"))
    assert not read(board)["events"]


def test_review_and_reopen(board):
    def evidence(seq, action, digest="a"):
        return record(board, seq, action, version=digest * 64, ref="art/file.txt")

    with pytest.raises(ValueError):
        apply(board, "Lead", record(board, 0, "release", task="V1"))
    with pytest.raises(ValueError):
        apply(board, "Research", record(board, 0, "start"))
    assert apply(board, "Engineering", record(board, 0, "start"))
    assert apply(board, "Engineering", evidence(1, "submit"))
    for role, event in [("Reviewer", evidence(2, "pass", "b")), ("Lead", evidence(2, "close")), ("Engineering", evidence(2, "pass"))]:
        with pytest.raises(ValueError):
            apply(board, role, event)
    assert apply(board, "Reviewer", evidence(2, "changes"))
    assert apply(board, "Engineering", record(board, 3, "start"))
    assert apply(board, "Engineering", evidence(4, "submit", "c"))
    assert apply(board, "Reviewer", evidence(5, "pass", "c"))
    with pytest.raises(ValueError):
        apply(board, "Lead", evidence(6, "close", "b"))
    assert apply(board, "Lead", evidence(6, "close", "c"))
    assert apply(board, "Lead", record(board, 0, "release", task="V1"))
    assert apply(board, "Engineering", record(board, 1, "start", task="V1"))
    assert apply(board, "Lead", record(board, 7, "reopen"))
    items = tasks(read(board))
    assert [items[k]["state"] for k in ("C1", "V1", "W1", "E1")] == ["changes", "blocked", "ready", "blocked"]
    assert read(board)["current"] == 0


def test_lock_and_dedupe(board):
    event = record(board, 0, "start")
    with ThreadPoolExecutor(8) as pool:
        assert sum(pool.map(lambda _: apply(board, "Engineering", event), range(12))) == 1
    assert not apply(board, "Engineering", event + " other text")
    with pytest.raises(ValueError):
        apply(board, "Engineering", record(board, 0, "update"))
    assert len(read(board)["events"]) == 1


def test_previews_only(board, monkeypatch):
    bots = {r: "Example " + r for r in ROLES}
    config = {"bots": bots, "orca": "/bin/example"}
    first = record(board, 0, "start")
    other = record(board, 0, "start", task="W1")

    def fake(cmd, **kwargs):
        name = cmd[cmd.index("--bot") + 1]
        assert cmd[1:5] == ["bot", "chats", "--environment", "local"]
        rows = [{"lastAsked": other, "lastSaid": "unrelated"}]
        if name == bots["Engineering"]:
            rows.append({"lastSaid": first + "\nprivate text"})
        if name == bots["Reviewer"]:
            rows.append({"lastSaid": other})
        return SimpleNamespace(stdout=json.dumps({"result": {"bot": name, "chats": rows}}))

    monkeypatch.setattr(bridge.subprocess, "run", fake)
    assert bridge.sync(board, config) == (1, ["Reviewer/W1/0/start"], [])
    assert bridge.sync(board, config) == (0, ["Reviewer/W1/0/start"], [])
    assert "private text" not in board.read_text()
    assert tasks(read(board))["W1"]["state"] == "ready"


def test_local_only(board):
    key = "a" * 48
    with ThreadingHTTPServer(("127.0.0.1", 0), bridge.Handler) as server:
        server.board = board
        server.config = {"key": key}
        server.sync_state = "ok"
        th = threading.Thread(target=server.serve_forever, daemon=True)
        th.start()

        def get(path, **headers):
            client = HTTPConnection(*server.server_address, timeout=3)
            try:
                client.request("GET", path, headers=headers)
                response = client.getresponse()
                return response.status, response.read()
            finally:
                client.close()

        try:
            valid = {"X-Deck-Key": key}
            assert get("/board")[0] == 403
            assert get("/board", Host="example.org", **valid)[0] == 403
            assert get("/board", Origin="https://example.org", **valid)[0] == 403
            assert get("/board", **{"Sec-Fetch-Site": "cross-site"}, **valid)[0] == 403
            assert get("/../bridge.py", **valid)[0] == 404
            assert get("/")[0] == 200 and key.encode() not in get("/")[1]
            assert json.loads(get("/board", **valid)[1]) == read(board)
            apply(board, "Engineering", record(board, 0, "start"))
            assert json.loads(get("/board", **valid)[1])["revision"] == 1
            board.write_text("{")
            assert get("/board", **valid)[0] == 503
        finally:
            server.shutdown()
            th.join()


def test_one_malformed_bot_and_recovery(board, monkeypatch):
    bots = {r: "Fiction " + r for r in ROLES}
    config = {"orca": "/bin/example", "bots": bots}
    recovering = False

    def fake(cmd, **kwargs):
        name = cmd[cmd.index("--bot") + 1]
        rows = []
        if name == bots["Engineering"]:
            rows = [{"lastSaid": record(board, 0, "start")}]
        if name == bots["Reviewer"] and not recovering:
            rows = [None]
        return SimpleNamespace(stdout=json.dumps({"result": {"bot": name, "chats": rows}}))

    monkeypatch.setattr(bridge.subprocess, "run", fake)
    assert bridge.sync(board, config) == (1, [], ["Reviewer"])
    recovering = True
    assert bridge.sync(board, config) == (0, [], [])


def test_declined_record_never_becomes_an_instruction_later(board, monkeypatch):
    bots = {r: "Fiction " + r for r in ROLES}
    config = {"orca": "/bin/example", "bots": bots}
    premature = record(board, 0, "release", task="V1")

    def fake(_, name, project):
        return [(0, "V1", "release", premature)] if name == bots["Lead"] else []

    monkeypatch.setattr(bridge, "records", fake)
    assert bridge.sync(board, config)[1] == ["Lead/V1/0/release"]
    apply(board, "Engineering", record(board, 0, "start"))
    for i, (role, action) in enumerate([("Engineering", "submit"), ("Reviewer", "pass"), ("Lead", "close")], 1):
        apply(board, role, record(board, i, action, version="c" * 64, ref="example"))
    assert bridge.sync(board, config)[1] == ["Lead/V1/0/release"]
    assert tasks(read(board))["V1"]["state"] == "blocked"
    assert apply(board, "Lead", premature)
    assert bridge.sync(board, config) == (0, [], [])


def test_cli_show_scope(board, capsys, monkeypatch):
    doc = read(board)
    tasks(doc)["W1"]["refs"].append("Q3")
    board.write_text(json.dumps(doc))
    args = ["bridge", "show", str(board)]
    monkeypatch.setattr("sys.argv", args + ["--current"])
    bridge.main()
    lines = capsys.readouterr().out.splitlines()
    assert lines[1].endswith("scope current")
    assert lines[2].endswith("[stages=1,2]")
    assert [row.split()[0] for row in lines[2:]] == ["W1", "C1", "V1", "S1"]
    monkeypatch.setattr("sys.argv", args)
    bridge.main()
    assert "E1 0 Engineering later" in capsys.readouterr().out
