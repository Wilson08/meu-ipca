import { monthKey, monthStart, dayOf } from "./analysis";
import { dateTime, int, money, month, plural, qty } from "./format";
import type { Data, Receipt } from "./types";
import { Icon, productName, Sheet, unitLabel, unitPrice } from "./ui";

/** Receipts newest first, grouped by month with the month's total. */
export function Receipts({ data, nameOf, onReceipt }: {
  data: Data;
  nameOf: (cnpj: string) => string;
  onReceipt: (key: string) => void;
}) {
  const receipts = [...data.receipts].sort((a, b) => b.issued_at.localeCompare(a.issued_at));
  const groups = new Map<string, Receipt[]>();
  for (const r of receipts) {
    const m = monthKey(dayOf(r.issued_at));
    groups.set(m, [...(groups.get(m) ?? []), r]);
  }
  return (
    <div className="stack">
      {[...groups].map(([m, list]) => (
        <section key={m} className="card">
          <div className="group-head">
            <h2>{month(monthStart(m))}</h2>
            <span className="muted">
              {plural(list.length, "nota", "notas")} · <strong>{money(list.reduce((s, r) => s + r.total, 0))}</strong>
            </span>
          </div>
          <ul className="rows">
            {list.map((r) => (
              <li key={r.access_key}>
                <button type="button" className="row" onClick={() => onReceipt(r.access_key)}>
                  <span className="row-main">
                    <span className="row-title">{nameOf(r.store_cnpj)}</span>
                    <span className="row-sub">
                      {dateTime(r.issued_at)} · {plural(r.item_count, "item", "itens")}
                    </span>
                  </span>
                  <span className="row-value">{money(r.total)}</span>
                  <Icon name="chevron" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function ReceiptSheet({ data, receiptKey, nameOf, onClose }: {
  data: Data;
  receiptKey: string;
  nameOf: (cnpj: string) => string;
  onClose: () => void;
}) {
  const r = data.receipts.find((x) => x.access_key === receiptKey)!;
  const store = data.stores.find((s) => s.cnpj === r.store_cnpj);
  const items = data.items.filter((i) => i.access_key === receiptKey).sort((a, b) => a.number - b.number);
  const gross = items.reduce((s, i) => s + i.total, 0);
  const discount = items.reduce((s, i) => s + i.discount, 0);
  const paidDiscount = Math.max(0, gross - discount - r.total);

  return (
    <Sheet
      title={nameOf(r.store_cnpj)}
      sub={[dateTime(r.issued_at), store?.city && `${store.city}/${store.state}`].filter(Boolean).join(" · ")}
      onClose={onClose}
    >
      <ul className="rows">
        {items.map((i) => (
          <li key={i.number} className="row static">
            <span className="row-main">
              <span className="row-title">{productName(i.description)}</span>
              <span className="row-sub">
                {qty(i.quantity)} {unitLabel(i.unit)} × {unitPrice(i.unit_price, i.unit)}
                {i.discount > 0 && ` · desconto ${money(i.discount)}`}
              </span>
            </span>
            <span className="row-value">{money(i.total - i.discount)}</span>
          </li>
        ))}
      </ul>
      <dl className="totals">
        {(discount > 0 || paidDiscount > 0.005) && (
          <>
            <dt>Subtotal</dt>
            <dd>{money(gross)}</dd>
            <dt>Descontos</dt>
            <dd>−{money(discount + paidDiscount)}</dd>
          </>
        )}
        <dt>Total · {plural(items.length, "item", "itens")}</dt>
        <dd>
          <strong>{money(r.total)}</strong>
        </dd>
      </dl>
      {r.number && <p className="muted small">Nota nº {int(Number(r.number))}</p>}
    </Sheet>
  );
}
