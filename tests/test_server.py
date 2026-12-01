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
    srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(tmp_path / "t.db", tmp_path / "raw", 0))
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
    body = urllib.request.urlopen(url + "/").read().decode()
    assert "Send to meu-ipca" in body and "javascript:" in body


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
