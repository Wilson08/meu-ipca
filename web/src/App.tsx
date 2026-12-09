import { useCallback, useEffect, useMemo, useState } from "react";
import { applyFilters, dayOf, productSummaries, purchases, today, type Filters, type Period } from "./analysis";
import { dayFull, plural } from "./format";
import { ProductSheet, Products } from "./Products";
import { Receipts, ReceiptSheet } from "./Receipts";
import { Summary } from "./Summary";
import type { Data } from "./types";
import { Icon, storeName } from "./ui";

type Load = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; data: Data };
type Tab = "resumo" | "produtos" | "notas";
type Open = { kind: "product"; key: string } | { kind: "receipt"; key: string } | null;

const TABS: [Tab, string, "home" | "box" | "receipt"][] = [
  ["resumo", "Resumo", "home"],
  ["produtos", "Produtos", "box"],
  ["notas", "Notas", "receipt"],
];

const PERIODS: [Period, string][] = [
  ["all", "Tudo"],
  ["30d", "30 dias"],
  ["90d", "90 dias"],
  ["12m", "1 ano"],
];

const tabFromHash = (): Tab => {
  const h = location.hash.slice(1);
  return h === "produtos" || h === "notas" ? h : "resumo";
};

export function App() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<Tab>(tabFromHash);

  const fetchData = useCallback(() => {
    setRefreshing(true);
    fetch("/api/data")
      .then((r) => {
        if (r.status === 401) {
          location.href = "/login?next=" + encodeURIComponent(location.pathname + location.hash);
        }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<Data>;
      })
      // A failed refresh keeps the data already on screen.
      .then((data) => setLoad({ state: "ready", data }))
      .catch((e: Error) => setLoad((l) => (l.state === "ready" ? l : { state: "error", message: e.message })))
      .finally(() => setRefreshing(false));
  }, []);

  useEffect(fetchData, [fetchData]);
  useEffect(() => {
    const onHash = () => {
      setTab(tabFromHash());
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const data = load.state === "ready" ? load.data : null;
  const lastReceipt = data?.receipts.reduce<string | null>((m, r) => (!m || r.issued_at > m ? r.issued_at : m), null);

  return (
    <div className="app">
      <header className="appbar">
        <div className="appbar-title">
          <h1>Meu IPCA</h1>
          {data && lastReceipt && (
            <span className="muted">
              {plural(data.receipts.length, "nota", "notas")} · última em {dayFull(dayOf(lastReceipt))}
            </span>
          )}
        </div>
        <nav className="tabs-top" aria-label="Seções">
          {TABS.map(([t, label]) => (
            <a key={t} href={`#${t}`} aria-current={tab === t ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <button
          type="button"
          className={`icon-button${refreshing ? " spinning" : ""}`}
          aria-label="Atualizar dados"
          onClick={fetchData}
          disabled={refreshing}
        >
          <Icon name="refresh" />
        </button>
      </header>

      <main className={refreshing && data ? "dim" : undefined}>
        {load.state === "loading" && <Skeleton />}
        {load.state === "error" && (
          <section className="card">
            <h2>Não consegui carregar os dados</h2>
            <p>Verifique a conexão e toque em atualizar (↻) no alto da tela.</p>
            <p className="muted small">Erro: {load.message}</p>
          </section>
        )}
        {data &&
          (data.receipts.length === 0 ? (
            <section className="card">
              <h2>Nenhuma nota ainda</h2>
              <p>
                Escaneie o QR code de uma nota fiscal com o app Meu IPCA no celular. No computador, use o{" "}
                <a href="/install">botão de favoritos</a>.
              </p>
            </section>
          ) : (
            <Dashboard data={data} tab={tab} />
          ))}
      </main>

      <nav className="tabbar" aria-label="Seções">
        {TABS.map(([t, label, icon]) => (
          <a key={t} href={`#${t}`} aria-current={tab === t ? "page" : undefined}>
            <Icon name={icon} />
            <span>{label}</span>
          </a>
        ))}
      </nav>
    </div>
  );
}

function Dashboard({ data, tab }: { data: Data; tab: Tab }) {
  const [filters, setFilters] = useState<Filters>({ period: "all", store: "all" });
  const [open, setOpen] = useState<Open>(null);
  const view = useMemo(() => applyFilters(data, filters, today()), [data, filters]);
  const products = useMemo(() => productSummaries(purchases(view)), [view]);

  // Colors follow the store, by its position in the full list, so filtering never repaints.
  const stores = useMemo(() => new Map(data.stores.map((s, i) => [s.cnpj, { store: s, slot: i }])), [data]);
  const nameOf = (cnpj: string) => {
    const s = stores.get(cnpj)?.store;
    return s ? storeName(s) : cnpj;
  };
  const colorOf = (cnpj: string) => {
    const slot = stores.get(cnpj)?.slot ?? 99;
    return slot < 8 ? `var(--series-${slot + 1})` : "var(--series-other)";
  };
  const product = open?.kind === "product" ? products.find((p) => p.key === open.key) : undefined;

  return (
    <>
      <div className="filters">
        <div className="chips" role="group" aria-label="Período">
          {PERIODS.map(([p, label]) => (
            <button
              key={p}
              type="button"
              className="chip"
              aria-pressed={filters.period === p}
              onClick={() => setFilters({ ...filters, period: p })}
            >
              {label}
            </button>
          ))}
          {data.stores.length > 1 && (
            <select
              className={`chip${filters.store !== "all" ? " on" : ""}`}
              aria-label="Loja"
              value={filters.store}
              onChange={(e) => setFilters({ ...filters, store: e.target.value })}
            >
              <option value="all">Todas as lojas</option>
              {data.stores.map((s) => (
                <option key={s.cnpj} value={s.cnpj}>
                  {storeName(s)}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {view.receipts.length === 0 ? (
        <section className="card">
          <p>Nenhuma nota neste período.</p>
          <button type="button" className="text-button" onClick={() => setFilters({ period: "all", store: "all" })}>
            Ver tudo
          </button>
        </section>
      ) : tab === "resumo" ? (
        <Summary
          view={view}
          official={data.official_ipca}
          onProduct={(key) => setOpen({ kind: "product", key })}
          onTab={(t) => (location.hash = t)}
        />
      ) : tab === "produtos" ? (
        <Products products={products} nameOf={nameOf} onProduct={(key) => setOpen({ kind: "product", key })} />
      ) : (
        <Receipts data={view} nameOf={nameOf} onReceipt={(key) => setOpen({ kind: "receipt", key })} />
      )}

      {product && <ProductSheet product={product} nameOf={nameOf} colorOf={colorOf} onClose={() => setOpen(null)} />}
      {open?.kind === "receipt" && (
        <ReceiptSheet data={data} receiptKey={open.key} nameOf={nameOf} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function Skeleton() {
  return (
    <div className="stack" aria-busy="true" aria-label="Carregando">
      <div className="card skeleton" style={{ height: 260 }} />
      <div className="card skeleton" style={{ height: 96 }} />
      <div className="card skeleton" style={{ height: 240 }} />
    </div>
  );
}
