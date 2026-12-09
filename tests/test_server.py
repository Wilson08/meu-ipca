import json
import threading
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlencode

import pytest

from meu_ipca import db
from meu_ipca.server import make_handler

SAMPLE = Path(__file__).parent.parent / "data" / "samples" / "nfce-sp-sample.html"
SEFAZ = "https://www.nfce.fazenda.sp.gov.br"


@pytest.fixture
def server(tmp_path):
    static = tmp_path / "dist"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>dashboard</title>")
    (static / "assets" / "app.js").write_text("console.log(1)")
    fake_ipca = lambda start, end: [{"data": "01/11/2026", "valor": "0.20"}]  # noqa: E731
    handler = make_handler(tmp_path / "t.db", tmp_path / "raw", 0, static_dir=static, ipca_fetch=fake_ipca)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}", tmp_path
    srv.shutdown()
    srv.server_close()


def post(url, html, origin=SEFAZ):
    req = urllib.request.Request(url + "/ingest", data=urlencode({"html": html}).encode(), method="POST")
    if origin:
        req.add_header("Origin", origin)
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, resp.read().decode()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode()


def test_install_page_has_bookmarklet(server):
    url, _ = server
    body = urllib.request.urlopen(url + "/install").read().decode()
    assert "Send to meu-ipca" in body and "javascript:" in body


def test_serves_dashboard_and_assets(server):
    url, _ = server
    assert "dashboard" in urllib.request.urlopen(url + "/").read().decode()
    with urllib.request.urlopen(url + "/assets/app.js") as resp:
        assert "javascript" in resp.headers["Content-Type"]
    # unknown paths and path traversal fall back to the dashboard, never outside dist/
    assert "dashboard" in urllib.request.urlopen(url + "/../t.db").read().decode()
    assert "dashboard" in urllib.request.urlopen(url + "/receipts").read().decode()


def test_api_data(server):
    url, _ = server
    post(url, SAMPLE.read_text())
    data = json.load(urllib.request.urlopen(url + "/api/data"))
    assert [s["city"] for s in data["stores"]] == ["Campinas"]
    (receipt,) = data["receipts"]
    assert receipt["total"] == 2210.0 and receipt["item_count"] == 3
    assert data["items"][1]["quantity"] == 1.065
    assert data["official_ipca"]["months"] == [{"month": "2026-11", "pct": 0.2}]


def test_ingest_saves_invoice_and_raw_page(server):
    url, tmp = server
    status, body = post(url, SAMPLE.read_text())
    assert status == 200 and "Saved: 3 items" in body
    assert (tmp / "raw" / "35261100000000000100650010000001231000001234.html").exists()
    assert db.connect(tmp / "t.db").execute("SELECT COUNT(*) FROM items").fetchone()[0] == 3

    status, body = post(url, SAMPLE.read_text())
    assert status == 200 and "Already imported" in body


def test_ingest_rejects_other_origins(server):
    url, _ = server
    assert post(url, SAMPLE.read_text(), origin="https://evil.example")[0] == 403
    assert post(url, SAMPLE.read_text(), origin=None)[0] == 403
    status, body = post(url, SAMPLE.read_text(), origin="http://localhost:8765")
    assert status == 403 and "QR code" in body


def test_ingest_accepts_hidden_origin(server):
    # SEFAZ pages with a no-referrer policy make the browser send "Origin: null".
    url, _ = server
    assert post(url, SAMPLE.read_text(), origin="null")[0] == 200


def test_ingest_reports_unparseable_page(server):
    url, _ = server
    status, body = post(url, "<html><body>nope</body></html>")
    assert status == 422 and "Could not import" in body


# ---------------------------------------------------------------- with a token (deployed)

TOKEN = "test-token-0123456789abcdef"
DISCOUNT = SAMPLE.parent / "receipt-discount.html"
DISCOUNT_KEY = "35261111222333000181650080000123451080720591"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


@pytest.fixture
def locked(tmp_path):
    static = tmp_path / "dist"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html><title>dashboard</title>")
    handler = make_handler(tmp_path / "t.db", tmp_path / "raw", 0, static_dir=static,
                           ipca_fetch=lambda s, e: [], token=TOKEN)
    srv = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}", tmp_path
    srv.shutdown()
    srv.server_close()


def call(url, method="GET", data=None, headers=None):
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    opener = urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(req) as resp:
            return resp.status, dict(resp.headers), resp.read().decode()
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers), exc.read().decode()


def api_post(url, payload, token=TOKEN):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    status, _, body = call(url + "/api/receipts", "POST", json.dumps(payload).encode(), headers)
    return status, json.loads(body)


