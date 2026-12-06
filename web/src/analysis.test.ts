import { describe, expect, it } from "vitest";
import {
  compareWithOfficial,
  officialIndex,
  applyFilters,
  dayOf,
  personalIndex,
  productSummaries,
  purchases,
  spendingByStore,
  spendingOverTime,
} from "./analysis";
import type { Data, Item, Receipt } from "./types";

const store = (cnpj: string, name: string) => ({
  cnpj, name, trade_name: null, street: null, number: null,
  district: null, city: "Indaiatuba", state: "SP", zip_code: null,
});

const receipt = (key: string, iso: string, cnpj: string, total: number): Receipt => ({
  access_key: key, number: "1", issued_at: iso, store_cnpj: cnpj, total, item_count: 1,
});

const item = (key: string, code: string, quantity: number, total: number, extra: Partial<Item> = {}): Item => ({
  access_key: key, number: 1, code, description: `PRODUTO ${code}`, ean: null, unit: "Un",
  quantity, unit_price: total / quantity, discount: 0, total, ...extra,
});

function data(): Data {
  return {
    stores: [store("A", "Mercado A"), store("B", "Mercado B")],
    receipts: [
      receipt("r1", "2026-10-05T10:00:00-03:00", "A", 30),
      receipt("r2", "2026-11-05T10:00:00-03:00", "A", 33),
      receipt("r3", "2026-11-20T23:30:00-03:00", "B", 50),
    ],
    items: [
      // milk: 10 -> 11 (+10%), bought twice each month at store A
      item("r1", "milk", 2, 20),
      item("r1", "bread", 1, 10),
      item("r2", "milk", 2, 22),
      item("r2", "bread", 1, 11),
      // only in November, at another store: not comparable
      item("r3", "coffee", 1, 50),
    ],
  };
}

describe("dayOf", () => {
  it("keeps the local calendar day even late at night", () => {
    expect(dayOf("2026-11-20T23:30:00-03:00")).toBe(Date.UTC(2026, 10, 20));
  });
});

describe("personalIndex", () => {
  it("chains months using products bought in both", () => {
    const idx = personalIndex(purchases(data()));
    expect(idx.points.map((p) => p.month)).toEqual(["2026-10", "2026-11"]);
    expect(idx.points[1].compared).toBe(2);
    // both products went up exactly 10%
    expect(idx.change).toBeCloseTo(0.1, 10);
    expect(idx.lastChange).toBeCloseTo(0.1, 10);
  });

  it("weights by what was bought in the earlier month", () => {
    const d = data();
    d.items = [
      item("r1", "milk", 1, 10), item("r1", "tv", 1, 90),
      item("r2", "milk", 1, 20), item("r2", "tv", 1, 90),
    ];
    // milk doubled but was 10% of spending -> +10%
    const idx = personalIndex(purchases(d));
    expect(idx.change).toBeCloseTo(0.1, 10);
    // the card names the products compared, biggest price change first
    expect(idx.points[1].products.map((p) => [p.description, p.before, p.now, p.change])).toEqual([
      ["PRODUTO milk", 10, 20, 1],
      ["PRODUTO tv", 90, 90, 0],
    ]);
    expect(idx.points[0].products).toEqual([]);
  });

  it("is not comparable with a single month", () => {
    const d = data();
    d.receipts = d.receipts.slice(1);
    const idx = personalIndex(purchases(d));
    expect(idx.comparable).toBe(false);
    expect(idx.change).toBeNull();
  });

  it("matches products across stores by barcode", () => {
    const d = data();
    d.items = [
      item("r1", "a-code", 1, 10, { ean: "789" }),
      item("r3", "b-code", 1, 12, { ean: "789" }),
    ];
    expect(personalIndex(purchases(d)).change).toBeCloseTo(0.2, 10);
  });
});

describe("spendingOverTime", () => {
  it("picks weekly buckets for a 46-day span and keeps empty weeks", () => {
    const { granularity, buckets } = spendingOverTime(data().receipts);
    expect(granularity).toBe("week");
    expect(buckets[0].start).toBe(Date.UTC(2026, 9, 5)); // 05/10/2026 is a Monday
    expect(buckets[1].start).toBe(Date.UTC(2026, 9, 12));
    expect(buckets.reduce((s, b) => s + b.value, 0)).toBe(113);
    expect(buckets.some((b) => b.value === 0)).toBe(true);
  });

  it("uses days for a short span", () => {
    const { granularity, buckets } = spendingOverTime(data().receipts.slice(1, 2));
    expect(granularity).toBe("day");
    expect(buckets).toHaveLength(1);
  });
});

describe("filters and summaries", () => {
  it("filters by store and period", () => {
    const d = data();
    expect(applyFilters(d, { period: "all", store: "B" }, Date.UTC(2026, 11, 1)).items).toHaveLength(1);
    expect(applyFilters(d, { period: "30d", store: "all" }, Date.UTC(2026, 11, 1)).receipts).toHaveLength(2);
  });

  it("summarizes spending by store and product price changes", () => {
    const d = data();
    expect(spendingByStore(d).map((s) => [s.store.name, s.value])).toEqual([
      ["Mercado A", 63],
      ["Mercado B", 50],
    ]);
    const milk = productSummaries(purchases(d)).find((p) => p.key === "A:milk")!;
    expect(milk.first.unitPrice).toBe(10);
    expect(milk.last.unitPrice).toBe(11);
    expect(milk.change).toBeCloseTo(0.1, 10);
    expect(milk.timesBought).toBe(2);
  });

  it("counts a product listed on several lines of one receipt as one purchase", () => {
    const d = data();
    d.items.push(item("r1", "milk", 1, 10));
    const milk = productSummaries(purchases(d)).find((p) => p.key === "A:milk")!;
    expect(milk.purchases).toHaveLength(3);
    expect(milk.timesBought).toBe(2);
  });
});

describe("official IPCA", () => {
  const months = [
    { month: "2026-10", pct: 0.5 },
    { month: "2026-11", pct: 1 },
    { month: "2026-09", pct: 9 }, // before the base month: ignored
  ];

  it("chains from the personal base month and stops at unpublished months", () => {
    const pts = officialIndex("2026-09", "2026-12", months);
    expect(pts.map((p) => p.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(pts[0].value).toBe(100);
    expect(pts[2].value).toBeCloseTo(100 * 1.005 * 1.01, 10);
  });

  it("compares over the same months", () => {
    const personal = personalIndex(purchases(data())); // Oct -> Nov: +10%
    const cmp = compareWithOfficial(personal, officialIndex("2026-10", "2026-11", months))!;
    expect(cmp.end).toBe("2026-11");
    expect(cmp.isLatest).toBe(true);
    expect(cmp.personal).toBeCloseTo(0.1, 10);
    expect(cmp.official).toBeCloseTo(0.01, 10);
  });

  it("has no comparison until a month after the base is published", () => {
    const personal = personalIndex(purchases(data()));
    const onlyBase = officialIndex("2026-10", "2026-11", []);
    expect(compareWithOfficial(personal, onlyBase)).toBeNull();
  });
});
