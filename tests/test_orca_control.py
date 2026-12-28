"""Contract fixtures for bot-only writes. No agent or network access."""

import copy

import pytest
from orca import control as ctl
from orca.progress import apply, init, read, save, tasks
from orca.sample import example


@pytest.fixture
def env(tmp_path, monkeypatch):
    board = tmp_path / "example.roadmap.json"
    init(board, example())
    c = {
        "project": read(board)["project"],
        "control": True,
        "jobs": str(tmp_path),
        "agents": {"Engineering": "codex", "Research": "claude"},
        "workspace": "current",
        "ids": {"Engineering": "eng", "Research": "res"},
        "bots": {"Engineering": "Engineer", "Research": "Writer"},
    }
    state = {"tickets": [], "log": [], "worker": "ready", "origin": "eng", "lead": []}
    monkeypatch.setattr(ctl, "deliver", lambda c, r, tokens: state["tickets"].extend(tokens))
    monkeypatch.setattr(ctl, "wake", lambda c, r, msg: state["lead"].append((r, msg)))

    def api(cfg, *args, **options):
        state["log"].append(args)

        def flag(name):
            return args[args.index(name) + 1]

        if args[:3] == ("bot", "item", "list"):
            return {"botId": state["origin"]}
        if args[:3] == ("bot", "item", "add"):
            state["item"] = {
                "number": 21,
                "uid": "uid-21",
                "status": "planned",
                "version": 1,
                "owner": {"botId": "eng"},
                "links": [],
                "title": flag("--title"),
                "doneMeans": flag("--done-means"),
            }
        if args[:3] == ("bot", "item", "set"):
            assert flag("--expected-version") == str(state["item"]["version"])
            state["item"].update(title=flag("--title"), doneMeans=flag("--done-means"), version=2)
        if args[:3] == ("bot", "item", "reassign"):
            assert flag("--to") == "bot:Writer"
            state["item"].update(owner={"botId": "res"}, version=3)
        if args[:2] == ("orchestration", "worker-start"):
            assert flag("--item") == "21" and flag("--agent") == "codex"
            assert state["item"]["title"] in options["data"]
            state["item"].update(status="in_progress", version=4)
            if not state.get("delayed"):
                state["item"]["links"].append({"kind": "dispatch", "ref": "one", "state": "working"})
            return {"dispatchId": "one", "taskId": "A", "state": "ready"}
        if args[:2] == ("orchestration", "worker-show"):
            assert flag("--dispatch") == "one"
            return {
                "dispatchId": "one",
                "taskId": "A",
                "state": state["worker"],
                "liveness": "exited" if state["worker"] == "stopped" else "live",
            }
        if args[:2] == ("orchestration", "worker-stop"):
            assert flag("--dispatch") == "one"
            if state.get("lost"):
                raise ctl.NativeError("lost")
            state["worker"] = "stopped"
            return {"state": "stopped", "dispatchId": "one", "helpers": state.get("helpers", [])}
        return {"item": copy.deepcopy(state["item"])}

    monkeypatch.setattr(ctl, "cli", api)
    return board, c, state


def task(env, k="C1"):
    return tasks(read(env[0]))[k]


def post(env, op, k="C1", **extra):
    p, c, _ = env
    return ctl.request(p, c, {"op": op, "key": k, "seq": task(env, k)["seq"], "project": c["project"], **extra})


def consume(env):
    p, c, s = env
    ctl.execute(p, c, s["tickets"][-1])


def bind(env):
    post(env, "bind")
    assert task(env)["pending"]["op"] == "bind"
    consume(env)
    assert task(env)["native"]["number"] == 21


def launch(env):
    bind(env)
    post(env, "launch", confirmed=True)
    consume(env)


def test_foreign_bot_and_replay(env):
    post(env, "bind")
    env[2]["origin"] = "res"
    with pytest.raises(ctl.NativeError):
        consume(env)
    env[2]["origin"] = "eng"
    consume(env)
    with pytest.raises(ctl.NativeError):
        consume(env)
    with pytest.raises(ValueError):
        post(env, "bind")


