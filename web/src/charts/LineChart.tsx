import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTapOutside } from "../ui";
import { clampX, niceTicks, useWidth } from "./scale";

export interface Series {
  id: string;
  label: string;
  color: string; // a CSS value, e.g. var(--series-1)
  points: { t: number; v: number }[];
}

interface Props {
  series: Series[];
  format: (n: number) => string;
  tickFormat: (n: number) => string;
  xFormat: (t: number) => string;
  ariaLabel: string;
  height?: number;
  reference?: number; // a horizontal reference line, e.g. 100 for an index
  area?: boolean; // wash under a single series
}

const M = { top: 16, right: 72, bottom: 28, left: 64 };

/** Lines over time with a snapping crosshair; the tooltip lists every series at that date. */
export function LineChart({
  series, format, tickFormat, xFormat, ariaLabel, height = 240, reference, area,
}: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  useTapOutside(ref, active !== null, () => setActive(null));

  const ts = [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b);
  const values = series.flatMap((s) => s.points.map((p) => p.v));
  if (reference !== undefined) values.push(reference);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const pad = lo === hi ? Math.abs(lo) * 0.1 || 1 : (hi - lo) * 0.15;
  const ticks = niceTicks(Math.max(0, lo - pad), hi + pad);
  lo = ticks[0];
  hi = ticks[ticks.length - 1];

  const plotW = Math.max(0, width - M.left - M.right);
  const plotH = height - M.top - M.bottom;
  const t0 = ts[0];
  const t1 = ts[ts.length - 1];
  const x = (t: number) => (t1 === t0 ? M.left + plotW / 2 : M.left + ((t - t0) / (t1 - t0)) * plotW);
  const y = (v: number) => M.top + plotH - ((v - lo) / (hi - lo)) * plotH;

  const maxXTicks = Math.max(1, Math.floor(plotW / 72));
  const xTickEvery = Math.max(1, Math.ceil(ts.length / maxXTicks));
  const showMarkers = series.every((s) => s.points.length <= 40);

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    // the hit area starts 8px left of the plot
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left + M.left - 8;
    let best = 0;
    ts.forEach((t, i) => {
      if (Math.abs(x(t) - px) < Math.abs(x(ts[best]) - px)) best = i;
    });
    setActive(best);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight") setActive((a) => Math.min(ts.length - 1, (a ?? -1) + 1));
    if (e.key === "ArrowLeft") setActive((a) => Math.max(0, (a ?? ts.length) - 1));
  };

  const at = active === null ? null : ts[active];
  const single = series.length === 1 ? series[0] : null;

  // End labels for up to 4 series; a label that would overlap one already placed is
  // left to the legend and tooltip rather than nudged away from its line.
  const endLabels: { id: string; x: number; y: number; text: string }[] = [];
  if (series.length <= 4) {
    const ends = series
      .map((s) => {
        const last = [...s.points].sort((a, b) => a.t - b.t)[s.points.length - 1];
        return last && { id: s.id, x: x(last.t) + 10, y: y(last.v), text: format(last.v) };
      })
      .filter((e): e is NonNullable<typeof e> => Boolean(e));
    for (const e of ends) {
      if (endLabels.every((p) => Math.abs(p.x - e.x) > 64 || Math.abs(p.y - e.y) >= 14)) endLabels.push(e);
    }
  }

  return (
    <div className="chart" ref={ref}>
      {series.length >= 2 && (
        <ul className="legend">
          {series.map((s) => (
            <li key={s.id}>
              <span className="key-line" style={{ background: s.color }} />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {width > 0 && ts.length > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
              <text className="tick" x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {tickFormat(t)}
              </text>
            </g>
          ))}
          {reference !== undefined && (
            <line className="baseline" x1={M.left} x2={width - M.right} y1={y(reference)} y2={y(reference)} />
          )}
          {ts.map((t, i) =>
            i % xTickEvery === 0 ? (
              <text key={t} className="tick" x={x(t)} y={height - M.bottom + 18} textAnchor="middle">
                {xFormat(t)}
              </text>
            ) : null,
          )}
          {at !== null && <line className="crosshair" x1={x(at)} x2={x(at)} y1={M.top} y2={M.top + plotH} />}
          {series.map((s) => {
            const pts = [...s.points].sort((a, b) => a.t - b.t);
            const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t)},${y(p.v)}`).join("");
            return (
              <g key={s.id}>
                {area && single && pts.length > 1 && (
                  <path
                    d={`${line}L${x(pts[pts.length - 1].t)},${y(lo)}L${x(pts[0].t)},${y(lo)}Z`}
                    fill={s.color}
                    opacity={0.1}
                  />
                )}
                {pts.length > 1 && <path className="line" d={line} stroke={s.color} />}
                {pts.map((p) =>
                  showMarkers || p === pts[pts.length - 1] || p.t === at ? (
                    <circle key={p.t} className="marker" cx={x(p.t)} cy={y(p.v)} r={p.t === at ? 5.5 : 4} fill={s.color} />
                  ) : null,
                )}
              </g>
            );
          })}
          {endLabels.map((l) => (
            <text key={l.id} className="value-label" x={l.x} y={l.y} dy="0.32em">
              {l.text}
            </text>
          ))}
          <rect
            className="hit"
            x={M.left - 8}
            y={M.top}
            width={plotW + 16}
            height={plotH}
            tabIndex={0}
            aria-label={`${ariaLabel}. Use as setas para navegar pelas datas.`}
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
            onFocus={() => setActive((a) => a ?? ts.length - 1)}
            onBlur={() => setActive(null)}
            onKeyDown={onKey}
          />
        </svg>
      )}
      {at !== null && (
        <div className="tooltip" style={{ left: clampX(x(at), width), top: M.top + (series.length >= 2 ? 28 : 0) }}>
          <span className="muted">{xFormat(at)}</span>
          {series.map((s) => {
            const p = s.points.find((q) => q.t === at);
            return p ? (
              <span key={s.id} className="tooltip-row">
                <span className="key-line" style={{ background: s.color }} />
                <strong>{format(p.v)}</strong>
                {series.length > 1 && <span>{s.label}</span>}
              </span>
            ) : null;
          })}
        </div>
      )}
    </div>
  );
}
