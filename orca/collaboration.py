"""Outbox for version-scoped second opinions. No event text enters a wake-up."""

import hashlib
import json
import re
import secrets
import time

from . import control
from .progress import exclusive, now, save, tasks

MODES = ("discuss", "cross-validate", "review", "debate")
COLLABORATOR = "Research Collaborator"
ACTIVE = ("queued", "sent", "uncertain")
FLAGS = {
    "[判据]": "discuss",
    "[主张]": "review",
    "[结果]": "cross-validate",
    "[方向]": "discuss",
    "[反证]": "debate",
    "[方法]": "debate",
}


def enabled(c, doc):
    return (
        control.confirmed(c)
        and not (c.get("standalone") or doc.get("standalone"))
        and c.get("collaboration") is True
        and c.get("control") is True
        and c.get("project") == doc.get("project")
        and bool(c.get("project"))
        and bool(c.get("qa")) == bool(doc.get("qa"))
    )


def store(c):
    return control.private(c) / "collaboration" / "requests.json"


def ledger(c):
    f = store(c)
    if f.is_symlink() or f.parent.is_symlink():
        raise ValueError("Invalid outbox")
    d = json.loads(f.read_text()) if f.exists() else None
    if not d or d["project"] != c["project"]:
        raise ValueError("协作记录未初始化或项目不符")
    return d


def initialize(path, c):
    with exclusive(path):
        doc = control.checked(path, c)
        if not enabled(c, doc):
            raise ValueError("未启用协作")
        f = store(c)
        f.parent.mkdir(mode=0o700, exist_ok=True)
        if f.exists() or f.is_symlink() or f.parent.is_symlink() or f.parent.stat().st_mode & 0o077:
            raise ValueError("协作记录已存在或权限错误")
        events = doc["events"]
        save(
            f,
            {
                "project": c["project"],
                "cursor": len(events),
                "anchor": events[-1]["id"] if events else None,
                "jobs": [],
            },
        )


def content_seq(t, doc):
    # Linking a supervised Worker can bump the native Item version during review.
    # Only skip the trailing metadata events, never a newer research update.
    seq = t["seq"]
    for e in reversed(doc["events"]):
        if e["task"] != t["key"]:
            continue
        if e["seq"] != seq or e["action"] != "item-sync" or e["role"] != "Orca":
            break
        seq -= 1
    return seq


def revision(t, doc):
    v = t.get("version")
    if v and t["state"] in ("review", "verified", "done", "changes"):
        return v
    fields = (
        "key",
        "title",
        "accept",
        "state",
        "needs",
        "refs",
        "kind",
        "owner",
        "note",
        "version",
        "evidence",
    )
    scope = [content_seq(t, doc), *(t.get(k) for k in fields)]
    scope.extend(t.get("native", {}).get(k) for k in ("uid", "role", "status"))
    return "s-" + hashlib.sha256(json.dumps(scope, sort_keys=True).encode()).hexdigest()


def change(j, status):
    j.update(status=status, at=now())


def add(d, doc, t, mode, cause, event=None):
    # One active request per task and mode/version de-duplication. Never replay a delivery.
    rev = revision(t, doc)
    for j in reversed(d["jobs"]):
        if j["key"] != t["key"] or j["revision"] != rev:
            continue
        if j["mode"] == mode and j["status"] != "blocked":
            return j
        if j["status"] in ACTIVE:
            if cause == "manual":
                raise ValueError("此任务已有待处理协作，请在 Lead 对话核对。")
            if j["mode"] == mode:
                return j
    j = {
        "id": secrets.token_hex(12),
        "key": t["key"],
        "seq": t["seq"],
        "mode": mode,
        "revision": rev,
        "cause": cause,
        "event": event,
        "status": "queued",
        "at": now(),
    }
    if doc.get("twoBots") is True:
        j["collaborator"] = COLLABORATOR
    d["jobs"].append(j)
    return j


