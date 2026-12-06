from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest

from meu_ipca.cli import main
from meu_ipca.loader import load_invoice
from meu_ipca.parser import InvoiceParseError
from meu_ipca.sefaz_sp import parse_sp_html

SAMPLES = Path(__file__).parent.parent / "data" / "samples"
SAMPLE = SAMPLES / "nfce-sp-sample.html"


def test_parse_header_and_store():
    inv = parse_sp_html(SAMPLE.read_bytes())
    assert inv.access_key == "35261100000000000100650010000001231000001234"
    assert inv.model == "65"
    assert (inv.number, inv.series) == ("123", "1")
    assert inv.issued_at == datetime(2026, 11, 14, 10, 32, tzinfo=timezone(timedelta(hours=-3)))
    assert inv.total == Decimal("2210.00")
    s = inv.store
    assert (s.cnpj, s.name) == ("00000000000100", "MERCADO EXEMPLO LTDA")
    assert (s.street, s.number, s.district, s.city, s.state) == (
        "Rua das Flores", "100", "Centro", "Campinas", "SP",
    )


def test_parse_items_with_brazilian_numbers():
    milk, banana, tv = parse_sp_html(SAMPLE.read_bytes()).items
    assert (milk.description, milk.code, milk.unit) == ("LEITE INTEGRAL 1L", "283740001", "Un")
    assert (milk.quantity, milk.unit_price, milk.total) == (Decimal("2"), Decimal("5.49"), Decimal("10.98"))
    assert (banana.quantity, banana.unit, banana.unit_price) == (Decimal("1.065"), "Kg", Decimal("6.985915"))
    assert (tv.unit_price, tv.total) == (Decimal("2199.9"), Decimal("2199.90"))
    assert milk.ean is None


def test_loader_detects_format():
    assert load_invoice(SAMPLE).store.city == "Campinas"
    assert load_invoice(SAMPLES / "nfce-sample.xml").store.city == "SAO PAULO"
    with pytest.raises(InvoiceParseError):
        load_invoice(b"<html><body>hello</body></html>")


def test_page_without_charset_meta():
    # The browser button sends the live page, which has no <meta charset>.
    html = SAMPLE.read_bytes().replace(
        b'<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">', b""
    )
    inv = parse_sp_html(html)
    assert inv.issued_at.day == 14
    assert inv.number == "123"


def test_cancelled_invoice_is_rejected():
    html = SAMPLE.read_text().replace("<body>", '<body><input id="hdfNotaCancelada">')
    with pytest.raises(InvoiceParseError, match="cancelled"):
        parse_sp_html(html)


def test_import_folder_skips_browser_asset_folders(tmp_path):
    folder = tmp_path / "nfe"
    (folder / "page_files").mkdir(parents=True)
    (folder / "page.html").write_bytes(SAMPLE.read_bytes())
    (folder / "page_files" / "saved_resource.html").write_text("<html></html>")
    assert main(["--db", str(tmp_path / "t.db"), "import", str(folder)]) == 0


# R-PARSE-2: totals must reconcile. Fixtures are anonymized real pages (meu-ipca-app/tools/make_fixture.py).
def test_receipt_level_discount_is_accepted():
    inv = parse_sp_html((SAMPLES / "receipt-discount.html").read_bytes())
    assert len(inv.items) == 4
    assert sum(i.total for i in inv.items) == Decimal("99.21")
    assert (inv.discount, inv.total) == (Decimal("0.65"), Decimal("98.56"))


def test_page_without_discount_lines_is_accepted():
    # Without a discount SP omits "Valor total" and "Descontos".
    inv = parse_sp_html((SAMPLES / "receipt-20-items.html").read_bytes())
    assert (len(inv.items), inv.total, inv.discount) == (20, Decimal("464.96"), Decimal("0"))


def test_page_with_a_missing_item_row_is_rejected():
    import re
    page = (SAMPLES / "receipt-discount.html").read_text()
    page = re.sub(r'<tr id="Item \+ 2">.*?</tr>', "", page, count=1, flags=re.S)
    with pytest.raises(InvoiceParseError, match="3 of 4 items"):
        parse_sp_html(page)


def test_page_whose_items_dont_add_up_is_rejected():
    page = (SAMPLES / "receipt-20-items.html").read_text().replace(">464,96<", ">474,96<")
    with pytest.raises(InvoiceParseError, match="add up"):
        parse_sp_html(page)


def test_reparse_rebuilds_database_from_raw_pages(tmp_path, capsys):
    raw = tmp_path / "raw"
    raw.mkdir()
    (raw / "a.html").write_bytes((SAMPLES / "receipt-discount.html").read_bytes())
    (raw / "b.html").write_bytes((SAMPLES / "receipt-20-items.html").read_bytes())
    dbfile = tmp_path / "x.db"
    assert main(["--db", str(dbfile), "reparse", "--raw-dir", str(raw)]) == 0
    assert "2 receipts re-parsed" in capsys.readouterr().out
    (raw / "c.html").write_text("<html>broken</html>")
    assert main(["--db", str(dbfile), "reparse", "--raw-dir", str(raw)]) == 1  # db kept
    from meu_ipca import db
    assert db.connect(dbfile).execute("SELECT COUNT(*) FROM invoices").fetchone()[0] == 2
