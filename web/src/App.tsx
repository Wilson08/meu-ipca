import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  applyFilters,
  compareWithOfficial,
  monthStart,
  officialIndex,
  personalIndex,
  type Comparison,
  type OfficialPoint,
  type ComparedProduct,
  type PersonalIndex,
  productSummaries,
  purchases,
  spendingByStore,
  spendingOverTime,
  today,
  type Filters,
  type Period,
  type ProductSummary,
} from "./analysis";
import { BarList } from "./charts/BarList";
import { ColumnChart, type Column } from "./charts/ColumnChart";
import { LineChart, type Series } from "./charts/LineChart";
import { dateTime, dayFull, dayShort, int, money, moneyRound, month, pct, plural, qty } from "./format";
import type { Data, OfficialIpca, Store } from "./types";

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; data: Data };

export function App() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [filters, setFilters] = useState<Filters>({ period: "all", store: "all" });

  useEffect(() => {
    fetch("/api/data")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<Data>;
      })
      .then((data) => setLoad({ state: "ready", data }))
      .catch((e: Error) => setLoad({ state: "error", message: e.message }));
  }, []);

  return (
    <div className="page">
      <header className="top">
        <div>
          <h1>Meu IPCA</h1>
          <p className="muted">Sua inflação pessoal, calculada a partir das suas notas fiscais.</p>
        </div>
        <a className="button-link" href="/install">
          Instalar botão
        </a>
      </header>
      {load.state === "loading" && <p className="muted">Carregando…</p>}
      {load.state === "error" && (
        <section className="card">
          <h2>Não consegui carregar os dados</h2>
          <p>
            O servidor está rodando? Inicie com <code>.venv/bin/meu-ipca serve</code> e recarregue a página.
          </p>
          <p className="muted">Erro: {load.message}</p>
        </section>
      )}
      {load.state === "ready" &&
        (load.data.receipts.length === 0 ? (
          <section className="card">
            <h2>Nenhuma nota ainda</h2>
            <p>
              Abra uma nota fiscal pelo QR code e clique em <strong>Send to meu-ipca</strong> na barra de
              favoritos. Ainda não instalou o botão? <a href="/install">Veja como</a>.
            </p>
          </section>
        ) : (
          <Dashboard data={load.data} filters={filters} onFilters={setFilters} />
        ))}
    </div>
  );
}

const PERIODS: [Period, string][] = [
  ["all", "Tudo"],
  ["30d", "30 dias"],
  ["90d", "90 dias"],
  ["12m", "12 meses"],
];

