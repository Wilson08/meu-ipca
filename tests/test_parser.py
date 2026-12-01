from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest

from meu_ipca import db
from meu_ipca.cli import main
from meu_ipca.parser import InvoiceParseError, parse_invoice

SAMPLE = Path(__file__).parent.parent / "data" / "samples" / "nfce-sample.xml"


def test_parse_header_and_store():
    inv = parse_invoice(SAMPLE)
    assert inv.access_key == "35261100000000000100650010000001231000001234"
    assert inv.issued_at == datetime(2026, 11, 14, 10, 32, tzinfo=timezone(timedelta(hours=-3)))
    assert inv.total == Decimal("41.18")
    assert inv.store.cnpj == "00000000000100"
    assert inv.store.trade_name == "Mercado Exemplo"
    assert (inv.store.city, inv.store.state) == ("SAO PAULO", "SP")


def test_parse_items():
    inv = parse_invoice(SAMPLE)
    milk, banana = inv.items
    assert milk.description == "LEITE INTEGRAL 1L"
    assert milk.ean == "7891000100103"
    assert milk.unit_price == Decimal("5.4900")
    assert banana.ean is None  # "SEM GTIN" placeholder dropped
    assert banana.discount == Decimal("0.50")
    assert banana.net_unit_price == Decimal("6.592")


def test_parse_without_namespace_wrapper():
    xml = SAMPLE.read_text().replace(' xmlns="http://www.portalfiscal.inf.br/nfe"', "")
    assert len(parse_invoice(xml).items) == 2


def test_rejects_non_nfe():
    with pytest.raises(InvoiceParseError):
        parse_invoice("<html></html>")
    with pytest.raises(InvoiceParseError):
        parse_invoice("not xml")


def test_import_is_idempotent(tmp_path, capsys):
    database = tmp_path / "test.db"
    assert main(["--db", str(database), "import", str(SAMPLE)]) == 0
    assert main(["--db", str(database), "import", str(SAMPLE)]) == 0
    assert "1 already imported" in capsys.readouterr().out
    conn = db.connect(database)
    assert conn.execute("SELECT COUNT(*) FROM items").fetchone()[0] == 2