def test_unclaimed_cancel(env):
    post(env, "bind")
    post(env, "cancel")
    with pytest.raises(ctl.NativeError):
        consume(env)
    assert "native" not in task(env)


def test_deps_and_stale(env):
    kw = {"title": "new", "accept": "check", "owner": "Engineering", "needs": ["W1"]}
    with pytest.raises(ValueError):
        post(env, "edit", **{**kw, "needs": ["V1"]})
    post(env, "edit", **kw)
    assert task(env)["state"] == "blocked"
    with pytest.raises(ValueError):
        post(env, "edit", **kw, seq=0)
    with pytest.raises(ValueError):
        post(env, "launch", confirmed=True)
    post(env, "edit", **{**kw, "needs": []})
    assert task(env)["state"] == "ready"


def test_item_sync_edit_reassign(env):
    bind(env)
    kw = {"title": "new", "accept": "check", "owner": "Engineering", "needs": []}
    post(env, "edit", **kw)
    consume(env)
    assert task(env)["title"] == env[2]["item"]["title"] == "new"
    kw["owner"] = "Research"
    with pytest.raises(ValueError):
        post(env, "edit", **kw)
    post(env, "edit", **kw, confirmReassign=True)
    consume(env)
    assert task(env)["owner"] == "Research"
    env[2]["item"].update(title="newer", version=4)
    with pytest.raises(ValueError):
        post(env, "launch", confirmed=True)
    ctl.reconcile(*env[:2])
    assert task(env)["title"] == "newer"


def test_native_start_progress_and_stop(env):
    launch(env)
    assert task(env)["run"]["state"] == "running"
    with pytest.raises(ValueError):
        post(env, "launch", confirmed=True)
    seq = task(env)["seq"]
    ctl.reconcile(*env[:2])
    ctl.reconcile(*env[:2])
    assert len(env[2]["lead"]) == 1
    role, msg = env[2]["lead"][0]
    assert role == "Lead"
    assert apply(env[0], role, msg.splitlines()[-1])
    with pytest.raises(ValueError):
        post(env, "interrupt", confirmed=True, dispatch="other")
    post(env, "interrupt", confirmed=True, dispatch="one", seq=seq)
    assert task(env)["run"]["state"] == "stopped"
    assert task(env)["state"] == "ready" and task(env)["note"] == ""
    assert "native" in task(env)


def test_unknown_stop_and_helper(env):
    launch(env)
    env[2]["lost"] = True
    post(env, "interrupt", confirmed=True, dispatch="one")
    assert task(env)["run"]["state"] == "unknown"
    with pytest.raises(ValueError):
        post(env, "launch", confirmed=True)
    post(env, "check", dispatch="one")
    assert task(env)["run"]["state"] == "running"
    env[2].update(lost=False, helpers=[{"state": "stopped", "outcome": "unconfirmed"}])
    post(env, "interrupt", confirmed=True, dispatch="one")
    ctl.reconcile(*env[:2])
    assert task(env)["run"]["state"] == "unknown"


def test_link_arrives_late(env, monkeypatch):
    env[2]["delayed"] = True
    monkeypatch.setattr(ctl.time, "sleep", lambda _: None)
    launch(env)
    assert task(env)["run"]["state"] == "unknown" and not task(env).get("pending")
    env[2]["item"]["links"].append({"kind": "dispatch", "ref": "one", "state": "working"})
    ctl.reconcile(*env[:2])
    assert task(env)["run"]["state"] == "running"


def test_changed_board_does_not_launch(env):
    bind(env)
    d = read(env[0])
    tasks(d)["C1"]["title"] = "edited outside"
    save(env[0], d)
    with pytest.raises(ValueError):
        post(env, "launch", confirmed=True)
    assert not any(x[0] == "orchestration" for x in env[2]["log"])


