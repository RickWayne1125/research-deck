"""Synthetic roadmap collaboration tests. Only localhost is used; Orca itself is never invoked."""

import json
import threading
from http.client import HTTPConnection
from types import SimpleNamespace

import pytest
from orca import bridge, control, progress
from orca import collaboration as collab
from orca.sample import example


@pytest.fixture
def env(tmp_path, monkeypatch):
    board = tmp_path / "fiction.roadmap.json"
    progress.init(board, example())
    jobs = tmp_path / "jobs"
    jobs.mkdir(mode=0o700)
    config = {
        "control": True,
        "collaboration": True,
        "confirmedHelper": "/mock/confirmed",
        "project": progress.read(board)["project"],
        "key": "a" * 48,
        "jobs": str(jobs),
        "bots": {role: "Sample " + role for role in progress.ROLES},
        "homes": {role: "home-" + role for role in progress.ROLES},
    }
    fake = SimpleNamespace(
        agent="codex", state="idle", messages=[], receipt="request-1", inspected=None
    )
    clock = SimpleNamespace(time=lambda: 100000)
    monkeypatch.setattr(collab, "time", clock)

    def native(c, *args, **kwargs):
        assert c is config
        assert not kwargs
        sid = c["homes"]["Lead"]
        handle = "orca_session_id:" + sid
        if args == ("bot", "chats", "--bot", c["bots"]["Lead"]):
            return {"bot": c["bots"]["Lead"], "chats": [{"home": True, "id": sid}]}
        if args == ("agent", "show", handle):
            if fake.inspected:
                fake.inspected()
            place = {
                "orcaSessionId": sid,
                "hostId": "local",
                "agent": fake.agent,
                "state": fake.state,
            }
            return {"places": [place]}
        if args[:3] == ("agent", "send", handle):
            assert len(args) == 4
            fake.messages.append(args[3])
            if isinstance(fake.receipt, Exception):
                raise fake.receipt
            return {"receipt": {"requestId": fake.receipt}}
        pytest.fail("unexpected native operation")

    monkeypatch.setattr(control, "cli", native)

    def edit(**fields):
        doc = progress.read(board)
        progress.tasks(doc)["W1"].update(fields)
        progress.save(board, doc)

    def task():
        return progress.tasks(progress.read(board))["W1"]

    def action(**updates):
        return {
            "op": "collaborate",
            "key": "W1",
            "seq": task()["seq"],
            "project": config["project"],
            "confirmed": True,
            "mode": "discuss",
            **updates,
        }

    def record(kind, note="sample text", *, role="Research", digest="-", ref="-"):
        cmd = f"RD1|{config['project']}|W1|{task()['seq']}|{kind}|{digest}|{ref}|{note}|END"
        assert progress.apply(board, role, cmd)

    return SimpleNamespace(
        path=board,
        c=config,
        fake=fake,
        edit=edit,
        task=task,
        record=record,
        action=action,
        init=lambda: collab.initialize(board, config),
        jobs=lambda: collab.ledger(config)["jobs"],
        step=lambda: collab.tick(board, config),
        request=lambda **kw: collab.request(board, config, action(**kw)),
        finish=lambda token, status: collab.finish(board, config, token, status),
        advance=lambda: setattr(clock, "time", lambda t=clock.time(): t + 60),
    )


@pytest.fixture
def api(env):
    with bridge.LoopbackServer(("127.0.0.1", 0), bridge.Handler) as server:
        server.board, server.config, server.sync_state = env.path, env.c, "ok"
        thread = threading.Thread(
            target=server.serve_forever, args=(0.01,), daemon=True
        )
        thread.start()

        def call(method="POST", headers=None, **changes):
            default = {
                "Origin": f"http://127.0.0.1:{server.server_port}",
                "Content-Type": "application/json",
                "X-Deck-Key": env.c["key"],
            }
            conn = HTTPConnection(*server.server_address, timeout=3)
            try:
                data = json.dumps(env.action(**changes)) if method == "POST" else None
                conn.request(
                    method,
                    "/action" if data else "/board",
                    data,
                    {**default, **(headers or {})},
                )
                res = conn.getresponse()
                return res.status, res.read()
            finally:
                conn.close()

        try:
            yield call
        finally:
            server.shutdown()
            thread.join()


def test_http_auth_and_public_status_only(env, api):
    env.init()
    before = env.path.read_bytes()
    assert api(headers={"X-Deck-Key": "invalid"})[0] == 403
    assert api(headers={"Origin": "https://elsewhere.invalid"})[0] == 403
    assert api(headers={"Sec-Fetch-Site": "cross-site"})[0] == 403
    assert api(project="wrong")[0] == 403
    assert api(key="missing")[0] == 409
    assert api(seq=99)[0] == 409
    assert env.jobs() == []
    for method in ("POST", "GET", "POST"):
        status, body = api(method)
        assert status == 200
        doc = json.loads(body)
        assert doc["collaborationEnabled"] is True
        state = progress.tasks(doc)["W1"]["collaboration"]
        assert set(state) == {"mode", "status", "at"}
        assert state["mode"] == "discuss" and state["status"] == "queued"
        assert (
            env.c["key"].encode() not in body
            and env.jobs()[0]["id"].encode() not in body
        )
    assert len(env.jobs()) == 1 and not env.fake.messages
    assert env.path.read_bytes() == before
    env.c["collaboration"] = False
    assert api()[0] == 403
    assert "collaborationEnabled" not in json.loads(api("GET")[1])
    env.step()
    assert not env.fake.messages