def refresh(d, doc, c):
    events = doc["events"]
    i = d["cursor"]
    if i > len(events) or (i and events[i - 1]["id"] != d["anchor"]):
        raise ValueError("协作记录与项目历史不连续，停止自动回放")
    ts = tasks(doc)
    for e in events[i:]:
        t = ts.get(e["task"])
        if not t or not control.title_in_scope(c, t["title"]):
            continue
        if e["action"] in ("pass", "changes") and e["role"] == "Reviewer":
            for j in d["jobs"]:
                if j["key"] == e["task"] and j["mode"] == "review" and j["revision"] == e["version"] and j["status"] in ACTIVE:
                    change(j, "complete")
        elif (
            e["action"] == "submit"
            and e["role"] == t["owner"]
            and t["state"] == "review"
            and t.get("version") == e["version"]
            and re.fullmatch("[a-f0-9]{64}", e["version"])
            and t.get("evidence")
            and e["seq"] == content_seq(t, doc)
        ):
            add(d, doc, t, "review", "submit", e["id"])
        elif e["action"] == "update" and e["role"] in ("Lead", t["owner"]) and t["state"] == "doing" and e["seq"] == content_seq(t, doc):
            for prefix, mode in FLAGS.items():
                if e["note"].startswith(prefix):
                    add(d, doc, t, mode, "milestone", e["id"])
                    break
    d.update(cursor=len(events), anchor=events[-1]["id"] if events else None)
    for j in d["jobs"]:
        t = ts.get(j["key"])
        if j["status"] in ACTIVE and (not t or revision(t, doc) != j["revision"] or (j["cause"] == "submit" and t["state"] != "review")):
            change(j, "blocked")


def project(doc, c):
    if not enabled(c, doc):
        return doc
    control.check_bot_scope(c)
    jobs = ledger(c)["jobs"]
    ts = tasks(doc)
    doc["collaborationEnabled"] = True
    for j in jobs:
        t = ts.get(j["key"])
        if t and revision(t, doc) == j["revision"]:
            t["collaboration"] = {k: j[k] for k in ("mode", "status", "at")}
    return doc


def request(path, c, a):
    if (
        set(a) != {"op", "mode", "key", "project", "seq", "confirmed"}
        or a["op"] != "collaborate"
        or a["confirmed"] is not True
        or a["mode"] not in MODES
        or type(a["seq"]) is not int
        or not isinstance(a["key"], str)
        or not re.fullmatch("[a-zA-Z0-9_-]{1,20}", a["key"])
    ):
        raise ValueError("协作请求无效")
    with exclusive(path):
        doc = control.checked(path, c)
        t = tasks(doc).get(a["key"])
        if not enabled(c, doc) or a["project"] != doc["project"] or not t or a["seq"] != t["seq"] or t.get("pending"):
            raise ValueError("项目或任务已变化，请刷新")
        control.check_title(c, t["title"])
        d = ledger(c)
        refresh(d, doc, c)
        add(d, doc, t, a["mode"], "manual")
        save(store(c), d)
        return doc


def lookup(d, token):
    job = next((j for j in d["jobs"] if j["id"] == token), None)
    if not job:
        raise ValueError("Unknown request")
    return job


def finish(path, c, token, status):
    if status not in ("blocked", "complete"):
        raise ValueError("Invalid status")
    with exclusive(path):
        doc = control.checked(path, c)
        d = ledger(c)
        refresh(d, doc, c)
        j = lookup(d, token)
        if j["status"] == status:
            save(store(c), d)
            return
        if j["status"] not in ACTIVE or (
            status == "complete"
            and (j["cause"] == "submit" or (control.two_bots(c) and j["mode"] == "review" and tasks(doc)[j["key"]]["state"] == "review"))
        ):
            raise ValueError("正式审阅需要同版独立回执，旧版本不能合并")
        change(j, status)
        save(store(c), d)


def home_provider(c, role, idle=False):
    handle = control.home(c, role)
    loc = control.cli(c, "agent", "show", handle)
    places = [p for p in loc["places"] if p["orcaSessionId"] == c["homes"][role] and p["hostId"] == "local"]
    if len(places) != 1 or places[0]["agent"] not in ("codex", "claude"):
        raise ValueError(f"无法确认当前 {role}")
    if idle and places[0].get("state") not in ("done", "idle"):
        return None
    return places[0]["agent"]