def test_locked_server_requires_login(locked):
    url, _ = locked
    status, headers, _ = call(url + "/")
    assert status == 303 and headers["Location"].startswith("/login")
    assert call(url + "/api/data")[0] == 401
    assert call(url + "/install")[0] == 303
    assert call(url + "/healthz")[0] == 200


def test_home_screen_files_need_no_login(locked):
    url, tmp = locked
    (tmp / "dist" / "manifest.webmanifest").write_text('{"name": "Meu IPCA"}')
    status, headers, body = call(url + "/manifest.webmanifest")
    assert status == 200 and headers["Content-Type"].startswith("application/manifest+json")
    # only the listed files: anything else in dist still needs the login
    (tmp / "dist" / "other.json").write_text("{}")
    assert call(url + "/other.json")[0] == 303
    # a listed file that isn't built falls through to the login, not to index.html
    assert call(url + "/icon-192.png")[0] == 303


def test_login_sets_session_cookie(locked):
    url, _ = locked
    form = urlencode({"token": "wrong", "next": "/"}).encode()
    assert call(url + "/login", "POST", form)[0] == 401
    form = urlencode({"token": TOKEN, "next": "/install"}).encode()
    status, headers, _ = call(url + "/login", "POST", form, {"X-Forwarded-Proto": "https"})
    assert status == 303 and headers["Location"] == "/install"
    cookie = headers["Set-Cookie"]
    assert "HttpOnly" in cookie and "Secure" in cookie
    session = cookie.split(";")[0]
    status, _, body = call(url + "/install", headers={"Cookie": session, "Host": "ipca.example",
                                                     "X-Forwarded-Proto": "https"})
    # The bookmarklet posts to the public address and carries the token.
    assert status == 200 and "https://ipca.example/ingest" in body and TOKEN in body
    assert call(url + "/api/data", headers={"Cookie": session})[0] == 200


def test_login_ignores_offsite_next(locked):
    url, _ = locked
    form = urlencode({"token": TOKEN, "next": "//evil.example"}).encode()
    assert call(url + "/login", "POST", form)[1]["Location"] == "/"


def test_bookmarklet_needs_token_when_locked(locked):
    url, _ = locked
    page = SAMPLE.read_text()
    status, _, _ = call(url + "/ingest", "POST", urlencode({"html": page}).encode(), {"Origin": SEFAZ})
    assert status == 401
    status, _, body = call(url + "/ingest", "POST", urlencode({"html": page, "token": TOKEN}).encode(),
                           {"Origin": SEFAZ})
    assert status == 200 and "Saved" in body


def test_api_receipt_added_then_duplicate(locked):
    url, tmp = locked
    payload = {"key": DISCOUNT_KEY, "url": "https://x", "captured_at": "2026-12-06T16:18:47-03:00",
               "html": DISCOUNT.read_text()}
    status, body = api_post(url, payload)
    assert status == 200 and body["status"] == "added"
    assert body["summary"]["items"] == 4
    assert (body["summary"]["total"], body["summary"]["discount"]) == ("98.56", "0.65")
    assert (tmp / "raw" / f"{DISCOUNT_KEY}.html").exists()
    assert api_post(url, payload)[1]["status"] == "duplicate"
    conn = db.connect(tmp / "t.db")
    assert conn.execute("SELECT discount FROM invoices").fetchone()[0] == "0.65"


def test_api_receipt_rejections(locked):
    url, tmp = locked
    page = DISCOUNT.read_text()
    assert api_post(url, {"key": DISCOUNT_KEY, "html": page}, token=None)[0] == 401
    assert api_post(url, {"key": DISCOUNT_KEY, "html": page}, token="nope")[0] == 401
    assert api_post(url, {"key": "123", "html": page})[0] == 400
    status, body = api_post(url, {"key": "3" * 44, "html": page})
    assert status == 422 and "different receipt" in body["error"]
    status, body = api_post(url, {"key": DISCOUNT_KEY, "html": "<title>Request Rejected</title>"})
    assert status == 422 and body["status"] == "rejected"
    assert len(list((tmp / "raw" / "failed").iterdir())) == 2


def test_refuses_public_address_without_token(tmp_path):
    from meu_ipca.server import serve
    with pytest.raises(SystemExit, match="MEU_IPCA_TOKEN"):
        serve(tmp_path / "t.db", tmp_path / "raw", 0, host="0.0.0.0")
    with pytest.raises(SystemExit, match="too short"):
        serve(tmp_path / "t.db", tmp_path / "raw", 0, host="0.0.0.0", token="short")
