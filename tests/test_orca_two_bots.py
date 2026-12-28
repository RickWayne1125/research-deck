"""Two-Home enrollment, delivery, review and access checks. No external calls."""

from types import SimpleNamespace

import pytest
from orca import bridge, collaboration, control, progress
from orca.sample import example


@pytest.fixture
def env(tmp_path, monkeypatch):
    board = tmp_path / "demo.roadmap.json"
    doc = example()
    doc["twoBots"] = True
    progress.init(board, doc)
    jobs = tmp_path / "jobs"
    jobs.mkdir(mode=0o700)
    c = {
        "key": "d" * 48,
        "port": 44228,
        "control": True,
        "collaboration": True,
        "twoBots": True,
        "project": doc["project"],
        "jobs": str(jobs),
        "orca": "/mock/orca",
        "confirmedHelper": "/bin/mock",
        "confirmationSecret": "a" * 64,
        "workspace": "current",
        "agents": {"Research": "claude", "Engineering": "codex"},
        "bots": {"Lead": "Main", "Engineering": "Eng"},
        "homes": {"Lead": "one", "Engineering": "two"},
        "ids": {"Lead": "A", "Engineering": "B"},
        "workerProviders": {k: ("codex" if k in ("Coding", "Experiments") else "claude") for k in progress.CATEGORIES},
        "workerDefaults": {
            "codex": {"model": "gpt", "effort": "ultra"},
            "claude": {"model": "opus", "effort": "xhigh"},
        },
    }
    progress.save(tmp_path / "cfg", c)
    assert bridge.load_config(tmp_path / "cfg") == c
    env = SimpleNamespace(
        c=c,
        board=board,
        doc=doc,
        calls=[],
        caller="Lead",
        messages=[],
        config=tmp_path / "cfg",
    )

    def native(c, *args, **kw):
        env.calls.append(args)
        if args[:2] == ("bot", "chats"):
            role = env.caller if len(args) == 2 else next(r for r, name in c["bots"].items() if name == args[3])
            return {
                "bot": c["bots"][role],
                "chats": [{"id": c["homes"][role], "home": True, "self": True}],
            }
        if args[:2] == ("agent", "show"):
            return {"places": [{"orcaSessionId": "one", "hostId": "local", "state": "done", "agent": "codex"}]}
        if args[:2] == ("agent", "send"):
            env.messages.append(args[2:])
            return {"receipt": {"requestId": "msg"}}
        if args[:3] == ("bot", "item", "list"):
            return {"botId": c["ids"][env.caller]}
        if args[:3] == ("bot", "item", "add"):
            env.item = {
                "number": 7,
                "uid": "uid7",
                "version": 1,
                "title": args[args.index("--title") + 1],
                "doneMeans": args[args.index("--done-means") + 1],
                "owner": {"botId": c["ids"][env.caller]},
                "status": "planned",
            }
            return {"item": env.item}
        if args[:3] == ("bot", "item", "show"):
            return {"item": env.item}
        if args[:2] == ("orchestration", "worker-start"):
            env.item["links"] = [{"kind": "dispatch", "ref": "dispatch1", "state": "working"}]
            return {"dispatchId": "dispatch1", "taskId": "task1"}
        if args[:2] == ("orchestration", "worker-show"):
            return {"dispatchId": "dispatch1", "taskId": "task1", "state": "working", "liveness": "live"}
        raise AssertionError(args)

    monkeypatch.setattr(control, "cli", native)
    env.task = lambda: progress.tasks(progress.read(board))["W1"]

    def line(action, digest="-", note="obs"):
        return f"RD1|{c['project']}|W1|{env.task()['seq']}|{action}|{digest}|{'-' if digest == '-' else 'material'}|{note}|END"

    env.line = line
    env.record = lambda action, digest="-", note="obs": bridge.report(board, c, "Lead", line(action, digest, note))
    env.tick = lambda: collaboration.tick(board, c)
    collaboration.initialize(board, c)
    return env


