"""Loopback integration tests. The control adapter never sees real credentials or an Orca host."""

import json
import sys
import threading
from http.client import HTTPConnection
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from orca import bridge
from orca.progress import init, read
from orca.sample import example


@pytest.fixture
def api(tmp_path, monkeypatch):
    board = tmp_path / "demo.roadmap.json"
    init(board, example())
    doc = read(board)
    adapter = SimpleNamespace(request=Mock(return_value=doc), reconcile=Mock())
    monkeypatch.setitem(sys.modules, "orca.control", adapter)
    with bridge.LoopbackServer(("127.0.0.1", 0), bridge.Handler) as server:
        server.config = {"control": True, "project": doc["project"], "key": "a" * 48}
        server.board = board
        server.sync_state = "ok"
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        host = "127.0.0.1:" + str(server.server_port)
        headers = {"Host": host, "Origin": "http://" + host, "Content-Type": "application/json", "X-Deck-Key": server.config["key"]}
        data = {"project": doc["project"], "op": "edit", "key": "C1", "seq": 0}

        def send(body=None, *, extra=(), remove=(), method="POST", path="/action", **updates):
            body = json.dumps(data).encode() if body is None else body
            fields = {**headers, "Content-Length": str(len(body)), **updates}
            conn = HTTPConnection(*server.server_address, timeout=3)
            try:
                conn.putrequest(method, path, skip_host=True)
                for name, value in [*fields.items(), *extra]:
                    if name not in remove:
                        conn.putheader(name, value)
                conn.endheaders(body)
                resp = conn.getresponse()
                return resp.status, resp.headers, resp.read()
            finally:
                conn.close()

        try:
            yield SimpleNamespace(server=server, adapter=adapter, send=send, doc=doc, data=data)
        finally:
            server.shutdown()
            thread.join()


def test_action_and_access(api):
    for method, path in [("GET", "/board"), ("POST", "/action")]:
        status, headers, body = api.send(method=method, path=path, **{"Sec-Fetch-Site": "same-origin"})
        assert status == 200 and json.loads(body) == api.doc
        assert headers["X-Deck-Control"] == "on"
        assert headers["Cache-Control"] == "no-store"
        assert headers.get("Access-Control-Allow-Origin") is None
        assert b"a" * 48 not in body
    api.adapter.request.assert_called_once_with(api.server.board, api.server.config, api.data)
    api.server.config["control"] = 1
    assert api.send(method="GET", path="/board")[1]["X-Deck-Control"] == "off"
    assert api.send()[0] == 403
    api.adapter.request.assert_called_once()


def test_action_guards(api):
    for header in ("Host", "Origin", "X-Deck-Key"):
        assert api.send(remove=[header])[0] == 403
        assert api.send(**{header: "bad"})[0] == 403
        assert api.send(extra=[(header.lower(), "bad")])[0] == 403
    assert api.send(**{"Sec-Fetch-Site": "cross-site"})[0] == 403
    assert api.send(extra=[("Content-Length", "1")])[0] == 400
    assert api.send(**{"Transfer-Encoding": "chunked"})[0] == 400
    assert api.send(**{"Content-Type": "text/plain"})[0] == 415
    assert api.send(remove=["Content-Length"])[0] == 400
    assert api.send(**{"Content-Length": str(16 * 1024 + 1)})[0] == 413
    assert api.send(path="/board")[0] == 404
    for body in (b"not JSON", b"[]", b'{"a":1,"a":2}', b'{"x":NaN}', b'{"x":1e9999}', b'{"x":"\\ud800"}'):
        assert api.send(body)[0] == 400
    assert api.send(b'{"project":"wrong"}')[0] == 403
    api.server.config["project"] = "other"
    assert api.send(b'{"project":"other"}')[0] == 403
    with pytest.raises(ValueError, match="control project"):
        bridge.serve(api.server.board, api.server.config)
    api.adapter.request.assert_not_called()


def test_action_failure_is_safe(api):
    api.adapter.request.side_effect = ValueError("Stale task")
    assert api.send()[0::2] == (409, b'{"error": "Stale task"}')
    api.adapter.request.side_effect = RuntimeError("secret")
    status, _, body = api.send()
    assert status == 503 and b"secret" not in body


def test_native_watch_recovers(api):
    stop = Mock()
    stop.is_set.side_effect = [False, False, True]
    api.adapter.reconcile.side_effect = [RuntimeError("offline"), None]
    bridge.watch_native(api.server, stop)
    assert api.adapter.reconcile.call_count == 2
    assert not api.server.native_offline
    stop.wait.assert_called_with(6)


def test_mobile_bootstrap(api):
    status, _, html = api.send(method="GET", path="/")
    assert status == 200 and html.count(b"<script ") == 1 and b'src="deck.js"' in html
    status, headers, bundle = api.send(method="GET", path="/deck.js")
    assert status == 200 and headers["Content-Type"].startswith("text/javascript")
    assert "script-src 'self'" in headers["Content-Security-Policy"]
    assert headers["Cache-Control"] == "no-store"
    order = [
        bundle.index((bridge.HERE / name).read_bytes())
        for name in ("roadmap/view.js", "roadmap/dag.js", "roadmap/controls.js", "mobile.js")
    ]
    assert order == sorted(order)
    assert api.server.config["key"].encode() not in bundle
    assert api.doc["project"].encode() not in bundle
    api.adapter.request.assert_not_called()


def test_mobile_theme_is_authenticated_ephemeral_and_never_a_task(api):
    def put(body, **headers):
        return api.send(json.dumps(body).encode(), path="/theme", **headers)

    def get():
        return api.send(method="GET", path="/board")

    tokens = {
        "background": "rgb(19, 20, 21)",
        "foreground": "#fff",
        "primary": "oklch(0.87 0.21 94.6 / 0.5)",
        "font-sans": '"PingFang SC", "苹方", sans-serif',
        "radius": ".5rem",
    }
    data = {"project": api.doc["project"], "theme": {"mode": "dark", "vars": tokens}}
    assert get()[1]["X-Deck-Theme"] == "none"
    assert put(data, remove=["X-Deck-Key"])[0] == 403
    assert put(data, Origin="https://untrusted.invalid")[0] == 403
    assert put({**data, "project": "elsewhere"})[0] == 403
    assert put(dict(data, action=api.data))[0] == 400
    assert put(data)[0::2] == (200, b'{"ok":true}')
    for name, value in [
        ("background", "url(evil)"),
        ("foreground", "red; --anything:blue"),
        ("font-sans", api.server.config["key"]),
        ("radius", "var(--inject)"),
        ("card", "rgb(100% 2 3)\r\nheader"),
        ("unknown", "red"),
        ("accent", 10),
    ]:
        bad = {"mode": "dark", "vars": {**tokens, name: value}}
        assert put({**data, "theme": bad})[0] == 400
    status, headers, body = get()
    assert status == 200 and json.loads(body) == api.doc == read(api.server.board)
    assert json.loads(headers["X-Deck-Theme"]) == data["theme"]
    assert "X-Deck-Theme" not in api.send(method="GET", path="/board", remove=["X-Deck-Key"])[1]
    assert "X-Deck-Theme" not in api.send(method="GET", path="/")[1]
    data["theme"]["mode"] = "light"
    assert put(data)[0] == 200
    assert json.loads(get()[1]["X-Deck-Theme"])["mode"] == "light"
    api.adapter.request.assert_not_called()
