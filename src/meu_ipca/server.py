"""Local server that receives receipt pages from the "Send to meu-ipca" bookmarklet.

Listens on 127.0.0.1 only. The bookmarklet submits the page as a form in a new tab,
so the browser shows the result page below.
"""

from __future__ import annotations

import html
import json
import mimetypes
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import db, ipca
from .loader import load_invoice
from .parser import InvoiceParseError

MAX_BODY = 5 * 1024 * 1024
ALLOWED_ORIGINS = {"https://www.nfce.fazenda.sp.gov.br"}
# The built dashboard (web/dist), relative to the repo root.
DEFAULT_STATIC_DIR = Path(__file__).resolve().parents[2] / "web" / "dist"


def bookmarklet(port: int) -> str:
    return (
        "javascript:(()=>{const f=document.createElement('form');"
        f"f.method='POST';f.action='http://localhost:{port}/ingest';f.target='_blank';"
        "f.style.display='none';const t=document.createElement('textarea');"
        "t.name='html';t.value=document.documentElement.outerHTML;"
        "f.appendChild(t);document.body.appendChild(f);f.submit();f.remove();})()"
    )


PAGE = """<!doctype html>
<html lang="pt-br"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>meu-ipca</title>
<style>
  :root {{ color-scheme: light dark; --ok: #1a7f37; --err: #cf222e; }}
  body {{ font: 16px/1.5 system-ui, sans-serif; max-width: 40rem; margin: 3rem auto; padding: 0 1rem; }}
  .button {{ display: inline-block; padding: .6rem 1rem; border-radius: .5rem;
             background: #0969da; color: #fff; text-decoration: none; font-weight: 600; }}
  .ok {{ color: var(--ok); }} .err {{ color: var(--err); }}
  table {{ border-collapse: collapse; width: 100%; font-size: .9rem; }}
  td, th {{ padding: .25rem .5rem; border-bottom: 1px solid #8884; text-align: left; }}
  td.n {{ text-align: right; font-variant-numeric: tabular-nums; }}
</style></head><body>{body}</body></html>"""


def _install_page(port: int) -> str:
    link = html.escape(bookmarklet(port), quote=True)
    return PAGE.format(body=f"""
<h1>meu-ipca</h1>
<p>The server is running. To install the button:</p>
<ol>
  <li>Make sure the bookmarks bar is visible (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>).</li>
  <li>Drag this button to the bookmarks bar: <a class="button" href="{link}">Send to meu-ipca</a></li>
  <li>Open a receipt from its QR code and click the button.</li>
</ol>
""")


def _result_page(invoice, added: bool) -> str:
    rows = "".join(
        f"<tr><td>{html.escape(i.description)}</td><td class=n>{i.quantity} {html.escape(i.unit)}</td>"
        f"<td class=n>R$ {i.unit_price}</td><td class=n>R$ {i.total}</td></tr>"
        for i in invoice.items
    )
    status = (
        f'<p class="ok">Saved: {len(invoice.items)} items.</p>'
        if added
        else '<p class="ok">Already imported before, nothing changed.</p>'
    )
    store = invoice.store
    return PAGE.format(body=f"""
<h1>{html.escape(store.name)}</h1>
<p>{html.escape(store.city or "")}/{html.escape(store.state or "")} &middot;
   {invoice.issued_at:%d/%m/%Y %H:%M} &middot; total paid R$ {invoice.total}</p>
{status}
<p><a href="/">Open the dashboard</a></p>
<table><tr><th>Product</th><th>Qty</th><th>Unit</th><th>Total</th></tr>{rows}</table>
""")


def _error_page(message: str) -> str:
    return PAGE.format(body=f'<h1>meu-ipca</h1><p class="err">Could not import: {html.escape(message)}</p>')


def _no_dashboard_page() -> str:
    return PAGE.format(body="""
<h1>meu-ipca</h1>
<p>The dashboard hasn't been built yet. Run:</p>
<pre>cd web &amp;&amp; npm install &amp;&amp; npm run build</pre>
<p><a href="/install">Install the browser button</a></p>
""")