def test_project_boundary_and_input(env):
    with pytest.raises(ValueError):
        post(env, "bind", project="other")
    with pytest.raises(ValueError):
        post(env, "edit", title=42, accept="check", needs=[], owner="Engineering")
    with pytest.raises(ValueError):
        post(env, "launch", confirmed=True)
    assert not env[2]["log"]


def test_dependency_unlock_restricted(env):
    p, c, s = env
    doc = read(p)
    tasks(doc)["C1"]["state"] = "done"
    save(p, doc)
    ctl.reconcile(p, c)
    assert task(env, "V1")["state"] == "blocked"
    c["dependencyOnly"] = ["V1"]
    ctl.reconcile(p, c)
    assert task(env, "V1")["state"] == "ready" and not s["tickets"]


def test_expire_queued_only(env, monkeypatch):
    p, c, state = env
    post(env, "bind")
    post(env, "bind", "W1")
    ticket = ctl.ticket_path(c, state["tickets"][1])
    job = ctl.json.loads(ticket.read_text())
    job["phase"] = "claimed"
    save(ticket, job)
    monkeypatch.setattr(ctl.time, "time", lambda: job["expires"] + 1)
    ctl.reconcile(p, c)
    assert "pending" not in task(env) and task(env, "W1")["pending"]
    assert read(p)["events"][-1]["action"] == "expire"
    with pytest.raises(ctl.NativeError):
        ctl.execute(p, c, state["tickets"][0])
    assert not state["log"]


def test_lead_requires_ack_and_serializes(env):
    p, c, state = env
    launch(env)
    d = read(p)
    second = tasks(d)["W1"]
    second.update(state="doing", run={"state": "running", "id": "second"})
    refs = ctl.links(c)
    refs["W1"] = {"dispatch": "second"}
    save(ctl.registry(c), refs)
    save(p, d)
    ctl.signal_next(p, c)
    ctl.signal_next(p, c)
    assert len(state["lead"]) == 1 and "reported" not in task(env)["run"]
    line = state["lead"][0][1].splitlines()[-1]
    assert apply(p, "Lead", line) and not apply(p, "Lead", line)
    ctl.signal_next(p, c)
    assert task(env)["run"]["reported"] == "running"
    assert len(state["lead"]) == 2
    reply = state["lead"][-1][1].splitlines()[-1]
    assert "|W1|" in reply and apply(p, "Lead", reply)
    ctl.signal_next(p, c)
    assert task(env, "W1")["run"]["reported"] == "running"
    assert len(state["lead"]) == 2


def test_missing_lead_response_and_late_replay(env, monkeypatch):
    p, c, state = env
    launch(env)

    def missing(*args):
        state["lead"].append(args[-1].splitlines()[-1])
        raise ctl.NativeError("missing")

    monkeypatch.setattr(ctl, "wake", missing)
    ctl.reconcile(p, c)
    until = task(env)["run"]["leadPending"]["until"]
    monkeypatch.setattr(ctl.time, "time", lambda: until + 1)
    ctl.reconcile(p, c)
    ctl.reconcile(p, c)
    assert len(state["lead"]) == 1
    assert task(env)["run"]["leadUnconfirmed"] == "running"
    assert "reported" not in task(env)["run"]
    with pytest.raises(ValueError):
        apply(p, "Lead", state["lead"][0])
    assert task(env)["run"]["state"] == "running"


def confirmed_route(env, monkeypatch):
    p, c, s = env
    c.update(confirmedHelper="/example/confirmed", confirmationSecret="b" * 64, homes={"Engineering": "main", "Research": "other"})
    s["home"] = {"bot": "Engineer", "chats": [{"id": "main", "home": True, "self": True, "closed": False}]}
    original = ctl.cli

    def host(cfg, *args, **options):
        if args == ("bot", "chats"):
            return s["home"]
        return original(cfg, *args, **options)

    monkeypatch.setattr(ctl, "cli", host)
    return p, c, s


