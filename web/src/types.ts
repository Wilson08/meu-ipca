// Shapes returned by the Python server at /api/data (see db.export_data).

export interface Store {
  cnpj: string;
  name: string;
  trade_name: string | null;
  street: string | null;
  number: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
}

export interface Receipt {
  access_key: string;
  number: string | null;
  issued_at: string; // ISO with offset, e.g. 2026-11-28T10:18:00-03:00
  store_cnpj: string;
  total: number;
  item_count: number;
}

export interface Item {
  access_key: string;
  number: number;
  code: string;
  description: string;
  ean: string | null;
  unit: string;
  quantity: number;
  unit_price: number;
  discount: number;
  total: number;
}

export interface OfficialMonth {
  month: string; // YYYY-MM
  pct: number; // monthly change in %, e.g. 0.33
}

export interface OfficialIpca {
  source: string;
  months: OfficialMonth[];
  updated_at: string | null;
  error: string | null;
}

export interface Data {
  stores: Store[];
  receipts: Receipt[];
  items: Item[];
  official_ipca?: OfficialIpca | null;
}