def lead(c, idle=False):
    return home_provider(c, "Lead", idle)


def defaults(c):
    """Display only. The last chat agent can differ from the next-turn Bot default."""
    if not control.two_bots(c):
        return {}
    control.check_bot_scope(c)
    bots = control.cli(c, "bot", "list")["bots"]
    providers = {}
    for role in ("Lead", "Engineering"):
        matches = [b for b in bots if b["id"] == c["ids"][role] and b["name"] == c["bots"][role]]
        if len(matches) == 1 and matches[0].get("agent") in ("codex", "claude"):
            providers[role.lower() + "DefaultProvider"] = matches[0]["agent"]
    return providers


def routing(mode):
    if mode == "review":
        return (
            "按本版实际作者选另一家模型，不能按 Lead 或任务归属推断。作者不明先核实，混合交付拆分。"
            "只续接已核证的同题独立审阅会话，排除参与讨论、设计、写作或执行的会话。"
            "独立性存疑或盲审用新会话，勿带旧意见。正式审阅核对独立回执后由 Lead 代录。"
        )
    if mode == "cross-validate":
        return "由当前 Lead 另一家的全新 Worker 独立复算，只共享本轮问题与证据，不传旧意见。"
    return "由当前 Lead 的另一家模型参与，同一研究问题的讨论和反证优先续接合格的原会话与核实过的上下文。"


def skill_reference(c):
    """Only a local skill folder name may enter a Lead notification."""
    if "collaborationSkill" not in c:
        return "本项目在 Lead 指令中指定的协作 Skill"
    name = c["collaborationSkill"]
    if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", name) or len(name) > 64:
        raise ValueError("Invalid collaborationSkill")
    return f"skills/{name}/SKILL.md"


def tick(path, c):
    with exclusive(path):
        doc = control.checked(path, c)
        if not enabled(c, doc):
            return
        d = ledger(c)
        old = json.dumps(d)
        refresh(d, doc, c)
        if json.dumps(d) != old:
            save(store(c), d)
        job = next((j for j in d["jobs"] if j["status"] == "queued"), None)
        if not job or any(t.get("pending") or t.get("run", {}).get("leadPending") for t in doc["tasks"]):
            return
        if time.time() - d.get("delivery", 0) < 15:
            return
    if not lead(c, idle=True):
        return
    with exclusive(path):
        doc = control.checked(path, c)
        if not enabled(c, doc):
            return
        d = ledger(c)
        old = json.dumps(d)
        refresh(d, doc, c)
        if json.dumps(d) != old:
            save(store(c), d)
        if any(t.get("pending") or t.get("run", {}).get("leadPending") for t in doc["tasks"]):
            return
        j = lookup(d, job["id"])
        if j["status"] != "queued" or time.time() - d.get("delivery", 0) < 15:
            return
        control.check_title(c, tasks(doc)[j["key"]]["title"])
        skill = skill_reference(c)
        # Persist before communicating. If we die or the receipt is lost, do not resend.
        change(j, "uncertain")
        d["delivery"] = time.time()
        save(store(c), d)
    token = j["id"]
    message = (
        f"Research Lead · Roadmap 协作 {token} · {j['key']} · {j['mode']} · {j['cause']}。"
        f"请先读{skill}，按票号读取同版依据。找不到协作指令时停止并报告缺口。"
        "核实已派审与已收回执，复用同版同范围工作，禁止重复派工。仅限只读协作，不启动实验、不授权、不发布。"
        "若材料不足只列缺口，按协作协议回报。"
    )
    if control.two_bots(c):
        message += f"由本 Home 直接协调 {COLLABORATOR} 的 {j['mode']} 模式，只走本次协作。" + routing(j["mode"])
    if not control.wake(c, "Lead", message):
        raise ValueError("Missing receipt")
    with exclusive(path):
        d = ledger(c)
        j = lookup(d, token)
        if j["status"] == "uncertain":
            change(j, "sent")
            save(store(c), d)


