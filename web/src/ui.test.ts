import { describe, expect, it } from "vitest";
import { productName, storeName, unitLabel, unitPrice } from "./ui";
import type { Store } from "./types";

const store = (name: string, trade_name: string | null = null): Store => ({
  cnpj: "1", name, trade_name, street: null, number: null, district: null, city: null, state: null, zip_code: null,
});

describe("names", () => {
  it("makes SEFAZ product descriptions readable, keeping sizes", () => {
    expect(productName("BANANA NANICA kg")).toBe("Banana Nanica kg");
    expect(productName("SUCO AURORA 1,5L UVA")).toBe("Suco Aurora 1,5L Uva");
    expect(productName("WHEY HD SAC 900G CHO")).toBe("Whey Hd Sac 900g Cho");
    expect(productName("BEB MONST 473ML ULT")).toBe("Beb Monst 473ml Ult");
    expect(productName("PEITO FR KG S OSSO")).toBe("Peito Fr kg s Osso");
  });

  it("drops legal suffixes from store names", () => {
    expect(storeName(store("SENDAS DISTRIBUIDORA S/A"))).toBe("Sendas Distribuidora");
    expect(storeName(store("SUMERBOL SUPERMERCADOS LTDA"))).toBe("Sumerbol Supermercados");
    expect(storeName(store("X LTDA", "Assaí Atacadista"))).toBe("Assaí Atacadista");
  });

  it("spells SEFAZ units", () => {
    expect(unitLabel("GF")).toBe("garrafa");
    expect(unitLabel("KG")).toBe("kg");
    expect(unitLabel("ZZ")).toBe("zz");
    expect(unitPrice(4.98, "KG")).toBe("R$ 4,98/kg");
  });
});
