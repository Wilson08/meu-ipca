"""Server: dashboard, the "Send to meu-ipca" bookmarklet and the phone app's API.

By default it listens on 127.0.0.1 with no login, as in the MVP. With MEU_IPCA_TOKEN set
(required to listen on any other address) everything except /healthz needs the token:
- the phone app sends `Authorization: Bearer <token>`;
- the dashboard asks for it once at /login and keeps a session cookie;
- the bookmarklet, generated on /install after login, carries it in its form.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import ipaddress
import json
import mimetypes
import re
import time
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

from . import db, ipca
from .loader import load_invoice
from .parser import InvoiceParseError
from .sefaz_sp import parse_sp_html

MAX_BODY = 5 * 1024 * 1024
ALLOWED_ORIGINS = {"https://www.nfce.fazenda.sp.gov.br"}
# Served without login: the browser fetches these for "Add to home screen" without cookies.
PUBLIC_FILES = {"/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/icon-512.png",
                "/icon-maskable-512.png", "/apple-touch-icon.png"}
mimetypes.add_type("application/manifest+json", ".webmanifest")

# The built dashboard (web/dist), relative to the repo root.
DEFAULT_STATIC_DIR = Path(__file__).resolve().parents[2] / "web" / "dist"


COOKIE = "meu_ipca_session"


def bookmarklet(base_url: str, token: str | None = None) -> str:
    token_field = (
        "const k=document.createElement('input');k.type='hidden';k.name='token';"
        f"k.value={json.dumps(token)};f.appendChild(k);"
        if token else ""
    )
    return (
        "javascript:(()=>{const f=document.createElement('form');"
        f"f.method='POST';f.action={json.dumps(base_url + '/ingest')};f.target='_blank';"
        "f.style.display='none';const t=document.createElement('textarea');"
        "t.name='html';t.value=document.documentElement.outerHTML;"
        f"f.appendChild(t);{token_field}document.body.appendChild(f);f.submit();f.remove();}})()"
    )


def session_value(token: str) -> str:
    """Cookie value: derived from the token, so changing the token logs everyone out."""
    return hmac.new(token.encode(), b"meu-ipca dashboard session v1", hashlib.sha256).hexdigest()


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


def _install_page(base_url: str, token: str | None) -> str:
    link = html.escape(bookmarklet(base_url, token), quote=True)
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


def _login_page(error: str = "", next_path: str = "/") -> str:
    msg = f'<p class="err">{html.escape(error)}</p>' if error else ""
    return PAGE.format(body=f"""
<h1>meu-ipca</h1>
{msg}
<form method="post" action="/login">
  <input type="hidden" name="next" value="{html.escape(next_path, quote=True)}">
  <p><label>Access token<br>
     <input type="password" name="token" autocomplete="current-password" autofocus
            style="width:100%;font-size:1rem;padding:.4rem"></label></p>
  <p><button class="button" type="submit">Log in</button></p>