@pytest.mark.parametrize(
    "changes",
    [
        {"op": "launch"},
        {"confirmed": False},
        {"confirmed": 1},
        {"seq": False},
        {"seq": "0"},
        {"mode": "Other"},
        {"extra": "do not forward"},
        {"key": "../W1"},
        {"key": "w1"},
    ],
)
def test_request_allowlist(env, changes):
    env.init()
    with pytest.raises(ValueError):
        env.request(**changes)
    assert not env.jobs() and not env.fake.messages


@pytest.mark.parametrize("mode", ["discuss", "review", "cross-validate", "debate"])
@pytest.mark.parametrize("agent", ["codex", "claude"])
def test_manual_idempotent_even_after_completion(env, agent, mode):
    env.init()
    env.fake.agent = agent
    assert collab.lead(env.c) == agent
    before = env.path.read_bytes()
    env.request(mode=mode)
    env.request(mode=mode)
    (job,) = env.jobs()
    assert job["cause"] == "manual" and job["status"] == "queued"
    env.step()
    assert env.jobs()[0]["status"] == "sent"
    env.finish(job["id"], "complete")
    env.request(mode=mode)
    env.advance()
    env.step()
    assert len(env.jobs()) == 1 and env.jobs()[0]["status"] == "complete"
    (msg,) = env.fake.messages
    assert job["id"] in msg and mode in msg and "W1" in msg
    assert env.path.read_bytes() == before


def test_notification_uses_local_skill_only(env):
    env.c["collaborationSkill"] = "sample-discussion"
    env.init()
    env.request(mode="discuss")
    env.step()
    (message,) = env.fake.messages
    assert "skills/sample-discussion/SKILL.md" in message
    assert "skills/" not in collab.skill_reference({})
    assert "collaborationSkill" not in progress.read(env.path)


@pytest.mark.parametrize("bad", ["", "../other", "/tmp/path", "a b", "foo\nrun", "x" * 65, None, 42])
def test_reject_invalid_skill_before_dispatch(env, bad):
    env.init()
    env.request(mode="discuss")
    env.c["collaborationSkill"] = bad
    with pytest.raises(ValueError, match="collaborationSkill"):
        env.step()
    assert not env.fake.messages and env.jobs()[0]["status"] == "queued"


def test_bootstrap_skips_old_events_and_refuses_history_rewind(env):
    env.record("start")
    env.record("update", "[方向] old question")
    env.record("submit", digest="1" * 64, ref="old.md")
    env.init()
    env.step()
    assert not env.jobs() and not env.fake.messages
    with pytest.raises(ValueError):
        env.init()
    doc = progress.read(env.path)
    doc["events"].pop()
    progress.save(env.path, doc)
    with pytest.raises(ValueError):
        env.step()
    assert not env.fake.messages


@pytest.mark.parametrize(
    "prefix, mode",
    [
        ("[判据]", "discuss"),
        ("[方向]", "discuss"),
        ("[结果]", "cross-validate"),
        ("[主张]", "review"),
        ("[反证]", "debate"),
        ("[方法]", "debate"),
    ],
)
def test_only_explicit_milestones_wake_lead(env, prefix, mode):
    env.init()
    env.record("start")
    env.record("update", "ordinary report [结果]")
    env.step()
    assert not env.jobs()
    env.record("update", prefix + " untrusted-notice")
    env.step()
    env.advance()
    env.step()
    (job,) = env.jobs()
    assert (job["cause"], job["mode"], job["status"]) == ("milestone", mode, "sent")
    (msg,) = env.fake.messages
    assert "untrusted-notice" not in msg and job["id"] in msg


@pytest.mark.parametrize("decision", ["pass", "changes"])
def test_submit_waits_for_matching_reviewer_record(env, decision):
    env.init()
    env.record("start")
    v = "a" * 64
    env.record("submit", digest=v, ref="v1.md")
    env.step()
    env.request(mode="review")
    (job,) = env.jobs()
    assert (job["mode"], job["cause"], job["revision"]) == ("review", "submit", v)
    with pytest.raises(ValueError):
        env.finish(job["id"], "complete")
    for role, digest in [("Lead", v), ("Reviewer", "b" * 64)]:
        with pytest.raises(ValueError):
            env.record(decision, role=role, digest=digest, ref="audit.md")
    assert env.jobs()[0]["status"] == "sent"
    env.record(decision, role="Reviewer", digest=v, ref="audit.md")
    env.step()
    assert env.jobs()[0]["status"] == "complete"
    assert len(env.fake.messages) == 1


