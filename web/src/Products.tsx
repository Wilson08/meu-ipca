import { useState } from "react";
import type { ProductSummary } from "./analysis";
import { LineChart, type Series } from "./charts/LineChart";
import { dayFull, dayShort, int, money, plural, qty } from "./format";
import { Delta, Icon, productName, Sheet, unitLabel, unitPrice } from "./ui";

type Sort = "spend" | "times" | "up" | "down";
const SORTS: [Sort, string][] = [
  ["spend", "Maior gasto"],
  ["times", "Mais comprados"],
  ["up", "Subiram"],
  ["down", "Caíram"],
];
const PAGE = 30;

export function Products({ products, nameOf, onProduct }: {
  products: ProductSummary[];
  nameOf: (cnpj: string) => string;
  onProduct: (key: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("spend");
  const [limit, setLimit] = useState(PAGE);

  const withChange = products.filter((p) => p.change !== null).length;
  const q = query.trim().toLowerCase();
  let list = q ? products.filter((p) => p.description.toLowerCase().includes(q)) : products;
  if (sort === "times") list = [...list].sort((a, b) => b.timesBought - a.timesBought || b.spend - a.spend);
  if (sort === "up") list = list.filter((p) => (p.change ?? 0) > 0.0005).sort((a, b) => b.change! - a.change!);
  if (sort === "down") list = list.filter((p) => (p.change ?? 0) < -0.0005).sort((a, b) => a.change! - b.change!);
  const shown = list.slice(0, limit);

  return (
    <div className="stack">
      <section className="card">
        <div className="search">
          <Icon name="search" />
          <input
            type="search"
            placeholder={`Buscar entre ${plural(products.length, "produto", "produtos")}`}
            aria-label="Buscar produto"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
          />
        </div>
        <div className="chips" role="group" aria-label="Ordenar">
          {SORTS.map(([s, label]) => (
            <button key={s} type="button" className="chip" aria-pressed={sort === s} onClick={() => setSort(s)}>
              {label}
            </button>
          ))}
        </div>
        <p className="muted small">
          {withChange
            ? `${plural(withChange, "produto tem", "produtos têm")} preço em mais de um dia. Toque para ver o histórico.`
            : "Os preços aparecem aqui assim que você comprar o mesmo produto de novo."}
        </p>
        {shown.length === 0 ? (
          <p className="muted empty">
            {q ? "Nenhum produto encontrado." : sort === "up" ? "Nenhum preço subiu. 🎉" : "Nenhum preço caiu ainda."}
          </p>
        ) : (
          <ul className="rows">
            {shown.map((p) => (
              <li key={p.key}>
                <button type="button" className="row" onClick={() => onProduct(p.key)}>
                  <span className="row-main">
                    <span className="row-title">{productName(p.description)}</span>
                    <span className="row-sub">
                      {plural(p.timesBought, "compra", "compras")} ·{" "}
                      {p.stores.length > 1 ? plural(p.stores.length, "loja", "lojas") : nameOf(p.stores[0])}
                    </span>
                  </span>
                  <span className="row-end">
                    <span className="row-value">{unitPrice(p.last.unitPrice, p.unit)}</span>
                    {p.change !== null ? <Delta change={p.change} /> : <span className="row-sub">{money(p.spend)}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {list.length > shown.length && (
          <button type="button" className="text-button" onClick={() => setLimit((l) => l + PAGE * 3)}>
            Mostrar mais ({int(list.length - shown.length)})
          </button>
        )}
      </section>
    </div>
  );
}

export function ProductSheet({ product, nameOf, colorOf, onClose }: {
  product: ProductSummary;
  nameOf: (cnpj: string) => string;
  colorOf: (cnpj: string) => string;
  onClose: () => void;
}) {
  // One point per store per day: the average price paid that day.
  const series: Series[] = product.stores.map((cnpj) => {
    const byDay = new Map<number, { spend: number; q: number }>();
    for (const p of product.purchases.filter((x) => x.storeCnpj === cnpj)) {
      const e = byDay.get(p.day) ?? { spend: 0, q: 0 };
      e.spend += p.spend;
      e.q += p.quantity;
      byDay.set(p.day, e);
    }
    return {
      id: cnpj,
      label: nameOf(cnpj),
      color: colorOf(cnpj),
      points: [...byDay].map(([t, e]) => ({ t, v: e.q > 0 ? e.spend / e.q : 0 })),
    };
  });
  const days = new Set(product.purchases.map((p) => p.day)).size;
  const fmt = (v: number) => unitPrice(v, product.unit);
  const purchases = [...product.purchases].sort((a, b) => b.day - a.day);

  return (
    <Sheet
      title={productName(product.description)}
      sub={`${plural(product.timesBought, "compra", "compras")} · ${money(product.spend)} no total`}
      onClose={onClose}
    >
      <div className="sheet-stats">
        <div>
          <span className="stat-label">Último preço</span>
          <strong className="stat-value">{fmt(product.last.unitPrice)}</strong>
        </div>
        <div>
          <span className="stat-label">Desde a 1ª compra</span>
          <strong className="stat-value">
            <Delta change={product.change} />
          </strong>
        </div>
      </div>
      {days > 1 ? (
        <LineChart series={series} format={fmt} tickFormat={money} xFormat={dayShort} height={180} ariaLabel={`Preço de ${product.description}`} />
      ) : (
        <p className="notice">Comprado em um só dia até agora. O gráfico aparece a partir da segunda compra.</p>
      )}
      <h3 className="list-title">Compras</h3>
      <ul className="rows">
        {purchases.map((p, i) => (
          <li key={i} className="row static">
            <span className="row-main">
              <span className="row-title">{dayFull(p.day)}</span>
              <span className="row-sub">
                {nameOf(p.storeCnpj)} · {qty(p.quantity)} {unitLabel(p.unit)}
              </span>
            </span>
            <span className="row-end">
              <span className="row-value">{fmt(p.unitPrice)}</span>
              <span className="row-sub">{money(p.spend)}</span>
            </span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