def checked(env):
    env.record("start")
    version = "f" * 64
    env.record("submit", version)
    env.tick()
    env.tick()
    assert len(env.messages) == 1 and env.messages[0][0] == "orca_session_id:one"
    (job,) = collaboration.ledger(env.c)["jobs"]
    token = job["id"]
    f = collaboration.store(env.c).parent / "packets" / (token + ".checked")
    f.parent.mkdir(mode=0o700)
    proof = {
        "ticket": token,
        "key": "W1",
        "project": env.c["project"],
        "role": "Lead",
        "home": "one",
        "mode": "review",
        "version": version,
        "decision": "pass",
        "action": "pass",
        "collaborator": "Research Collaborator",
        "lane": "independent-review",
        "formal": True,
        "question_id": "d" * 64,
        "origin": "ctx_original",
        "author_dispatch": "ctx_original",
        "author": "codex",
        "peer": "claude",
        "dispatch": "ctx_abc",
        "context_id": "a" * 64,
        "reply_sha256": "b" * 64,
        "runtime": {"source": "admitted", "model": "opus", "effort": "xhigh"},
        "message_id": "m",
        "task_id": "t",
        "run_id": "r",
        "verified_report": True,
    }
    return f, proof


@pytest.mark.parametrize("decision", ["pass", "changes"])
def test_real_review_required(env, decision):
    path, proof = checked(env)
    with pytest.raises(ValueError):
        env.record(decision, proof["version"])
    proof.update(action=decision, decision=decision)
    progress.save(path, proof)
    env.record(decision, proof["version"])
    env.tick()
    assert collaboration.ledger(env.c)["jobs"][0]["status"] == "complete"
    event = progress.read(env.board)["events"][-1]
    assert (
        event["role"],
        event["reviewMode"],
        event["collaborator"],
        event["reviewedBy"],
    ) == ("Reviewer", "review", "Research Collaborator", "claude")
    assert env.task()["state"] == ("verified" if decision == "pass" else "changes")
    if decision == "pass":
        env.record("close", proof["version"])
        assert env.task()["state"] == "done"
    else:
        with pytest.raises(ValueError):
            env.record("close", proof["version"])


@pytest.mark.parametrize(
    "bad",
    [
        {"author": "claude"},
        {"author_dispatch": "ctx_abc", "origin": "ctx_abc"},
        {"author_dispatch": "ctx_wrong"},
        {"origin": None},
        {"collaborator": "Reviewer"},
        {"lane": "discussion"},
        {"formal": False},
        {"question_id": "invalid"},
        {"peer": "codex"},
        {"decision": "changes"},
        {"home": "two"},
        {"version": "0" * 64},
        {"runtime": {}},
        {"verified_report": False},
        {"message_id": None},
        {"project": "wrong"},
        {"key": "T2"},
    ],
)
def test_proof_tampering(env, bad):
    path, proof = checked(env)
    proof.update(**bad)
    progress.save(path, proof)
    with pytest.raises(ValueError):
        env.record("pass", "f" * 64)
    assert env.task()["state"] == "review"


def test_only_lead_can_register(env):
    with pytest.raises(ValueError):
        progress.apply(env.board, "Research", env.line("start"))
    for role in ("Research", "Reviewer", "Engineering"):
        with pytest.raises(ValueError):
            bridge.report(env.board, env.c, role, env.line("start"))
    env.record("start")
    env.record("update", note="[结果] range")
    env.tick()
    assert "cross-validate" in env.messages[0][1]


def test_launch_research_owner(env):
    for op in ("bind", "launch"):
        act = {
            "op": op,
            "project": env.c["project"],
            "seq": env.task()["seq"],
            "key": "W1",
            "confirmed": True,
        }
        control.request(env.board, env.c, act)
        assert env.messages[-1][0] == "orca_session_id:one"
        env.caller = "Engineering"
        assert "No confirmed" in control.consume_confirmed(env.board, env.c)[1]
        env.caller = "Lead"
        assert control.consume_confirmed(env.board, env.c)[0] == "W1"
        assert env.task()["native"]["role"] == "Lead" and env.task()["owner"] == "Research"
    call = next(v for v in env.calls if v[:2] == ("orchestration", "worker-start"))
    assert call[call.index("--agent") + 1] == "claude" and call[call.index("--effort") + 1] == "xhigh"