</form>
""")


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
    token: str | None = None,
) -> type[BaseHTTPRequestHandler]:
    static_root = static_dir.resolve()
    session = session_value(token) if token else None

    class Handler(BaseHTTPRequestHandler):
        def log_request(self, code="-", size="-") -> None:
            if not self.path.startswith("/healthz"):  # Docker health checks every 30 s
                super().log_request(code, size)

        def _send(self, status: HTTPStatus, body: str | bytes,
                  content_type: str = "text/html; charset=utf-8",
                  headers: dict[str, str] | None = None) -> None:
            data = body.encode("utf-8") if isinstance(body, str) else body
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            for k, v in (headers or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(data)

        def _json(self, status: HTTPStatus, obj: dict) -> None:
            self._send(status, json.dumps(obj, ensure_ascii=False), "application/json; charset=utf-8")

        def _https(self) -> bool:
            # Behind Coolify's proxy (Traefik), which terminates HTTPS.
            return self.headers.get("X-Forwarded-Proto", "").split(",")[0].strip() == "https"

        def _base_url(self) -> str:
            host = self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or f"localhost:{port}"
            return f"{'https' if self._https() else 'http'}://{host.split(',')[0].strip()}"

        def _has_bearer(self) -> bool:
            auth = self.headers.get("Authorization", "")
            return bool(token) and auth.startswith("Bearer ") and hmac.compare_digest(
                auth[7:].strip().encode(), token.encode())

        def _has_session(self) -> bool:
            if not session:
                return False
            for part in self.headers.get("Cookie", "").split(";"):
                name, _, value = part.strip().partition("=")
                if name == COOKIE and hmac.compare_digest(value.encode(), session.encode()):
                    return True
            return False

        def _authorized(self) -> bool:
            return token is None or self._has_bearer() or self._has_session()

        def _deny(self, path: str) -> None:
            if path.startswith("/api/"):
                self._json(HTTPStatus.UNAUTHORIZED, {"error": "missing or wrong token"})
            else:
                self._send(HTTPStatus.SEE_OTHER, "", headers={"Location": "/login?next=" + quote(path)})

        def do_GET(self) -> None:
            parts = urlsplit(self.path)
            path = parts.path
            if path == "/healthz":
                self._send(HTTPStatus.OK, "ok", "text/plain; charset=utf-8")
                return
            if path == "/login":
                nxt = (parse_qs(parts.query).get("next") or ["/"])[0]
                self._send(HTTPStatus.OK, _login_page(next_path=nxt))
                return
            if path in PUBLIC_FILES and (static_root / path.lstrip("/")).is_file():
                self._serve_static(path)
                return
            if not self._authorized():
                self._deny(path)
                return
            if path == "/install":
                self._send(HTTPStatus.OK, _install_page(self._base_url(), token))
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

        def _body(self) -> bytes | None:
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 < length <= MAX_BODY:
                return None
            return self.rfile.read(length)

        def do_POST(self) -> None:
            path = urlsplit(self.path).path
            if path == "/login":
                self._login()
            elif path == "/logout":
                self._send(HTTPStatus.SEE_OTHER, "", headers={
                    "Location": "/login", "Set-Cookie": f"{COOKIE}=; Max-Age=0; Path=/"})
            elif path == "/api/receipts":
                self._api_receipt()
            elif path == "/ingest":
                self._ingest()
            else:
                self._send(HTTPStatus.NOT_FOUND, _error_page("page not found"))

        def _login(self) -> None:
            form = parse_qs((self._body() or b"").decode("utf-8", errors="replace"))
            given = (form.get("token") or [""])[0].strip()
            nxt = (form.get("next") or ["/"])[0]
            if not nxt.startswith("/") or nxt.startswith("//"):
                nxt = "/"
            if token is None:
                self._send(HTTPStatus.SEE_OTHER, "", headers={"Location": nxt})
                return
            if not hmac.compare_digest(given.encode(), token.encode()):
                time.sleep(1)  # slow down guessing
                self.log_message("failed login")
                self._send(HTTPStatus.UNAUTHORIZED, _login_page("Wrong token.", nxt))
                return
            cookie = f"{COOKIE}={session}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax"
            if self._https():
                cookie += "; Secure"
            self._send(HTTPStatus.SEE_OTHER, "", headers={"Location": nxt, "Set-Cookie": cookie})

        def _api_receipt(self) -> None:
            """POST /api/receipts from the phone app: {key, url, captured_at, html}."""
            if not self._authorized():
                self._deny("/api/receipts")
                return
            body = self._body()
            if body is None:
                self._json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"error": "body too large or empty"})
                return
            try:
                req = json.loads(body)
                key, page = str(req["key"]), str(req["html"])
            except (ValueError, KeyError, TypeError):
                self._json(HTTPStatus.BAD_REQUEST, {"error": "expected JSON with key and html"})
                return
            if not re.fullmatch(r"\d{44}", key):
                self._json(HTTPStatus.BAD_REQUEST, {"error": "key must be 44 digits"})
                return
            data = page.encode("utf-8")
            try:
                invoice = parse_sp_html(data)
                if invoice.access_key != key:
                    raise InvoiceParseError("page is for a different receipt than the key sent")
            except InvoiceParseError as exc:
                self._keep_failed(data, key)
                self.log_message("api: %s rejected: %s", key[-8:], exc)
                self._json(HTTPStatus.UNPROCESSABLE_ENTITY, {"status": "rejected", "error": str(exc)})
                return
            added = self._save(invoice, data)
            self._json(HTTPStatus.OK, {
                "status": "added" if added else "duplicate",
                "summary": {
                    "store": invoice.store.name,
                    "city": invoice.store.city,
                    "issued_at": invoice.issued_at.isoformat(),
                    "items": len(invoice.items),
                    "total": str(invoice.total),
                    "discount": str(invoice.discount),
                },
            })

        def _keep_failed(self, page: bytes, label: str = "") -> Path:
            """Keep pages we can't read so the parser can be fixed against them."""
            failed_dir = raw_dir / "failed"
            failed_dir.mkdir(parents=True, exist_ok=True)
            failed = failed_dir / f"{datetime.now():%Y%m%d-%H%M%S}{'-' + label if label else ''}.html"
            failed.write_bytes(page)
            return failed

        def _save(self, invoice, page: bytes) -> bool:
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
            return added

        def _ingest(self) -> None:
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
            body = self._body()
            if body is None:
                self._send(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, _error_page("page too large or empty"))
                return
            form = parse_qs(body.decode("utf-8", errors="replace"))
            # A cross-site form post carries no cookie: the bookmarklet sends the token itself.
            given = (form.get("token") or [""])[0]
            if token is not None and not (
                self._has_session() or hmac.compare_digest(given.encode(), token.encode())
            ):
                self._send(HTTPStatus.UNAUTHORIZED, _error_page(
                    "this button is out of date: log in to the dashboard, open /install "
                    "and drag the button to the bookmarks bar again"))
                return
            page = (form.get("html") or [""])[0].encode("utf-8")
            try:
                invoice = load_invoice(page)
            except InvoiceParseError as exc:
                failed = self._keep_failed(page)
                self.log_message("parse failed (%s), page kept at %s", exc, failed)
                self._send(HTTPStatus.UNPROCESSABLE_ENTITY, _error_page(str(exc)))
                return
            added = self._save(invoice, page)
            self._send(HTTPStatus.OK, _result_page(invoice, added))

    return Handler


def _is_loopback(host: str) -> bool:
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host == "localhost"


def serve(db_path: Path, raw_dir: Path, port: int, host: str = "127.0.0.1",
          token: str | None = None) -> None:
    token = (token or "").strip() or None
    if token is None and not _is_loopback(host):
        raise SystemExit(
            f"refusing to listen on {host} without a login: set MEU_IPCA_TOKEN "
            "(e.g. python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
        )
    if token is not None and len(token) < 20:
        raise SystemExit("MEU_IPCA_TOKEN is too short: use at least 20 random characters")
    db_path.parent.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((host, port), make_handler(db_path, raw_dir, port, token=token))
    shown = "localhost" if _is_loopback(host) else host
    print(f"meu-ipca listening on http://{shown}:{port}"
          f"{'  (login required)' if token else ''}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
