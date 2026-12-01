export interface BarRow {
  key: string;
  label: string;
  sub?: string;
  value: number;
}

/** Horizontal bars with the value at the tip; every value is labelled, so no tooltip is needed. */
export function BarList({ rows, format }: { rows: BarRow[]; format: (n: number) => string }) {
  const max = Math.max(...rows.map((r) => r.value), 0) || 1;
  return (
    <ul className="barlist">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="barlist-label">
            <span>{r.label}</span>
            {r.sub && <span className="muted">{r.sub}</span>}
          </div>
          <div className="barlist-track">
            <div className="barlist-bar" style={{ width: `calc((100% - 7rem) * ${r.value / max})` }} />
            <span className="barlist-value">{format(r.value)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