def make_handler(
    db_path: Path,
    raw_dir: Path,
    port: int,
    static_dir: Path = DEFAULT_STATIC_DIR,
    ipca_fetch: ipca.Fetcher = ipca.fetch_sgs,
) -> type[BaseHTTPRequestHandler]:
    static_root = static_dir.resolve()

    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: HTTPStatus, body: str | bytes,
                  content_type: str = "text/html; charset=utf-8") -> None:
            data = body.encode("utf-8") if isinstance(body, str) else body
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            path = urlsplit(self.path).path
            if path == "/install":
                self._send(HTTPStatus.OK, _install_page(port))
            elif path == "/api/data":
                conn = db.connect(db_path)
                try:
                    data = db.export_data(conn)
                    first = min((r["issued_at"][:7] for r in data["receipts"]), default=None)
                    data["official_ipca"] = (
                        ipca.official_ipca(conn, first, fetch=ipca_fetch) if first else None
                    )
                    if data["official_ipca"] and data["official_ipca"]["error"]:
                        self.log_message("%s", data["official_ipca"]["error"])
                    payload = json.dumps(data, ensure_ascii=False)
                finally:
                    conn.close()
                self._send(HTTPStatus.OK, payload, "application/json; charset=utf-8")
            else:
                self._serve_static(path)

        def _serve_static(self, path: str) -> None:
            index = static_root / "index.html"
            if not index.exists():
                self._send(HTTPStatus.OK, _no_dashboard_page())
                return
            target = (static_root / path.lstrip("/")).resolve()
            if not target.is_relative_to(static_root) or not target.is_file():
                target = index  # single-page app: unknown paths get the dashboard
            content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            if content_type.startswith("text/") or content_type.endswith("javascript"):
                content_type += "; charset=utf-8"
            self._send(HTTPStatus.OK, target.read_bytes(), content_type)

        def do_POST(self) -> None:
            if self.path != "/ingest":
                self._send(HTTPStatus.NOT_FOUND, _error_page("page not found"))
                return
            # Reject pages sent from other websites. SEFAZ pages may hide their origin
            # (browsers then send "null"); the parser still rejects anything that isn't a receipt.
            origin = self.headers.get("Origin")
            if origin not in ALLOWED_ORIGINS | {"null"}:
                self.log_message("rejected origin: %s", origin)
                if origin and origin.startswith(("http://localhost", "http://127.0.0.1")):
                    message = "open a receipt page from its QR code and click the button there"
                else:
                    message = f"pages from {origin or 'unknown site'} are not supported"
                self._send(HTTPStatus.FORBIDDEN, _error_page(message))
                return
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 < length <= MAX_BODY:
                self._send(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, _error_page("page too large or empty"))
                return
            form = parse_qs(self.rfile.read(length).decode("utf-8", errors="replace"))
            page = (form.get("html") or [""])[0].encode("utf-8")
            try:
                invoice = load_invoice(page)
            except InvoiceParseError as exc:
                # Keep pages we can't read so the parser can be fixed against them.
                failed_dir = raw_dir / "failed"
                failed_dir.mkdir(parents=True, exist_ok=True)
                failed = failed_dir / f"{datetime.now():%Y%m%d-%H%M%S}.html"
                failed.write_bytes(page)
                self.log_message("parse failed (%s), page kept at %s", exc, failed)
                self._send(HTTPStatus.UNPROCESSABLE_ENTITY, _error_page(str(exc)))
                return

            # Keep the original page so receipts can be re-parsed if the parser improves.
            raw_dir.mkdir(parents=True, exist_ok=True)
            (raw_dir / f"{invoice.access_key}.html").write_bytes(page)
            conn = db.connect(db_path)
            try:
                added = db.save_invoice(conn, invoice)
            finally:
                conn.close()
            self.log_message("%s: %s, %d items", "added" if added else "duplicate",
                             invoice.store.name, len(invoice.items))
            self._send(HTTPStatus.OK, _result_page(invoice, added))

    return Handler


def serve(db_path: Path, raw_dir: Path, port: int) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(db_path, raw_dir, port))
    print(f"meu-ipca listening on http://localhost:{port}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
