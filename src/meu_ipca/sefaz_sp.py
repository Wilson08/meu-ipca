"""Parse the SEFAZ-SP NFC-e public query page (the page the receipt QR code opens)."""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

import lxml.html
from lxml import etree

from .models import Invoice, Item, Store
from .parser import InvoiceParseError

# SEFAZ-SP shows local time without an offset; Brazil has had no DST since 2019.
BRT = timezone(timedelta(hours=-3))


def _clean(text: str | None) -> str:
    return " ".join((text or "").split())


def _br_decimal(text: str | None) -> Decimal:
    """Convert Brazilian number formatting ('1.234,56') to Decimal."""
    raw = _clean(text).replace("\xa0", "").replace(".", "").replace(",", ".")
    try:
        return Decimal(raw)
    except InvalidOperation as exc:
        raise InvoiceParseError(f"invalid number: {text!r}") from exc


def _after_label(el: etree._Element | None) -> str:
    """Text of a span like '<span><strong>Qtde.:</strong>1</span>', without the label."""
    if el is None:
        return ""
    return _clean("".join(child.tail or "" for child in el))


def is_sp_page(html: bytes | str) -> bool:
    if isinstance(html, bytes):
        html = html.decode("utf-8", errors="replace")
    return 'id="tabResult"' in html and "chave" in html


def parse_sp_html(html: bytes | str) -> Invoice:
    if isinstance(html, bytes):
        # The page sent by the browser button has no <meta charset>; without it lxml
        # assumes Latin-1 and "Emissão" becomes "EmissÃ£o". SEFAZ-SP serves UTF-8.
        try:
            html = html.decode("utf-8")
        except UnicodeDecodeError:
            html = html.decode("latin-1")
    root = lxml.html.fromstring(html)

    if root.get_element_by_id("hdfNotaCancelada", None) is not None:
        raise InvoiceParseError("invoice was cancelled")

    key_el = root.find_class("chave")
    access_key = re.sub(r"\D", "", key_el[0].text_content()) if key_el else ""
    if len(access_key) != 44:
        raise InvoiceParseError("access key not found: not a SEFAZ-SP NFC-e page")

    header = root.get_element_by_id("conteudo", None)
    if header is None:
        raise InvoiceParseError("invoice content not found")
    top = header.find_class("txtTopo")
    texts = header.xpath(".//div[contains(@class,'txtCenter')]/div[@class='text']")
    if not top or len(texts) < 2:
        raise InvoiceParseError("store header not found")

    # Address comes as "street, number, complement, district, city, UF".
    addr = [_clean(p) for p in texts[1].text_content().split(",")]
    addr += [""] * (6 - len(addr))
    store = Store(
        cnpj=re.sub(r"\D", "", texts[0].text_content()),
        name=_clean(top[0].text_content()),
        street=addr[0] or None,
        number=addr[1] or None,
        district=addr[3] or None,
        city=addr[4] or None,
        state=addr[5] or None,
    )

    items = []
    for n, row in enumerate(root.xpath("//table[@id='tabResult']//tr"), start=1):
        def first(cls: str) -> etree._Element | None:
            found = row.find_class(cls)
            return found[0] if found else None

        name = first("txtTit")
        if name is None:
            continue
        code = re.sub(r"\D", "", (first("RCod").text_content() if first("RCod") is not None else ""))
        items.append(
            Item(
                number=n,
                code=code,
                description=_clean(name.text_content()),
                ean=None,  # the public page does not show barcodes
                ncm=None,
                unit=_after_label(first("RUN")),
                quantity=_br_decimal(_after_label(first("Rqtd"))),
                unit_price=_br_decimal(_after_label(first("RvlUnit"))),
                total=_br_decimal(first("valor").text_content() if first("valor") is not None else ""),
            )
        )
    if not items:
        raise InvoiceParseError("no items found")

    info = _clean(root.get_element_by_id("infos", root).text_content())
    issued = re.search(r"Emissão:\s*(\d{2}/\d{2}/\d{4} \d{2}:\d{2}:\d{2})", info)
    if issued is None:
        raise InvoiceParseError("issue date not found")
    number = re.search(r"Número:\s*(\d+)", info)
    series = re.search(r"Série:\s*(\d+)", info)

    return Invoice(
        access_key=access_key,
        model=access_key[20:22],
        series=series.group(1) if series else None,
        number=number.group(1) if number else None,
        issued_at=datetime.strptime(issued.group(1), "%d/%m/%Y %H:%M:%S").replace(tzinfo=BRT),
        store=store,
        total=_total_to_pay(root),
        items=items,
    )


def _total_to_pay(root: etree._Element) -> Decimal:
    for line in root.xpath("//div[@id='totalNota']/div"):
        label = line.find("label")
        value = line.find_class("totalNumb")
        if label is not None and value and "Valor a pagar" in label.text_content():
            return _br_decimal(value[0].text_content())
    raise InvoiceParseError("total not found")
