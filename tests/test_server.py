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