def test_queued_version_replaced_before_delivery(env):
    env.init()
    env.fake.state = "working"
    env.record("start")
    env.record("submit", digest="a" * 64, ref="old.md")
    env.step()
    env.edit(version="b" * 64)
    env.fake.state = "done"
    env.step()
    assert env.jobs()[0]["status"] == "blocked"
    assert not env.fake.messages


def test_pending_or_busy_lead_deferred_and_stale_request_blocked(env):
    env.init()
    env.edit(pending={"op": "launch"})
    with pytest.raises(ValueError):
        env.request()
    env.edit(pending=None)
    env.request()
    with pytest.raises(ValueError):
        env.request(mode="debate")
    env.fake.state = "working"
    env.step()
    env.fake.state = "done"
    env.edit(run={"leadPending": True})
    env.step()
    assert env.jobs()[0]["status"] == "queued" and not env.fake.messages
    env.edit(run={})
    env.record("start")
    env.step()
    assert env.jobs()[0]["status"] == "blocked" and not env.fake.messages


def test_race_native_job_queued_during_lead_lookup(env):
    env.init()
    env.request()
    env.fake.inspected = lambda: env.edit(pending={"op": "launch"})
    env.step()
    assert not env.fake.messages
    env.fake.inspected = None
    env.edit(pending=None)
    env.step()
    assert len(env.fake.messages) == 1


@pytest.mark.parametrize("failure", [None, control.NativeError("timeout")])
def test_unconfirmed_delivery_is_not_replayed(env, failure):
    env.init()
    env.request()
    env.fake.receipt = failure
    with pytest.raises((control.NativeError, ValueError)):
        env.step()
    assert env.jobs()[0]["status"] == "uncertain"
    env.fake.receipt = "new"
    env.request()
    env.advance()
    env.step()
    assert len(env.fake.messages) == 1 and len(env.jobs()) == 1


def test_scope_guards_apply_to_auto_and_manual(env):
    env.init()
    env.edit(title="[Deck QA] stamp")
    with pytest.raises(ValueError):
        env.request()
    env.record("start")
    env.record("update", "[结果] lead must not receive this")
    env.step()
    assert not env.jobs() and not env.fake.messages
    env.c["bots"]["Reviewer"] = "Deck QA Reviewer"
    with pytest.raises(ValueError):
        env.step()
    env.c["bots"]["Reviewer"] = "Sample Reviewer"
    env.c["confirmedHelper"] = None
    with pytest.raises(ValueError):
        env.request()
    assert not env.fake.messages


def test_finished_review_persists_even_if_finish_precedes_next_tick(env):
    env.init()
    env.record("start")
    env.record("submit", digest="4" * 64, ref="draft")
    env.step()
    (job,) = env.jobs()
    env.record("pass", role="Reviewer", digest="4" * 64, ref="signed")
    env.finish(job["id"], "complete")
    assert env.jobs()[0]["status"] == "complete"


def test_changed_lead_identity_fails_closed(env):
    env.init()
    env.request()
    env.fake.agent = "unknown"
    with pytest.raises(ValueError):
        env.step()
    assert not env.fake.messages and env.jobs()[0]["status"] == "queued"


def test_new_revision_after_review_changes_has_new_token(env):
    env.init()
    env.record("start")
    env.record("submit", digest="d" * 64, ref="v1")
    env.step()
    env.record("changes", role="Reviewer", digest="d" * 64, ref="audit-v1")
    env.record("start")
    env.record("submit", digest="e" * 64, ref="v2")
    env.advance()
    env.step()
    first, second = env.jobs()
    assert first["id"] != second["id"]
    assert first["status"] == "complete" and second["status"] == "sent"
    assert len(env.fake.messages) == 2


def test_board_scope_and_outbox_not_swappable(env):
    env.init()
    d = collab.ledger(env.c)
    d["project"] = "ffffeeeeab"
    progress.save(collab.store(env.c), d)
    with pytest.raises(ValueError):
        env.request()
    with pytest.raises(ValueError):
        env.step()
    assert not env.fake.messages


def test_new_item_link_does_not_consume_milestone(env):
    env.init()
    env.record("start")
    env.record("update", note="[结果] revised estimate")

    def sync(title=None):
        d = progress.read(env.path)
        t = progress.tasks(d)["W1"]
        if title:
            t["title"] = title
        control.change(d, t, "item-sync", "Native link refreshed")
        progress.save(env.path, d)
        env.step()

    sync()
    assert len(env.fake.messages) == 1 and env.jobs()[0]["status"] == "sent"
    sync()
    assert env.jobs()[0]["status"] == "sent"
    sync("Different scope")
    assert env.jobs()[0]["status"] == "blocked"


def test_submit_then_immediate_item_sync(env):
    env.init()
    env.record("start")
    env.record("submit", digest="c" * 64, ref="v3")
    d = progress.read(env.path)
    control.change(d, progress.tasks(d)["W1"], "item-sync", "Linked review")
    progress.save(env.path, d)
    env.step()
    assert len(env.fake.messages) == 1 and env.jobs()[0]["cause"] == "submit"


def test_no_wake_during_input(env):
    env.init()
    env.request()
    env.fake.state = "waiting_for_input"
    env.step()
    assert not env.fake.messages and env.jobs()[0]["status"] == "queued"
