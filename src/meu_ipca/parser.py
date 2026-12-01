"""Parse NF-e / NFC-e XML files into models."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from pathlib import Path

from lxml import etree

from .models import Invoice, Item, Store


class InvoiceParseError(ValueError):
    pass


def _strip_namespaces(root: etree._Element) -> None:
    for el in root.iter():
        if isinstance(el.tag, str) and "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]


def _text(node: etree._Element | None, path: str) -> str | None:
    if node is None:
        return None
    found = node.find(path)
    if found is None or found.text is None:
        return None
    return found.text.strip() or None


def _decimal(node: etree._Element | None, path: str, default: str | None = None) -> Decimal:
    value = _text(node, path)
    if value is None:
        if default is None:
            raise InvoiceParseError(f"missing numeric field: {path}")
        return Decimal(default)
    return Decimal(value)


def parse_invoice(source: bytes | str | Path) -> Invoice:
    """Parse a single NF-e/NFC-e XML (with or without the nfeProc wrapper)."""
    if isinstance(source, Path):
        source = source.read_bytes()
    if isinstance(source, str):
        source = source.encode("utf-8")

    parser = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False)
    try:
        root = etree.fromstring(source, parser)
    except etree.XMLSyntaxError as exc:
        raise InvoiceParseError(f"invalid XML: {exc}") from exc

    _strip_namespaces(root)
    inf = root if root.tag == "infNFe" else root.find(".//infNFe")
    if inf is None:
        raise InvoiceParseError("infNFe element not found: not an NF-e XML")

    access_key = (inf.get("Id") or "").removeprefix("NFe")
    if len(access_key) != 44 or not access_key.isdigit():
        raise InvoiceParseError(f"invalid access key: {access_key!r}")

    ide = inf.find("ide")
    emit = inf.find("emit")
    if ide is None or emit is None:
        raise InvoiceParseError("missing ide/emit sections")

    issued_raw = _text(ide, "dhEmi") or _text(ide, "dEmi")
    if issued_raw is None:
        raise InvoiceParseError("missing issue date")
    issued_at = datetime.fromisoformat(issued_raw)

    addr = emit.find("enderEmit")
    store = Store(
        cnpj=_text(emit, "CNPJ") or _text(emit, "CPF") or "",
        name=_text(emit, "xNome") or "",
        trade_name=_text(emit, "xFant"),
        street=_text(addr, "xLgr"),
        number=_text(addr, "nro"),
        district=_text(addr, "xBairro"),
        city=_text(addr, "xMun"),
        state=_text(addr, "UF"),
        zip_code=_text(addr, "CEP"),
    )

    items = []
    for det in inf.findall("det"):
        prod = det.find("prod")
        if prod is None:
            continue
        items.append(
            Item(
                number=int(det.get("nItem", len(items) + 1)),
                code=_text(prod, "cProd") or "",
                description=_text(prod, "xProd") or "",
                ean=_valid_ean(_text(prod, "cEAN")) or _valid_ean(_text(prod, "cEANTrib")),
                ncm=_text(prod, "NCM"),
                unit=_text(prod, "uCom") or "",
                quantity=_decimal(prod, "qCom"),
                unit_price=_decimal(prod, "vUnCom"),
                total=_decimal(prod, "vProd"),
                discount=_decimal(prod, "vDesc", default="0"),
            )
        )

    return Invoice(
        access_key=access_key,
        model=_text(ide, "mod"),
        series=_text(ide, "serie"),
        number=_text(ide, "nNF"),
        issued_at=issued_at,
        store=store,
        total=_decimal(inf, "total/ICMSTot/vNF"),
        items=items,
    )


def _valid_ean(value: str | None) -> str | None:
    """Drop the 'SEM GTIN' placeholder that issuers use when there is no barcode."""
    if value and value.isdigit():
        return value
    return None
