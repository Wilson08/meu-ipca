import { useMemo } from "react";
import {
  compareWithOfficial,
  monthStart,
  officialIndex,
  personalIndex,
  purchases,
  spendingByStore,
  spendingOverTime,
  type ComparedProduct,
  type Comparison,
  type OfficialPoint,
  type PersonalIndex,
} from "./analysis";
import { BarList } from "./charts/BarList";
import { ColumnChart, type Column } from "./charts/ColumnChart";
import { LineChart, type Series } from "./charts/LineChart";
import { dayFull, dayShort, int, money, moneyRound, month, pct, plural } from "./format";
import type { Data, OfficialIpca } from "./types";
import { Delta, Icon, productName, storeName, TableView, unitPrice } from "./ui";

/** Fewer products than this make the headline number fragile; say so. */
const FEW_PRODUCTS = 5;
const COMPARED_SHOWN = 4;

export function Summary({ view, official: source, onProduct, onTab }: {
  view: Data;
  official: OfficialIpca | null | undefined;
  onProduct: (key: string) => void;
  onTab: (tab: "produtos") => void;
}) {
  const ps = useMemo(() => purchases(view), [view]);
  const index = useMemo(() => personalIndex(ps), [ps]);
  const official = useMemo(() => {
    const pts = index.points;
    if (!pts.length || !source) return [];
    return officialIndex(pts[0].month, pts[pts.length - 1].month, source.months);
  }, [index, source]);
  const comparison = useMemo(() => compareWithOfficial(index, official), [index, official]);

  return (
    <div className="stack">
      <Hero index={index} comparison={comparison} onProduct={onProduct} onTab={onTab} />
      <Stats data={view} />
      <div className="cols">
        <SpendingCard data={view} />
        <section className="card">
          <h2>Onde você comprou</h2>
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
      {index.points.length >= 2 && <IndexCard index={index} official={official} source={source} />}
    </div>
  );
}

function Hero({ index, comparison, onProduct, onTab }: {
  index: PersonalIndex;
  comparison: Comparison | null;
  onProduct: (key: string) => void;
  onTab: (tab: "produtos") => void;
}) {
  const last = index.points[index.points.length - 1];
  if (!index.comparable || index.change === null) {
    return (
      <section className="card hero">
        <h2>Sua inflação</h2>
        <div className="hero-value pending">—</div>
        <p>
          Para calcular, preciso do <strong>mesmo produto</strong> comprado em <strong>dois meses diferentes</strong>.
          Até agora suas notas são de {plural(index.points.length, "mês", "meses")}. Continue escaneando.
        </p>
      </section>
    );
  }
  const first = index.points[0];
  const few = last.compared < FEW_PRODUCTS;
  return (
    <section className="card hero">
      <div className="hero-head">
        <h2>Sua inflação</h2>
        <span className="muted">
          {month(first.start)} → {month(last.start)}
        </span>
      </div>
      <div className="hero-value">{pct(index.change)}</div>
      <p className="hero-sub">
        {index.change > 0.0005 ? "Seus preços subiram" : index.change < -0.0005 ? "Seus preços caíram" : "Seus preços ficaram estáveis"}{" "}
        desde {month(first.start)}, comparando {plural(last.compared, "produto", "produtos")} que você comprou nos dois meses.
      </p>
      {few && (
        <p className="notice">
          <strong>Amostra pequena.</strong> Com {last.compared === 1 ? "um só produto" : `${last.compared} produtos`}, um
          único preço move tudo. O número fica mais confiável a cada nota.
        </p>
      )}

      <div className="vs" aria-label="Comparação com o IPCA oficial">
        <div>
          <span className="vs-label">Você</span>
          <strong>{pct(index.change)}</strong>
        </div>
        <div>
          <span className="vs-label">IPCA oficial</span>
          {comparison?.isLatest ? (
            <strong>{pct(comparison.official)}</strong>
          ) : (
            <span className="muted">{month(last.start)} ainda não divulgado</span>
          )}
        </div>
      </div>
      {comparison && !comparison.isLatest && (
        <p className="muted small">
          Até {month(monthStart(comparison.end))}, último IPCA divulgado: você {pct(comparison.personal)}, IPCA{" "}
          {pct(comparison.official)}.
        </p>
      )}

      {last.products.length > 0 && (
        <>
          <h3 className="list-title">O que mudou em {month(last.start)}</h3>
          <ComparedList products={last.products} onProduct={onProduct} />
          {last.products.length > COMPARED_SHOWN && (
            <button type="button" className="text-button" onClick={() => onTab("produtos")}>
              Ver {plural(last.products.length - COMPARED_SHOWN, "outro produto", "outros produtos")}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function ComparedList({ products, onProduct }: { products: ComparedProduct[]; onProduct: (key: string) => void }) {
  return (
    <ul className="rows">
      {products.slice(0, COMPARED_SHOWN).map((p) => (
        <li key={p.key}>
          <button type="button" className="row" onClick={() => onProduct(p.key)}>
            <span className="row-main">
              <span className="row-title">{productName(p.description)}</span>
              <span className="row-sub">
                {unitPrice(p.before, p.unit)} → {unitPrice(p.now, p.unit)}
              </span>
            </span>
            <Delta change={p.change} />
            <Icon name="chevron" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function Stats({ data }: { data: Data }) {
  const total = data.receipts.reduce((s, r) => s + r.total, 0);
  return (
    <section className="card stats" aria-label="Resumo do período">
      <div>
        <span className="stat-label">Total gasto</span>
        <strong className="stat-value" title={money(total)}>{moneyRound(total)}</strong>
      </div>
      <div>
        <span className="stat-label">Notas</span>
        <strong className="stat-value">{int(data.receipts.length)}</strong>
        <span className="stat-sub">{plural(data.items.length, "item", "itens")}</span>
      </div>
      <div>
        <span className="stat-label">Por nota</span>
        <strong className="stat-value" title={money(total / data.receipts.length)}>
          {moneyRound(total / data.receipts.length)}
        </strong>
        <span className="stat-sub">em média</span>
      </div>
    </section>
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
  if (buckets.filter((b) => b.value > 0).length < 2) {
    return (
      <section className="card">
        <h2>Gastos ao longo do tempo</h2>
        <p className="muted">O gráfico aparece quando houver notas em pelo menos dois dias diferentes.</p>
      </section>
    );
  }
  return (
    <section className="card">
      <h2>{titles[granularity]}</h2>
      <p className="muted card-sub">Toque numa barra para ver o valor.</p>
      <ColumnChart data={columns} format={money} tickFormat={moneyRound} ariaLabel={titles[granularity]} height={200} />
      <TableView head={["Período", "Notas", "Total"]} rows={columns.map((c) => [c.title, c.detail ?? "", money(c.value)])} />
    </section>
  );
}

function IndexCard({ index, official, source }: {
  index: PersonalIndex; official: OfficialPoint[]; source: OfficialIpca | null | undefined;
}) {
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
        height={200}
        ariaLabel={hasOfficial ? "Sua inflação comparada ao IPCA oficial, por mês" : "Índice de inflação pessoal por mês"}
      />
      <TableView
        head={hasOfficial ? ["Mês", "Você", "IPCA oficial", "Produtos"] : ["Mês", "Você", "Produtos"]}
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
          .{source.error && " Não foi possível atualizar agora; mostrando os últimos dados salvos."}
        </p>
      )}
    </section>
  );
}
