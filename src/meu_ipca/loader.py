"""Pick the right parser for a file: NF-e/NFC-e XML or a SEFAZ-SP query page."""

from __future__ import annotations

from pathlib import Path

from .models import Invoice
from .parser import InvoiceParseError, parse_invoice
from .sefaz_sp import is_sp_page, parse_sp_html

SUPPORTED_SUFFIXES = {".xml", ".html", ".htm"}


def load_invoice(source: bytes | Path) -> Invoice:
    data = source.read_bytes() if isinstance(source, Path) else source
    if b"infNFe" in data[:4096] or data.lstrip().startswith(b"<?xml"):
        return parse_invoice(data)
    if is_sp_page(data):
        return parse_sp_html(data)
    raise InvoiceParseError("unrecognized format: expected NF-e XML or a SEFAZ-SP NFC-e page")
