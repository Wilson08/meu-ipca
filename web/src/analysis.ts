import type { Data, Item, OfficialMonth, Receipt, Store } from "./types";

export const DAY = 86_400_000;

export type Period = "all" | "30d" | "90d" | "12m";
export interface Filters {
  period: Period;
  store: string; // CNPJ, or "all"
}

/** Calendar day of a receipt in the store's local time, as a UTC-midnight timestamp. */
export function dayOf(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function monthKey(t: number): string {
  return new Date(t).toISOString().slice(0, 7);
}

export function monthStart(key: string): number {
  const [y, m] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, 1);
}

export function today(now = new Date()): number {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

export function applyFilters(data: Data, f: Filters, todayT: number): Data {
  const days = { all: Infinity, "30d": 30, "90d": 90, "12m": 365 }[f.period];
  const from = todayT - days * DAY;
  const receipts = data.receipts.filter(
    (r) => (f.store === "all" || r.store_cnpj === f.store) && dayOf(r.issued_at) > from,
  );
  const keys = new Set(receipts.map((r) => r.access_key));
  return { stores: data.stores, receipts, items: data.items.filter((i) => keys.has(i.access_key)) };
}

// ---------------------------------------------------------------- purchases

export interface Purchase {
  receipt: string; // access key
  day: number;
  month: string;
  storeCnpj: string;
  key: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number; // price actually paid per unit, after item discount
  spend: number;
}

/**
 * Same product across receipts. A barcode identifies it across stores; without one
 * (SEFAZ-SP pages) the store's own code only identifies it within that store.
 */
export function productKey(item: Item, receipt: Receipt): string {
  return item.ean ? `ean:${item.ean}` : `${receipt.store_cnpj}:${item.code || item.description}`;
}

export function purchases(data: Data): Purchase[] {
  const receipts = new Map(data.receipts.map((r) => [r.access_key, r]));
  const out: Purchase[] = [];
  for (const item of data.items) {
    const r = receipts.get(item.access_key);
    if (!r) continue;
    const spend = item.total - item.discount;
    const day = dayOf(r.issued_at);
    out.push({
      receipt: r.access_key,
      day,
      month: monthKey(day),
      storeCnpj: r.store_cnpj,
      key: productKey(item, r),
      description: item.description,
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: item.quantity > 0 ? spend / item.quantity : item.unit_price,
      spend,
    });
  }
  return out;
}

// ---------------------------------------------------------------- spending

export type Granularity = "day" | "week" | "month";
export interface Bucket {
  start: number;
  value: number;
  receipts: number;
}

/** Spending per day / week / month, picked by how long the data spans. Empty buckets are kept. */
export function spendingOverTime(receipts: Receipt[]): { granularity: Granularity; buckets: Bucket[] } {
  if (!receipts.length) return { granularity: "day", buckets: [] };
  const days = receipts.map((r) => dayOf(r.issued_at));
  const min = Math.min(...days);
  const max = Math.max(...days);
  const span = (max - min) / DAY;
  const g: Granularity = span <= 14 ? "day" : span <= 120 ? "week" : "month";

  const startOf = (t: number) => {
    if (g === "day") return t;
    if (g === "week") return t - ((new Date(t).getUTCDay() + 6) % 7) * DAY; // Monday
    return monthStart(monthKey(t));
  };
  const next = (t: number) => {
    if (g === "day") return t + DAY;
    if (g === "week") return t + 7 * DAY;
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  };

  const buckets: Bucket[] = [];
  const index = new Map<number, Bucket>();
  for (let t = startOf(min); t <= max; t = next(t)) {
    const b = { start: t, value: 0, receipts: 0 };
    buckets.push(b);
    index.set(t, b);
  }
  receipts.forEach((r, i) => {
    const b = index.get(startOf(days[i]))!;
    b.value += r.total;
    b.receipts += 1;
  });
  return { granularity: g, buckets };
}

export interface StoreSpend {
  store: Store;
  value: number;
  receipts: number;
}

export function spendingByStore(data: Data): StoreSpend[] {
  const byCnpj = new Map<string, StoreSpend>();
  const stores = new Map(data.stores.map((s) => [s.cnpj, s]));
  for (const r of data.receipts) {
    const store = stores.get(r.store_cnpj);
    if (!store) continue;
    const row = byCnpj.get(r.store_cnpj) ?? { store, value: 0, receipts: 0 };
    row.value += r.total;
    row.receipts += 1;
    byCnpj.set(r.store_cnpj, row);
  }
  return [...byCnpj.values()].sort((a, b) => b.value - a.value);
}

// ---------------------------------------------------------------- products

export interface ProductSummary {
  key: string;
  description: string;
  unit: string;
  stores: string[];
  purchases: Purchase[];
  timesBought: number; // distinct receipts (one receipt can list the same product on several lines)
  first: Purchase;
  last: Purchase;
  change: number | null; // last vs first price, only when bought on different days
  spend: number;
}

export function productSummaries(ps: Purchase[]): ProductSummary[] {
  const groups = new Map<string, Purchase[]>();
  for (const p of ps) groups.set(p.key, [...(groups.get(p.key) ?? []), p]);
  return [...groups.entries()]
    .map(([key, list]) => {
      list.sort((a, b) => a.day - b.day);
      const first = list[0];
      const last = list[list.length - 1];
      return {
        key,
        description: last.description,
        unit: last.unit,
        stores: [...new Set(list.map((p) => p.storeCnpj))],
        purchases: list,
        timesBought: new Set(list.map((p) => p.receipt)).size,
        first,
        last,
        change: last.day > first.day ? last.unitPrice / first.unitPrice - 1 : null,
        spend: list.reduce((s, p) => s + p.spend, 0),
      };
    })
    .sort((a, b) => b.spend - a.spend);
}

// ---------------------------------------------------------------- personal index

export interface ComparedProduct {
  key: string;
  description: string;
  unit: string;
  before: number; // average unit price in the previous month with data
  now: number; // average unit price this month
  change: number; // now / before - 1
}

export interface IndexPoint {
  month: string;
  start: number;
  value: number; // 100 = first month
  compared: number; // products priced in both this month and the previous one
  products: ComparedProduct[]; // those products, biggest price change first
}

export interface PersonalIndex {
  points: IndexPoint[];
  comparable: boolean;
  change: number | null; // accumulated since the first month
  lastChange: number | null; // last month vs the month before
}

/**
 * Chained Laspeyres index over months: each month is compared with the previous
 * month that has data, using only products bought in both, weighted by what you
 * bought in the earlier month.
 */
export function personalIndex(ps: Purchase[]): PersonalIndex {
  const byMonth = new Map<string, Map<string, { q: number; spend: number }>>();
  const names = new Map<string, { description: string; unit: string; day: number }>();
  for (const p of ps) {
    const month = byMonth.get(p.month) ?? new Map();
    const entry = month.get(p.key) ?? { q: 0, spend: 0 };
    entry.q += p.quantity;
    entry.spend += p.spend;
    month.set(p.key, entry);
    byMonth.set(p.month, month);
    const known = names.get(p.key);
    if (!known || p.day > known.day) names.set(p.key, { description: p.description, unit: p.unit, day: p.day });
  }

  const months = [...byMonth.keys()].sort();
  const points: IndexPoint[] = [];
  let value = 100;
  months.forEach((m, i) => {
    let compared = 0;
    const products: ComparedProduct[] = [];
    if (i > 0) {
      const prev = byMonth.get(months[i - 1])!;
      const cur = byMonth.get(m)!;
      let num = 0;
      let den = 0;
      for (const [key, before] of prev) {
        const now = cur.get(key);
        if (!now || now.q <= 0 || before.q <= 0) continue;
        num += (now.spend / now.q) * before.q;
        den += before.spend;
        compared += 1;
        const b = before.spend / before.q;
        const n = now.spend / now.q;
        const name = names.get(key)!;
        products.push({ key, description: name.description, unit: name.unit, before: b, now: n, change: n / b - 1 });
      }
      if (den > 0) value *= num / den;
      products.sort((x, y) => Math.abs(y.change) - Math.abs(x.change) || x.description.localeCompare(y.description));
    }
    points.push({ month: m, start: monthStart(m), value, compared, products });
  });

  const comparable = points.some((p) => p.compared > 0);
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return {
    points,
    comparable,
    change: comparable ? last.value / 100 - 1 : null,
    lastChange: prev && last.compared > 0 ? last.value / prev.value - 1 : null,
  };
}

// ---------------------------------------------------------------- official IPCA

export function nextMonth(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return monthKey(Date.UTC(y, m, 1));
}

export interface OfficialPoint {
  month: string;
  start: number;
  value: number; // 100 = `firstMonth`, same base as the personal index
}

/**
 * The official IPCA chained from the same base month as the personal index.
 * IPCA for month m is the change from m-1 to m, so it lines up with how the personal
 * index moves from one month to the next. Stops at the first month not yet published.
 */
export function officialIndex(firstMonth: string, lastMonth: string, months: OfficialMonth[]): OfficialPoint[] {
  const pct = new Map(months.map((m) => [m.month, m.pct]));
  const out: OfficialPoint[] = [{ month: firstMonth, start: monthStart(firstMonth), value: 100 }];
  let value = 100;
  for (let m = nextMonth(firstMonth); m <= lastMonth; m = nextMonth(m)) {
    const p = pct.get(m);
    if (p === undefined) break;
    value *= 1 + p / 100;
    out.push({ month: m, start: monthStart(m), value });
  }
  return out;
}

export interface Comparison {
  end: string; // last month both are known
  isLatest: boolean; // end is the latest month of the personal index
  personal: number;
  official: number;
}

/** Personal vs official change over the same months: up to the latest month both are known. */
export function compareWithOfficial(personal: PersonalIndex, official: OfficialPoint[]): Comparison | null {
  if (!personal.comparable) return null;
  const off = new Map(official.map((p) => [p.month, p.value]));
  const points = personal.points;
  for (let i = points.length - 1; i > 0; i--) {
    const o = off.get(points[i].month);
    if (o === undefined) continue;
    return {
      end: points[i].month,
      isLatest: i === points.length - 1,
      personal: points[i].value / 100 - 1,
      official: o / 100 - 1,
    };
  }
  return null;
}
