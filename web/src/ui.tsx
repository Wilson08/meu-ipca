import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { money, pct } from "./format";
import type { Store } from "./types";

// ---------------------------------------------------------------- names

/** "SENDAS DISTRIBUIDORA S/A" -> "Sendas Distribuidora S/A"; mixed-case names are kept. */
export function storeName(s: Store): string {
  const raw = s.trade_name || s.name;
  // Legal suffixes say nothing to a shopper: "Sumerbol Supermercados Ltda" -> "Sumerbol Supermercados".
  const name = raw.replace(/[\s,.-]+(LTDA|S\/?A|S\.A\.?|EIRELI|ME|EPP)\.?$/i, "").trim() || raw;
  return name === name.toUpperCase() ? titleCase(name) : name;
}

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s/-])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

/**
 * SEFAZ descriptions are upper case and abbreviated ("SUCO AURORA 1,5L UVA").
 * Words get a capital; sizes stay readable ("900g", "1,5L", "473ml").
 */
export function productName(s: string): string {
  return s
    .trim()
    .split(/\s+/)
    .map((w) => {
      if (/\d/.test(w)) {
        const lower = w.toLowerCase();
        return /^\d+([.,]\d+)?l$/.test(lower) ? lower.slice(0, -1) + "L" : lower;
      }
      const unit = UNIT_WORDS[w.toLowerCase()];
      if (unit) return unit;
      if (w.length <= 1) return w.toLowerCase();
      return w[0].toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ")
    .replace(/^\p{Ll}/u, (c) => c.toUpperCase());
}

const UNIT_WORDS: Record<string, string> = { kg: "kg", g: "g", ml: "ml", l: "L", lt: "L", un: "un" };

const UNITS: Record<string, string> = {
  UN: "un", UND: "un", UNID: "un", KG: "kg", G: "g", L: "L", LT: "L", ML: "ml",
  GF: "garrafa", LA: "lata", PC: "pct", PCT: "pct", PT: "pct", CX: "cx",
  FD: "fardo", SC: "saco", BD: "bandeja", DZ: "dúzia", BJ: "bandeja", PO: "pote", FR: "frasco",
};

/** SEFAZ unit codes in words people use. */
export const unitLabel = (unit: string) => UNITS[unit.toUpperCase()] ?? unit.toLowerCase();
export const unitPrice = (v: number, unit: string) => `${money(v)}/${unitLabel(unit)}`;

// ---------------------------------------------------------------- bits

export type Direction = "up" | "down" | "flat";
export const direction = (change: number): Direction =>
  change > 0.0005 ? "up" : change < -0.0005 ? "down" : "flat";

/** A price change: icon + signed number, so it never relies on color alone. */
export function Delta({ change, size }: { change: number | null; size?: "lg" }) {
  if (change === null) return <span className="delta none">—</span>;
  const dir = direction(change);
  const icon = { up: "▲", down: "▼", flat: "=" }[dir];
  const label = { up: "subiu", down: "caiu", flat: "estável" }[dir];
  return (
    <span className={`delta ${dir}${size ? ` ${size}` : ""}`} title={label}>
      <span aria-hidden="true">{icon}</span>
      <span className="sr-only">{label} </span>
      {pct(change)}
    </span>
  );
}

export function TableView({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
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

/**
 * A bottom sheet on phones, a dialog on wide screens. Opening adds a history entry,
 * so the phone's back gesture closes the sheet instead of leaving the dashboard.
 */
export function Sheet({ title, sub, onClose, children }: {
  title: string; sub?: ReactNode; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pushed = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    if (!pushed.current) {
      history.pushState({ sheet: true }, "");
      pushed.current = true;
    }
    const onPop = () => close.current();
    addEventListener("popstate", onPop);
    document.body.classList.add("no-scroll");
    return () => {
      removeEventListener("popstate", onPop);
      document.body.classList.remove("no-scroll");
    };
  }, []);

  const dismiss = () => history.back(); // -> popstate -> onClose

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss(); // the backdrop
      }}
    >
      <div className="sheet-body">
        <div className="sheet-grip" aria-hidden="true" />
        <header className="sheet-head">
          <div>
            <h2>{title}</h2>
            {sub && <p className="muted">{sub}</p>}
          </div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={dismiss}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  box: "M21 8 12 3 3 8m18 0v8l-9 5m9-13-9 5m0 8-9-5V8m9 13v-8M3 8l9 5",
  receipt: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  close: "M6 6l12 12M18 6 6 18",
  search: "M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zm9 3-4.3-4.3",
  chevron: "M9 6l6 6-6 6",
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Close a chart tooltip when the reader taps anywhere else (touch has no "pointer leave"). */
export function useTapOutside(ref: RefObject<HTMLElement | null>, active: boolean, onOutside: () => void) {
  const cb = useRef(onOutside);
  cb.current = onOutside;
  useEffect(() => {
    if (!active) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) cb.current();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [active, ref]);
}