def review_receipt(doc, c, task, action, version):
    """Only an actual independent Worker report can authorize a matching decision."""
    d = ledger(c)
    refresh(d, doc, c)
    matched = [
        j
        for j in d["jobs"]
        if j["key"] == task["key"] and j["mode"] == "review" and j["revision"] == version and j["status"] in {"sent", "uncertain"}
    ]
    if len(matched) != 1 or task["state"] != "review" or version != task.get("version"):
        raise ValueError("需要同版在审请求")
    token = matched[0]["id"]
    if not re.fullmatch("[0-9a-f]{24}", token):
        raise ValueError("Invalid ticket")
    path = store(c).parent / "packets" / (token + ".checked")
    if path.parent.is_symlink() or path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077 or path.stat().st_size > 65536:
        raise ValueError("缺少可信的独立 Worker 回执")
    proof = json.loads(path.read_text())
    expected = {
        "ticket": token,
        "project": doc["project"],
        "key": task["key"],
        "version": version,
        "role": "Lead",
        "home": c["homes"]["Lead"],
        "mode": "review",
        "decision": action,
        "action": action,
    }
    # A pre-migration request can still finish under the original receipt contract.
    if "collaborator" in matched[0] and (
        matched[0]["collaborator"] != COLLABORATOR
        or proof.get("collaborator") != COLLABORATOR
        or proof.get("lane") != "independent-review"
        or proof.get("formal") is not True
        or not proof.get("origin")
        or proof.get("author_dispatch") == proof.get("dispatch")
        or proof.get("author_dispatch")
        and proof["author_dispatch"] != proof["origin"]
        or not re.fullmatch("[a-f0-9]{64}", proof.get("question_id", ""))
    ):
        raise ValueError("需要 Research Collaborator 独立审阅模式的同版回执")
    peer = proof.get("peer")
    runtime = proof.get("runtime") or {}
    if (
        any(proof.get(k) != v for k, v in expected.items())
        or proof.get("verified_report") is not True
        or {proof.get("author"), peer} != {"codex", "claude"}
        or runtime.get("source") != "admitted"
        or any(runtime.get(k) != c["workerDefaults"][peer][k] for k in ("model", "effort"))
        or not all(proof.get(k) for k in ("task_id", "run_id", "message_id", "dispatch"))
        or not all(re.fullmatch("[a-f0-9]{64}", proof.get(k, "")) for k in ("context_id", "reply_sha256"))
    ):
        raise ValueError("回执与作者、版本、实际模型或决定不符")
    return {
        "reviewedBy": peer,
        "reviewMode": "review",
        "collaborator": COLLABORATOR,
        "registeredBy": "Lead",
        "reviewReceipt": proof["reply_sha256"],
    }


def record(path, c, role, line, *, from_chat=False):
    """Retain historical ledger role names while authenticating the two actual Homes."""
    from .progress import WIRE, apply

    control.check_bot_scope(c)
    wire = WIRE.match(line)
    if not wire or role not in {"Lead", "Engineering"} or c.get("project") != wire[1]:
        raise ValueError("需要正确的 Home 和项目")
    if not from_chat and control.native_role(c, control.acting_role(c)) != role:
        raise ValueError("请由当前任务的本机 Home 登记")
    action = wire[4]
    logical = role
    if role == "Lead":
        if action == "submit":
            logical = "Research"
        elif action in ("pass", "changes"):
            logical = "Reviewer"

    def guard(doc, task, kind, version):
        if not doc.get("twoBots") or not enabled(c, doc) or task.get("pending"):
            raise ValueError("项目身份或任务状态已改变")
        control.check_title(c, task["title"])
        if logical == "Reviewer":
            return review_receipt(doc, c, task, kind, version)
        if kind == "close" and role == "Lead":
            prev = next(
                (e for e in reversed(doc["events"]) if e["task"] == task["key"] and e["action"] in ("pass", "changes", "submit", "reopen")),
                None,
            )
            if not prev or prev["action"] != "pass" or prev["role"] != "Reviewer" or prev["version"] != version:
                raise ValueError("缺少同版独立通过记录")
        return {"registeredBy": role}

    return apply(path, logical, line, guard=guard)
