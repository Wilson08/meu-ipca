"""SQLite storage. Importing the same invoice twice is a no-op (keyed by access key)."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from .models import Invoice

SCHEMA = """
CREATE TABLE IF NOT EXISTS stores (
    cnpj TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    trade_name TEXT,
    street TEXT, number TEXT, district TEXT,
    city TEXT, state TEXT, zip_code TEXT
);
CREATE TABLE IF NOT EXISTS invoices (
    access_key TEXT PRIMARY KEY,
    model TEXT, series TEXT, number TEXT,
    issued_at TEXT NOT NULL,
    store_cnpj TEXT NOT NULL REFERENCES stores(cnpj),
    total TEXT NOT NULL,
    discount TEXT NOT NULL DEFAULT '0'
);
CREATE TABLE IF NOT EXISTS items (
    access_key TEXT NOT NULL REFERENCES invoices(access_key),
    number INTEGER NOT NULL,
    code TEXT, description TEXT NOT NULL,
    ean TEXT, ncm TEXT, unit TEXT,
    quantity TEXT NOT NULL,
    unit_price TEXT NOT NULL,
    discount TEXT NOT NULL,
    total TEXT NOT NULL,
    PRIMARY KEY (access_key, number)
);
CREATE INDEX IF NOT EXISTS idx_items_ean ON items(ean);
"""


def connect(path: str | Path) -> sqlite3.Connection:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    _migrate(conn)
    return conn


def _migrate(conn: sqlite3.Connection) -> None:
    """Bring databases made by older versions up to date."""
    cols = {r["name"] for r in conn.execute("PRAGMA table_info(invoices)")}
    if "discount" not in cols:  # v0.1.0
        conn.execute("ALTER TABLE invoices ADD COLUMN discount TEXT NOT NULL DEFAULT '0'")
        conn.commit()


def export_data(conn: sqlite3.Connection) -> dict:
    """Everything the dashboard needs, as JSON-friendly dicts (money as floats)."""
    stores = [dict(r) for r in conn.execute("SELECT * FROM stores ORDER BY name")]
    receipts = [
        {**dict(r), "total": float(r["total"])}
        for r in conn.execute(
            """
            SELECT i.access_key, i.number, i.issued_at, i.store_cnpj, i.total,
                   COUNT(it.number) AS item_count
            FROM invoices i LEFT JOIN items it ON it.access_key = i.access_key
            GROUP BY i.access_key ORDER BY i.issued_at
            """
        )
    ]
    items = [
        {
            **dict(r),
            **{k: float(r[k]) for k in ("quantity", "unit_price", "discount", "total")},
        }
        for r in conn.execute(
            """
            SELECT access_key, number, code, description, ean, unit,
                   quantity, unit_price, discount, total
            FROM items ORDER BY access_key, number
            """
        )
    ]
    return {"stores": stores, "receipts": receipts, "items": items}


def save_invoice(conn: sqlite3.Connection, invoice: Invoice) -> bool:
    """Store an invoice. Returns False if it was already imported."""
    exists = conn.execute(
        "SELECT 1 FROM invoices WHERE access_key = ?", (invoice.access_key,)
    ).fetchone()
    if exists:
        return False

    s = invoice.store
    with conn:
        conn.execute(
            "INSERT OR REPLACE INTO stores VALUES (?,?,?,?,?,?,?,?,?)",
            (s.cnpj, s.name, s.trade_name, s.street, s.number, s.district, s.city, s.state, s.zip_code),
        )
        conn.execute(
            "INSERT INTO invoices (access_key, model, series, number, issued_at, store_cnpj,"
            " total, discount) VALUES (?,?,?,?,?,?,?,?)",
            (
                invoice.access_key, invoice.model, invoice.series, invoice.number,
                invoice.issued_at.isoformat(), s.cnpj, str(invoice.total), str(invoice.discount),
            ),
        )
        conn.executemany(
            "INSERT INTO items VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            [
                (
                    invoice.access_key, i.number, i.code, i.description, i.ean, i.ncm, i.unit,
                    str(i.quantity), str(i.unit_price), str(i.discount), str(i.total),
                )
                for i in invoice.items
            ],
        )
    return True