function storeName(s: Store): string {
  const name = s.trade_name || s.name;
  return name === name.toUpperCase() ? titleCase(name) : name;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

function Dashboard({ data, filters, onFilters }: { data: Data; filters: Filters; onFilters: (f: Filters) => void }) {
  const view = useMemo(() => applyFilters(data, filters, today()), [data, filters]);
  const ps = useMemo(() => purchases(view), [view]);
  const index = useMemo(() => personalIndex(ps), [ps]);
  const official = useMemo(() => {
    const pts = index.points;
    if (!pts.length || !data.official_ipca) return [];
    return officialIndex(pts[0].month, pts[pts.length - 1].month, data.official_ipca.months);
  }, [index, data.official_ipca]);
  const comparison = useMemo(() => compareWithOfficial(index, official), [index, official]);
  const products = useMemo(() => productSummaries(ps), [ps]);

  // Colors follow the store, by its position in the full list, so filtering never repaints.
  const stores = new Map(data.stores.map((s, i) => [s.cnpj, { store: s, slot: i }]));
  const nameOf = (cnpj: string) => {
    const s = stores.get(cnpj)?.store;
    return s ? storeName(s) : cnpj;
  };
  const colorOf = (cnpj: string) => {
    const slot = stores.get(cnpj)?.slot ?? 99;
    return slot < 8 ? `var(--series-${slot + 1})` : "var(--series-other)";
  };

  return (
    <>
      <div className="filters" role="group" aria-label="Filtros">
        <div className="segmented" role="group" aria-label="Período">
          {PERIODS.map(([p, label]) => (
            <button
              key={p}
              type="button"
              aria-pressed={filters.period === p}
              onClick={() => onFilters({ ...filters, period: p })}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          aria-label="Loja"
          value={filters.store}
          onChange={(e) => onFilters({ ...filters, store: e.target.value })}
        >
          <option value="all">Todas as lojas</option>
          {data.stores.map((s) => (
            <option key={s.cnpj} value={s.cnpj}>
              {storeName(s)}
            </option>
          ))}
        </select>
      </div>

      {view.receipts.length === 0 ? (
        <section className="card">
          <p>Nenhuma nota neste período.</p>
        </section>
      ) : (
        <>
          <Hero index={index} comparison={comparison} />
          <Kpis data={view} />
          <div className="grid">
            <SpendingCard data={view} />
            <section className="card">
              <h2>Gastos por loja</h2>
              <BarList
                format={money}
                rows={spendingByStore(view).map((s) => ({
                  key: s.store.cnpj,
                  label: storeName(s.store),
                  sub: [s.store.city && `${s.store.city}/${s.store.state}`, plural(s.receipts, "nota", "notas")]
                    .filter(Boolean)
                    .join(" · "),
                  value: s.value,
                }))}
              />
            </section>
          </div>
          {index.points.length >= 2 && <IndexCard index={index} official={official} source={data.official_ipca} />}
          <ProductsCard products={products} nameOf={nameOf} colorOf={colorOf} />
          <ReceiptsCard data={view} nameOf={nameOf} />
        </>
      )}
    </>
  );
}

function Hero({ index, comparison }: { index: PersonalIndex; comparison: Comparison | null }) {
  const last = index.points[index.points.length - 1];
  return (
    <section className="card hero">
      <h2>Sua inflação</h2>
      {index.comparable && index.change !== null ? (
        <>
          <div className="hero-value">{pct(index.change)}</div>
          <p className="muted">
            desde {month(index.points[0].start)}
            {index.lastChange !== null &&
              ` · ${pct(index.lastChange)} em ${month(last.start)}, comparando ${plural(last.compared, "produto", "produtos")}:`}
          </p>
          {last.products.length > 0 && <ComparedList products={last.products} />}
          {comparison && (
            <p className="hero-compare">
              {comparison.isLatest ? (
                <>
                  IPCA oficial no mesmo período: <strong>{pct(comparison.official)}</strong>
                </>
              ) : (
                <>
                  Até {month(monthStart(comparison.end))}, último IPCA divulgado: você{" "}
                  <strong>{pct(comparison.personal)}</strong>, IPCA oficial <strong>{pct(comparison.official)}</strong>
                </>
              )}
            </p>
          )}
        </>
      ) : (
        <>
          <div className="hero-value pending">—</div>
          <p>
            Para calcular, preciso do <strong>mesmo produto</strong> comprado em <strong>dois meses diferentes</strong>.
            Até agora suas notas são de {plural(index.points.length, "mês", "meses")}. Continue enviando.
          </p>
        </>
      )}
    </section>
  );
}

const COMPARED_SHOWN = 5;

/** The products behind the latest month's number, so it's clear what was compared. */
function ComparedList({ products }: { products: ComparedProduct[] }) {
  const shown = products.slice(0, COMPARED_SHOWN);
  const rest = products.length - shown.length;
  return (
    <ul className="compared">
      {shown.map((p) => (
        <li key={p.key}>
          <span className="compared-name">{p.description}</span>
          <span className="compared-prices">
            {unitPrice(p.before, p.unit)} → {unitPrice(p.now, p.unit)}
          </span>
          <span className={`compared-change ${p.change > 0.0005 ? "up" : p.change < -0.0005 ? "down" : ""}`}>
            {pct(p.change)}
          </span>
        </li>
      ))}
      {rest > 0 && <li className="muted">+ {plural(rest, "outro produto", "outros produtos")}</li>}
    </ul>
  );
}

function Kpis({ data }: { data: Data }) {
  const total = data.receipts.reduce((s, r) => s + r.total, 0);
  const tiles: [string, string][] = [
    ["Total gasto", money(total)],
    ["Notas", int(data.receipts.length)],
    ["Itens comprados", int(data.items.length)],
    ["Valor médio por nota", money(total / data.receipts.length)],
  ];
  return (
    <div className="kpis">
      {tiles.map(([label, value]) => (
        <section key={label} className="card kpi">
          <h2>{label}</h2>
          <div className="kpi-value">{value}</div>
        </section>
      ))}
    </div>
  );
}

function SpendingCard({ data }: { data: Data }) {
  const { granularity, buckets } = spendingOverTime(data.receipts);
  const titles = { day: "Gastos por dia", week: "Gastos por semana", month: "Gastos por mês" };
  const columns: Column[] = buckets.map((b) => ({
    key: String(b.start),
    label: granularity === "month" ? month(b.start) : dayShort(b.start),
    title:
      granularity === "month" ? month(b.start) : granularity === "week" ? `Semana de ${dayFull(b.start)}` : dayFull(b.start),
    value: b.value,
    detail: plural(b.receipts, "nota", "notas"),
  }));
  // A single column says nothing a number doesn't; wait for a second period.
  if (buckets.filter((b) => b.value > 0).length < 2) {
    return (
      <section className="card wide">
        <h2>Gastos ao longo do tempo</h2>
        <p className="muted">O gráfico aparece quando houver notas em pelo menos dois dias diferentes.</p>
      </section>
    );
  }
  return (
    <section className="card wide">
      <h2>{titles[granularity]}</h2>
      <ColumnChart data={columns} format={money} tickFormat={moneyRound} ariaLabel={titles[granularity]} />
      <TableView head={["Período", "Notas", "Total"]} rows={columns.map((c) => [c.title, c.detail ?? "", money(c.value)])} />
    </section>
  );
}

function IndexCard({
  index, official, source,
}: { index: PersonalIndex; official: OfficialPoint[]; source: OfficialIpca | null | undefined }) {
  const fmt = (v: number) => v.toFixed(1).replace(".", ",");
  const hasOfficial = official.length >= 2;
  const series: Series[] = [
    { id: "you", label: "Você", color: "var(--series-1)", points: index.points.map((p) => ({ t: p.start, v: p.value })) },
  ];
  if (hasOfficial) {
    series.push({
      id: "ipca", label: "IPCA oficial", color: "var(--series-2)", points: official.map((p) => ({ t: p.start, v: p.value })),
    });
  }
  // One row per month in either series.
  const offByMonth = new Map(official.map((p) => [p.month, p.value]));
  const youByMonth = new Map(index.points.map((p) => [p.month, p]));
  const allMonths = [...new Set([...youByMonth.keys(), ...(hasOfficial ? offByMonth.keys() : [])])].sort();

  return (
    <section className="card">
      <h2>{hasOfficial ? "Você × IPCA oficial" : "Seu índice mês a mês"}</h2>
      <p className="muted card-sub">
        100 = {month(index.points[0].start)}. Acima de 100, os preços subiram desde então.
      </p>
      <LineChart
        series={series}
        format={fmt}
        tickFormat={(v) => String(Math.round(v))}
        xFormat={month}
        reference={100}
        area={!hasOfficial}
        ariaLabel={hasOfficial ? "Sua inflação comparada ao IPCA oficial, por mês" : "Índice de inflação pessoal por mês"}
      />
      <TableView
        head={hasOfficial ? ["Mês", "Você", "IPCA oficial", "Produtos comparados"] : ["Mês", "Você", "Produtos comparados"]}
        rows={allMonths.map((m) => {
          const you = youByMonth.get(m);
          const off = offByMonth.get(m);
          const row = [month(monthStart(m)), you ? fmt(you.value) : "—"];
          if (hasOfficial) row.push(off !== undefined ? fmt(off) : "não divulgado");
          row.push(you?.compared ? int(you.compared) : "—");
          return row;
        })}
      />
      {source && (
        <p className="muted footnote">
          IPCA: {source.source}
          {source.updated_at &&
            `, atualizado em ${new Date(source.updated_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`}
          .
          {source.error && " Não foi possível atualizar agora; mostrando os últimos dados salvos."}
        </p>
      )}
    </section>
  );
}

function ProductsCard({
  products, nameOf, colorOf,
}: { products: ProductSummary[]; nameOf: (c: string) => string; colorOf: (c: string) => string }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const q = query.trim().toLowerCase();
  const matches = q ? products.filter((p) => p.description.toLowerCase().includes(q)) : products;
  const shown = showAll ? matches : matches.slice(0, 25);
  const product = products.find((p) => p.key === selected) ?? null;

  return (
    <section className="card">
      <div className="card-head">
        <h2>Produtos</h2>
        <input
          type="search"
          placeholder="Buscar produto…"
          aria-label="Buscar produto"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <p className="muted card-sub">Clique em um produto para ver o histórico de preços.</p>
      {product && <PriceHistory product={product} nameOf={nameOf} colorOf={colorOf} onClose={() => setSelected(null)} />}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Produto</th>
              <th className="hide-sm">Loja</th>
              <th className="n">Compras</th>
              <th className="n hide-sm">Primeiro preço</th>
              <th className="n">Último preço</th>
              <th className="n">Variação</th>
              <th className="n hide-sm">Gasto</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.key} className={p.key === selected ? "selected" : undefined}>
                <td>
                  <button type="button" className="link" onClick={() => setSelected(p.key === selected ? null : p.key)}>
                    {p.description}
                  </button>
                </td>
                <td className="hide-sm">
                  {p.stores.length > 1 ? plural(p.stores.length, "loja", "lojas") : nameOf(p.stores[0])}
                </td>
                <td className="n">{int(p.timesBought)}</td>
                <td className="n hide-sm">{unitPrice(p.first.unitPrice, p.unit)}</td>
                <td className="n">{unitPrice(p.last.unitPrice, p.unit)}</td>
                <td className="n">
                  <Delta change={p.change} />
                </td>
                <td className="n hide-sm">{money(p.spend)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {matches.length > shown.length && (
        <button type="button" className="link more" onClick={() => setShowAll(true)}>
          Mostrar todos os {int(matches.length)} produtos
        </button>
      )}
      {matches.length === 0 && <p className="muted">Nenhum produto encontrado.</p>}
    </section>
  );
}

function PriceHistory({
  product, nameOf, colorOf, onClose,
}: { product: ProductSummary; nameOf: (c: string) => string; colorOf: (c: string) => string; onClose: () => void }) {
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
  return (
    <div className="history">
      <div className="card-head">
        <h3>{product.description}</h3>
        <button type="button" className="link" onClick={onClose}>
          Fechar
        </button>
      </div>
      {days === 1 && <p className="muted card-sub">Comprado em um só dia até agora. O histórico aparece a partir da segunda compra.</p>}
      <LineChart series={series} format={fmt} tickFormat={money} xFormat={dayShort} height={200} ariaLabel={`Preço de ${product.description}`} />
      <TableView
        head={["Data", "Loja", "Quantidade", "Preço"]}
        rows={product.purchases.map((p) => [dayFull(p.day), nameOf(p.storeCnpj), `${qty(p.quantity)} ${p.unit}`, fmt(p.unitPrice)])}
      />
    </div>
  );
}

function ReceiptsCard({ data, nameOf }: { data: Data; nameOf: (c: string) => string }) {
  const stores = new Map(data.stores.map((s) => [s.cnpj, s]));
  const receipts = [...data.receipts].sort((a, b) => b.issued_at.localeCompare(a.issued_at));
  return (
    <section className="card">
      <h2>Notas</h2>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Data</th>
              <th>Loja</th>
              <th className="hide-sm">Cidade</th>
              <th className="n">Itens</th>
              <th className="n">Total</th>
            </tr>
          </thead>
          <tbody>
            {receipts.map((r) => {
              const s = stores.get(r.store_cnpj);
              return (
                <tr key={r.access_key}>
                  <td>{dateTime(r.issued_at)}</td>
                  <td>{nameOf(r.store_cnpj)}</td>
                  <td className="hide-sm">{s?.city ? `${s.city}/${s.state}` : "—"}</td>
                  <td className="n">{int(r.item_count)}</td>
                  <td className="n">{money(r.total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Delta({ change }: { change: number | null }) {
  if (change === null) return <span className="muted">—</span>;
  const dir = change > 0.0005 ? "up" : change < -0.0005 ? "down" : "flat";
  const icon = { up: "▲", down: "▼", flat: "=" }[dir];
  const label = { up: "subiu", down: "caiu", flat: "estável" }[dir];
  return (
    <span className="delta" title={label}>
      <span className={`delta-icon ${dir}`} aria-hidden="true">
        {icon}
      </span>
      <span className="sr-only">{label} </span>
      {pct(change)}
    </span>
  );
}

function TableView({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <details className="table-view">
      <summary>Ver como tabela</summary>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={h} className={i ? "n" : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} className={j ? "n" : undefined}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

const unitPrice = (v: number, unit: string) => `${money(v)}/${unit.toLowerCase()}`;
