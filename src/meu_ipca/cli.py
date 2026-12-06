from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from . import db
from .loader import SUPPORTED_SUFFIXES, load_invoice
from .parser import InvoiceParseError

# MEU_IPCA_DATA moves the database and raw pages (e.g. a Docker volume).
DATA_DIR = Path(os.environ.get("MEU_IPCA_DATA", "data"))
DEFAULT_DB = DATA_DIR / "meu-ipca.db"
DEFAULT_RAW = DATA_DIR / "raw"


def _invoice_files(paths: list[Path]) -> list[Path]:
    files: list[Path] = []
    for p in paths:
        if p.is_dir():
            files.extend(
                sorted(
                    f
                    for f in p.rglob("*")
                    if f.suffix.lower() in SUPPORTED_SUFFIXES
                    # skip the "<page>_files/" asset folder a browser creates on "Save as"
                    and not any(part.endswith("_files") for part in f.relative_to(p).parts[:-1])
                )
            )
        else:
            files.append(p)
    return files


def cmd_import(args: argparse.Namespace) -> int:
    args.db.parent.mkdir(parents=True, exist_ok=True)
    conn = db.connect(args.db)
    added = skipped = failed = 0
    for path in _invoice_files(args.paths):
        try:
            invoice = load_invoice(path)
        except (InvoiceParseError, OSError) as exc:
            print(f"error  {path}: {exc}", file=sys.stderr)
            failed += 1
            continue
        if db.save_invoice(conn, invoice):
            added += 1
            print(f"added  {path.name}: {invoice.store.name}, {len(invoice.items)} items")
        else:
            skipped += 1
    print(f"{added} added, {skipped} already imported, {failed} failed")
    return 1 if failed else 0


def cmd_list(args: argparse.Namespace) -> int:
    conn = db.connect(args.db)
    rows = conn.execute(
        """
        SELECT i.issued_at, s.name, s.city, s.state, it.description,
               it.quantity, it.unit, it.unit_price
        FROM items it
        JOIN invoices i ON i.access_key = it.access_key
        JOIN stores s ON s.cnpj = i.store_cnpj
        ORDER BY i.issued_at, it.number
        """
    ).fetchall()
    for r in rows:
        where = f"{r['name']} ({r['city']}/{r['state']})"
        print(
            f"{r['issued_at'][:10]}  {r['description']}  "
            f"{r['quantity']} {r['unit']} x R$ {r['unit_price']}  @ {where}"
        )
    return 0


def cmd_reparse(args: argparse.Namespace) -> int:
    """Rebuild the database from the kept raw pages (R-PARSE-3), e.g. after a parser fix."""
    pages = sorted(args.raw_dir.glob("*.html")) + sorted(args.raw_dir.glob("*.xml"))
    new_db = args.db.with_suffix(".reparse.db")
    new_db.unlink(missing_ok=True)
    conn = db.connect(new_db)
    ok = failed = 0
    for page in pages:
        try:
            db.save_invoice(conn, load_invoice(page))
            ok += 1
        except (InvoiceParseError, OSError) as exc:
            print(f"error  {page.name}: {exc}", file=sys.stderr)
            failed += 1
    # Keep cached data that doesn't come from receipts (official IPCA).
    if args.db.exists():
        conn.execute("ATTACH DATABASE ? AS old", (str(args.db),))
        for (name,) in conn.execute(
            "SELECT name FROM old.sqlite_master WHERE type='table' AND name NOT IN "
            "('stores','invoices','items') AND name NOT LIKE 'sqlite_%'"
        ).fetchall():
            conn.execute(f'CREATE TABLE IF NOT EXISTS "{name}" AS SELECT * FROM old."{name}"')
        conn.commit()
        conn.execute("DETACH DATABASE old")
    conn.close()
    if failed and not args.force:
        print(f"{ok} ok, {failed} failed: database NOT replaced (use --force to replace anyway)")
        new_db.unlink()
        return 1
    if args.db.exists():
        args.db.replace(args.db.with_suffix(".before-reparse.db"))
    new_db.replace(args.db)
    print(f"{ok} receipts re-parsed, {failed} failed; previous database kept as "
          f"{args.db.with_suffix('.before-reparse.db').name}")
    return 0


def cmd_serve(args: argparse.Namespace) -> int:
    from .server import serve

    serve(args.db, args.raw_dir, args.port, host=args.host, token=os.environ.get("MEU_IPCA_TOKEN"))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="meu-ipca", description=__doc__)
    parser.add_argument("--db", type=Path, default=DEFAULT_DB, help="SQLite database path")
    sub = parser.add_subparsers(dest="command", required=True)

    p_import = sub.add_parser("import", help="import NF-e XML / SEFAZ-SP HTML files or folders")
    p_import.add_argument("paths", nargs="+", type=Path)
    p_import.set_defaults(func=cmd_import)

    p_list = sub.add_parser("list", help="list imported items")
    p_list.set_defaults(func=cmd_list)

    p_serve = sub.add_parser("serve", help="run the server (dashboard, browser button, app API)")
    p_serve.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8765)))
    p_serve.add_argument("--host", default=os.environ.get("MEU_IPCA_HOST", "127.0.0.1"),
                         help="address to listen on; anything but localhost needs MEU_IPCA_TOKEN")
    p_serve.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW,
                         help="where received pages are kept")
    p_serve.set_defaults(func=cmd_serve)

    p_reparse = sub.add_parser("reparse", help="rebuild the database from the kept raw pages")
    p_reparse.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW)
    p_reparse.add_argument("--force", action="store_true", help="replace even if some pages fail")
    p_reparse.set_defaults(func=cmd_reparse)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