def test_confirmed_single_use_and_home(env, monkeypatch):
    p, c, s = confirmed_route(env, monkeypatch)
    post(env, "bind")
    s["home"]["chats"][0]["id"] = "another"
    with pytest.raises(ctl.NativeError):
        ctl.consume_confirmed(p, c)
    s["home"]["chats"][0]["id"] = "main"
    s["home"]["chats"][0]["self"] = False
    with pytest.raises(ctl.NativeError):
        ctl.consume_confirmed(p, c)
    s["home"] = {"bot": "Writer", "chats": [{"id": "other", "home": True, "self": True}]}
    assert "No confirmed" in ctl.consume_confirmed(p, c)[1]
    assert not s["log"]
    s["home"] = {"bot": "Engineer", "chats": [{"id": "main", "home": True, "self": True}]}
    assert ctl.consume_confirmed(p, c)[0] == "C1"
    post(env, "launch", confirmed=True)
    assert ctl.consume_confirmed(p, c)[0] == "C1"
    assert "No confirmed" in ctl.consume_confirmed(p, c)[1]
    assert sum(x[:2] == ("orchestration", "worker-start") for x in s["log"]) == 1


@pytest.mark.parametrize("target", ["task", "op", "seal", "workspace", "expiry", "cancel"])
def test_changed_confirmations_do_not_execute(env, monkeypatch, target):
    p, c, s = confirmed_route(env, monkeypatch)
    post(env, "bind")
    f = ctl.ticket_path(c, s["tickets"][0])
    job = ctl.json.loads(f.read_text())
    if target == "task":
        doc = read(p)
        tasks(doc)["C1"]["title"] = "changed after confirmation"
        save(p, doc)
    if target == "op":
        job["op"] = "launch"
    if target == "seal":
        job["seal"] = "0" * 64
    if target == "workspace":
        c["workspace"] = "different"
    if target == "expiry":
        job["expires"] += 600
    save(f, job)
    if target == "cancel":
        post(env, "cancel")
        assert "No confirmed" in ctl.consume_confirmed(p, c)[1]
    else:
        with pytest.raises(ctl.NativeError):
            ctl.consume_confirmed(p, c)
    assert not s["log"]


def test_qa_rejects_copied_and_mixed_rosters(env):
    p, c, s = env
    launch(env)
    s["log"].clear()
    c["qa"] = True
    for roster in (c["bots"], {**{r: "Deck QA " + r for r in ctl.ROLES}, "Lead": "Project Lead"}):
        c["bots"] = roster
        with pytest.raises(ValueError, match="QA"):
            ctl.batch_bind(p, c, "Research", ["W1"])
        with pytest.raises(ValueError, match="QA"):
            ctl.signal_next(p, c)
        with pytest.raises(ValueError, match="QA"):
            post(env, "interrupt", confirmed=True, dispatch="one")
        with pytest.raises(ValueError, match="QA"):
            ctl.start_worker(c, read(p), task(env), 21)
    assert not s["log"] and not s["lead"] and "leadPending" not in task(env)["run"]


def test_qa_never_sends_to_normal_home(monkeypatch):
    monkeypatch.setattr(ctl, "cli", lambda *a: pytest.fail("unexpected Orca call"))
    c = {"qa": True, "helper": "helper", "bots": {"Lead": "Project Lead"}}
    with pytest.raises(ValueError, match="QA"):
        ctl.wake(c, "Lead", "sample")
    with pytest.raises(ValueError, match="QA"):
        ctl.deliver(c, "Engineering", ["ticket"])


def test_label_is_reserved_even_without_qa_flag(env):
    p, c, s = env
    with pytest.raises(ValueError, match="QA"):
        post(env, "edit", title=" [deck qa] example", accept="ok", owner="Engineering", needs=[])
    post(env, "bind")
    doc = read(p)
    tasks(doc)["C1"]["title"] = "[Deck QA] Sample"
    save(p, doc)
    with pytest.raises(ValueError, match="QA"):
        consume(env)
    assert not s["log"]
    post(env, "cancel")
    with pytest.raises(ValueError, match="QA"):
        post(env, "bind")
    assert len(s["tickets"]) == 1 and not task(env).get("pending")


