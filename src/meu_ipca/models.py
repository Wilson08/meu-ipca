from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal


@dataclass(frozen=True)
class Store:
    cnpj: str
    name: str
    trade_name: str | None = None
    street: str | None = None
    number: str | None = None
    district: str | None = None
    city: str | None = None
    state: str | None = None
    zip_code: str | None = None


@dataclass(frozen=True)
class Item:
    number: int
    code: str
    description: str
    ean: str | None
    ncm: str | None
    unit: str
    quantity: Decimal
    unit_price: Decimal
    total: Decimal
    discount: Decimal = Decimal("0")

    @property
    def net_unit_price(self) -> Decimal:
        """Unit price after discount, the price actually paid per unit."""
        if self.quantity == 0:
            return self.unit_price
        return (self.total - self.discount) / self.quantity


@dataclass(frozen=True)
class Invoice:
    access_key: str
    model: str | None
    series: str | None
    number: str | None
    issued_at: datetime
    store: Store
    total: Decimal
    items: list[Item] = field(default_factory=list)
    #: Receipt-level discount ("Descontos" on SP pages); `total` is already net of it.
    discount: Decimal = Decimal("0")
