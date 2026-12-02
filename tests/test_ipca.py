import io
import urllib.error
from datetime import datetime, timedelta, timezone

import pytest

from meu_ipca import db, ipca
from meu_ipca.ipca import official_ipca

NOW = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)
SGS = [
    {"data": "01/09/2026", "valor": "0.82"},
    {"data": "01/10/2026", "valor": "0.14"},
    {"data": "01/11/2026", "valor": "-0.10"},
]


class FakeApi:
    def __init__(self, rows=SGS, fail=False):
        self.rows, self.fail, self.calls = rows, fail, []

    def __call__(self, start, end):
        self.calls.append((start, end))
        if self.fail:
            raise OSError("network unreachable")
        return self.rows


def test_fetches_and_returns_months(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    api = FakeApi()
    result = official_ipca(conn, "2026-10", fetch=api, now=NOW)
    assert api.calls == [("01/10/2026", "01/12/2026")]
    assert result["months"] == [{"month": "2026-10", "pct": 0.14}, {"month": "2026-11", "pct": -0.1}]
    assert result["error"] is None


def test_uses_cache_until_stale(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    api = FakeApi()
    official_ipca(conn, "2026-09", fetch=api, now=NOW)
    official_ipca(conn, "2026-10", fetch=api, now=NOW + timedelta(hours=1))
    assert len(api.calls) == 1
    official_ipca(conn, "2026-10", fetch=api, now=NOW + timedelta(hours=13))
    assert len(api.calls) == 2


def test_refetches_when_receipts_start_earlier_than_cache(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    api = FakeApi()
    official_ipca(conn, "2026-10", fetch=api, now=NOW)
    official_ipca(conn, "2026-06", fetch=api, now=NOW + timedelta(minutes=5))
    assert api.calls[-1][0] == "01/06/2026"


def test_offline_serves_cache_with_error(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    official_ipca(conn, "2026-09", fetch=FakeApi(), now=NOW)
    result = official_ipca(conn, "2026-09", fetch=FakeApi(fail=True), now=NOW + timedelta(days=1))
    assert len(result["months"]) == 3
    assert "network unreachable" in result["error"]


def test_unpublished_range_is_empty_not_an_error(monkeypatch):
    # The real API answers 404 when nothing is published in the range yet.
    def not_found(*args, **kwargs):
        raise urllib.error.HTTPError("url", 404, "Not Found", {}, io.BytesIO(b""))

    monkeypatch.setattr(ipca.urllib.request, "urlopen", not_found)
    assert ipca.fetch_sgs("01/11/2026", "02/12/2026") == []


def test_other_http_errors_still_fail(monkeypatch):
    def server_error(*args, **kwargs):
        raise urllib.error.HTTPError("url", 500, "Server Error", {}, io.BytesIO(b""))

    monkeypatch.setattr(ipca.urllib.request, "urlopen", server_error)
    with pytest.raises(urllib.error.HTTPError):
        ipca.fetch_sgs("01/11/2026", "02/12/2026")