def test_archived_skipped(env):
    d = progress.read(env.board)
    progress.tasks(d)["W1"]["native"] = {"role": "Research", "number": 77, "uid": "saved", "status": "done", "archived": True}
    progress.save(env.board, d)
    progress.save(control.registry(env.c), {"W1": {"number": 77, "uid": "saved"}})
    control.reconcile(env.board, env.c)
    assert not env.calls
    with pytest.raises(ValueError):
        control.request(env.board, env.c, {"op": "edit", "key": "W1", "project": env.c["project"], "seq": 0})
    assert not env.calls
    collaboration.request(
        env.board,
        env.c,
        {
            "op": "collaborate",
            "mode": "discuss",
            "key": "W1",
            "project": env.c["project"],
            "seq": 0,
            "confirmed": True,
        },
    )
    env.tick()
    assert len(env.messages) == 1


def test_provider(env):
    assert control.worker_choice(env.c, {"kind": "Visualization", "owner": "Engineering"}) == (
        "claude",
        ["--model", "opus", "--effort", "xhigh"],
    )
    assert control.worker_choice(env.c, {"kind": "Experiments"})[0] == "codex"


def test_old_home_refused(env):
    env.c["bots"]["Reviewer"] = "Old"
    progress.save(env.config, env.c)
    with pytest.raises(ValueError):
        bridge.load_config(env.config)


@pytest.mark.parametrize(
    "prefix,mode,detail",
    [
        ("[方向]", "discuss", "续接"),
        ("[判据]", "discuss", "续接"),
        ("[方法]", "debate", "续接"),
        ("[反证]", "debate", "续接"),
        ("[结果]", "cross-validate", "全新"),
        ("[主张]", "review", "实际作者"),
    ],
)
def test_same_collaborator_manual_and_automatic(env, prefix, mode, detail):
    env.record("start")
    env.record("update", note=prefix + " synthetic fact")
    env.tick()
    collaboration.request(
        env.board,
        env.c,
        {
            "op": "collaborate",
            "project": env.c["project"],
            "key": "W1",
            "mode": mode,
            "seq": env.task()["seq"],
            "confirmed": True,
        },
    )
    env.tick()
    (job,) = collaboration.ledger(env.c)["jobs"]
    (sent,) = env.messages
    assert job["collaborator"] == "Research Collaborator"
    assert job["mode"] == mode and job["status"] == "sent"
    assert sent[0] == "orca_session_id:one" and detail in sent[1]
    assert f"Research Collaborator 的 {mode}" in sent[1] and "Reviewer" not in sent[1]
    assert "synthetic fact" not in sent[1]


def test_default_is_not_current_or_author(env, monkeypatch):
    original = control.cli
    roster = [
        {"name": "Main", "id": "A", "agent": "claude"},
        {"name": "Eng", "id": "B", "agent": "codex"},
        {"name": "Other", "id": "X", "agent": "claude"},
    ]

    def native(c, *args, **kw):
        if args[:2] == ("bot", "list"):
            return {"bots": roster}
        if args[:2] == ("agent", "show"):
            return {
                "places": [
                    {
                        "orcaSessionId": args[2].split(":")[1],
                        "hostId": "local",
                        "state": "done",
                        "agent": "codex",
                    }
                ]
            }
        return original(c, *args, **kw)

    monkeypatch.setattr(control, "cli", native)
    assert bridge.provider_labels(env.c) == {
        "leadProvider": "codex",
        "engineeringProvider": "codex",
        "leadDefaultProvider": "claude",
        "engineeringDefaultProvider": "codex",
    }
    assert collaboration.lead(env.c) == "codex"
    roster[0]["id"] = "wrong-id"
    assert "leadDefaultProvider" not in bridge.provider_labels(env.c)
    assert "engineeringDefaultProvider" in bridge.provider_labels(env.c)
    assert not env.messages
