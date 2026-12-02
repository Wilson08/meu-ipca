"""Official IPCA (IBGE), monthly % change, from the Banco Central SGS API (series 433).

Values are cached in the local database and refreshed at most every REFRESH. Only a
date range is sent to the API; nothing about your purchases leaves your machine.
"""

from __future__ import annotations

import json
import sqlite3
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Callable

SOURCE = "IBGE, via Banco Central (SGS 433)"
SGS_URL = (
    "https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados"
    "?formato=json&dataInicial={start}&dataFinal={end}"
)
REFRESH = timedelta(hours=12)

SCHEMA = """
CREATE TABLE IF NOT EXISTS official_ipca (
    month TEXT PRIMARY KEY,  -- YYYY-MM
    pct TEXT NOT NULL        -- monthly change in %, e.g. "0.33"
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

Fetcher = Callable[[str, str], list[dict]]


def fetch_sgs(start: str, end: str) -> list[dict]:
    """start/end as DD/MM/YYYY. Returns [{"data": "01/10/2026", "valor": "0.14"}, ...]."""
    url = SGS_URL.format(start=start, end=end)
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "meu-ipca"})
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as exc:
        # The API answers 404 when nothing is published in the range yet (e.g. all your
        # receipts are from the current month). That's "no data", not a failure.
        if exc.code == 404:
            return []
        raise


def official_ipca(
    conn: sqlite3.Connection,
    since_month: str,
    *,
    fetch: Fetcher = fetch_sgs,
    now: datetime | None = None,
) -> dict:
    """Monthly IPCA from `since_month` (YYYY-MM) on, refreshing the cache when it's stale."""
    conn.executescript(SCHEMA)
    now = now or datetime.now(timezone.utc)
    error = None

    row = conn.execute("SELECT value FROM meta WHERE key = 'ipca_fetched_at'").fetchone()
    fetched_at = datetime.fromisoformat(row[0]) if row else None
    covered = conn.execute("SELECT MIN(month) FROM official_ipca").fetchone()[0]
    stale = fetched_at is None or now - fetched_at > REFRESH or covered is None or covered > since_month

    if stale:
        y, m = since_month.split("-")
        try:
            rows = fetch(f"01/{m}/{y}", now.strftime("%d/%m/%Y"))
            with conn:
                conn.executemany(
                    "INSERT OR REPLACE INTO official_ipca VALUES (?, ?)",
                    [(_month(r["data"]), str(Decimal(r["valor"]))) for r in rows],
                )
                conn.execute(
                    "INSERT OR REPLACE INTO meta VALUES ('ipca_fetched_at', ?)", (now.isoformat(),)
                )
            fetched_at = now
        except Exception as exc:  # offline, API down, bad payload: keep serving the cache
            error = f"could not update official IPCA: {exc}"

    months = [
        {"month": month, "pct": float(pct)}
        for month, pct in conn.execute(
            "SELECT month, pct FROM official_ipca WHERE month >= ? ORDER BY month", (since_month,)
        )
    ]
    return {
        "source": SOURCE,
        "months": months,
        "updated_at": fetched_at.isoformat() if fetched_at else None,
        "error": error,
    }


def _month(ddmmyyyy: str) -> str:
    d, m, y = ddmmyyyy.split("/")
    return f"{y}-{m}"
