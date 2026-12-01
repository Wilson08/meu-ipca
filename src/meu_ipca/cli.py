from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import db
from .loader import SUPPORTED_SUFFIXES, load_invoice
from .parser import InvoiceParseError

DEFAULT_DB = Path("data/meu-ipca.db")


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


def cmd_serve(args: argparse.Namespace) -> int:
    from .server import serve

    serve(args.db, args.raw_dir, args.port)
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

    p_serve = sub.add_parser("serve", help="run the local server for the browser button")
    p_serve.add_argument("--port", type=int, default=8765)
    p_serve.add_argument("--raw-dir", type=Path, default=Path("data/raw"),
                         help="where received pages are kept")
    p_serve.set_defaults(func=cmd_serve)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