def test_qa_skip_old_dispatch_without_qa_flag(env):
    p, c, s = env
    launch(env)
    doc = read(p)
    tasks(doc)["C1"]["title"] = "Deck QA sample"
    save(p, doc)
    ctl.signal_next(p, c)
    assert not s["lead"] and "leadPending" not in task(env)["run"]


def test_qa_explicit_roster_and_tagged_item(env, monkeypatch):
    p, c, s = confirmed_route(env, monkeypatch)
    c.update(qa=True, bots={r: "Deck QA " + r for r in ctl.ROLES})
    s["home"]["bot"] = c["bots"]["Engineering"]
    with pytest.raises(ValueError, match="QA"):
        post(env, "bind")
    doc = read(p)
    tasks(doc)["C1"]["title"] = "[Deck QA] Scratch"
    save(p, doc)
    launch(env)
    ctl.signal_next(p, c)
    assert s["lead"][0][0] == "Lead"
    s["item"]["title"] = "unrelated"
    with pytest.raises(ValueError, match="QA"):
        post(env, "interrupt", confirmed=True, dispatch="one")
    assert s["worker"] == "ready"


def test_standalone_worker_has_no_bot_or_lead(env, monkeypatch):
    p, c, s = env
    c.update(qa=True, standalone=True)
    doc = read(p)
    doc["standalone"] = True
    save(p, doc)
    monkeypatch.setenv("ORCA_TERMINAL_HANDLE", "fixture")
    with pytest.raises(ValueError, match="QA"):
        post(env, "launch", confirmed=True)
    c.pop("bots")
    c.pop("ids")
    with pytest.raises(ValueError, match="QA"):
        post(env, "bind")
    orig = ctl.cli

    def host(cfg, *args, **kwargs):
        assert args[0] == "orchestration" and "--item" not in args
        if args[1] == "worker-start":
            assert "Isolated UI QA" in kwargs["data"]
            return {"dispatchId": "one", "taskId": "A"}
        return orig(cfg, *args, **kwargs)

    monkeypatch.setattr(ctl, "cli", host)
    post(env, "launch", confirmed=True)
    ctl.reconcile(p, c)
    assert task(env)["run"]["state"] == "running"
    assert not s["lead"] and not s["tickets"] and "leadPending" not in task(env)["run"]
    post(env, "interrupt", confirmed=True, dispatch="one")
    assert task(env)["run"]["state"] == "stopped"


def test_qa_legacy_ticket_checks_actual_home(env, monkeypatch):
    p, c, s = confirmed_route(env, monkeypatch)
    c.pop("confirmedHelper")
    c.update(qa=True, bots={r: "[Deck QA] " + r for r in ctl.ROLES})
    doc = read(p)
    tasks(doc)["C1"]["title"] = "[Deck QA] Fixture"
    save(p, doc)
    post(env, "bind")
    with pytest.raises(ctl.NativeError, match="wrong_home"):
        consume(env)
    assert not s["log"]
    s["home"]["bot"] = c["bots"]["Engineering"]
    consume(env)
    assert task(env)["native"]["number"] == 21


def test_qa_rejects_duplicate_bots():
    with pytest.raises(ValueError, match="QA"):
        ctl.check_bot_scope({"qa": True, "bots": dict.fromkeys(ctl.ROLES, "Deck QA Test")})


def test_worker_surfaces_decisions_to_its_coordinator(env):
    p, c, _ = env
    prompt = ctl.spec(c, read(p), task(env)).split("Task data: ")[0]
    assert "Never grant permissions" in prompt
    assert "pause that branch" in prompt and "coordinator" in prompt
    assert "Do not proceed on silence" in prompt
