import { useState } from "react";
import { useTapOutside } from "../ui";
import { clampX, niceTicks, useWidth } from "./scale";

export interface Column {
  key: string;
  label: string; // x-axis label
  title: string; // tooltip/table label (can be longer)
  value: number;
  detail?: string;
}

interface Props {
  data: Column[];
  format: (n: number) => string;
  tickFormat: (n: number) => string;
  ariaLabel: string;
  height?: number;
}

const M = { top: 24, right: 8, bottom: 28, left: 64 };

/** Single-series columns: ≤24px wide, rounded data end, value on the tallest and the latest column. */
export function ColumnChart({ data, format, tickFormat, ariaLabel, height = 220 }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  useTapOutside(ref, active !== null, () => setActive(null));

  const plotW = Math.max(0, width - M.left - M.right);
  const plotH = height - M.top - M.bottom;
  const max = Math.max(0, ...data.map((d) => d.value));
  const ticks = niceTicks(0, max || 1);
  const top = ticks[ticks.length - 1];
  const y = (v: number) => M.top + plotH - (v / top) * plotH;
  const band = data.length ? plotW / data.length : 0;
  const barW = Math.min(24, band * 0.6);
  const cx = (i: number) => M.left + band * i + band / 2;
  const labelEvery = Math.max(1, Math.ceil((data.length * 52) / Math.max(plotW, 1)));

  // Direct labels: the tallest column, plus the latest when it has room.
  const maxIdx = data.findIndex((d) => d.value === max);
  const lastIdx = data.length - 1;
  const labelled = new Set([maxIdx]);
  if (data[lastIdx]?.value > 0 && Math.abs(lastIdx - maxIdx) * band >= 84) labelled.add(lastIdx);

  const activeCol = active === null ? null : data[active];

  return (
    <div className="chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
              <text className="tick" x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {tickFormat(t)}
              </text>
            </g>
          ))}
          <line className="baseline" x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} />
          {data.map((d, i) => (
            <g key={d.key}>
              {d.value > 0 && (
                <path
                  className={`col${active === i ? " active" : ""}`}
                  d={roundedTop(cx(i) - barW / 2, y(d.value), barW, y(0) - y(d.value), 4)}
                />
              )}
              {i % labelEvery === 0 && (
                <text className="tick" x={cx(i)} y={height - M.bottom + 18} textAnchor="middle">
                  {d.label}
                </text>
              )}
              {d.value > 0 && labelled.has(i) && (
                <text className="value-label" x={cx(i)} y={y(d.value) - 8} textAnchor="middle">
                  {format(d.value)}
                </text>
              )}
              <rect
                className="hit"
                x={M.left + band * i}
                y={M.top}
                width={band}
                height={plotH}
                tabIndex={0}
                aria-label={`${d.title}: ${format(d.value)}`}
                onPointerEnter={() => setActive(i)}
                onPointerDown={() => setActive(i)}
                onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              />
            </g>
          ))}
        </svg>
      )}
      {activeCol && active !== null && (
        <div className="tooltip" style={{ left: clampX(cx(active), width), top: y(activeCol.value) - 10 }}>
          <strong>{format(activeCol.value)}</strong>
          <span>{activeCol.title}</span>
          {activeCol.detail && <span className="muted">{activeCol.detail}</span>}
        </div>
      )}
    </div>
  );
}

/** A column with a rounded top and a square base. */
function roundedTop(x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
