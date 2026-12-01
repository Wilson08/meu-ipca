const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brlRound = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});
const percent = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const integer = new Intl.NumberFormat("pt-BR");
const quantity = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export const money = (n: number) => brl.format(n);
export const moneyRound = (n: number) => brlRound.format(n);
export const pct = (n: number) => percent.format(n);
export const int = (n: number) => integer.format(n);
export const qty = (n: number) => quantity.format(n);

const pad = (n: number) => String(n).padStart(2, "0");

/** Timestamps are UTC-midnight calendar days (see analysis.dayOf). */
export const dayShort = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}`;
};
export const dayFull = (t: number) => `${dayShort(t)}/${new Date(t).getUTCFullYear()}`;
export const month = (t: number) => {
  const d = new Date(t);
  return `${MONTHS[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`;
};
export const dateTime = (iso: string) => {
  const [date, time] = iso.split("T");
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y} ${time.slice(0, 5)}`;
};

export const plural = (n: number, one: string, many: string) => `${int(n)} ${n === 1 ? one : many}`;
