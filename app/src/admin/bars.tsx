import { useEffect, useRef, useState } from 'react';
import { FIELD_STATES, PASSING_STATES, type StoredSummary } from '@bomcheck/checker/meta';
import { aggregate } from './data';
import { SERIES } from './charts';

/**
 * Horizontal bars: share of required component fields given as asserted values, per component
 * type or category, lowest first (the hardest to document on top). One series, so no legend.
 */
export function CompletenessBars({ summaries, breakdown }: { summaries: StoredSummary[]; breakdown: 'category' | 'type' }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((e) => setWidth(Math.max(320, Math.floor(e[0]?.contentRect.width ?? 600))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);

  const agg = aggregate(summaries, breakdown);
  const rows = [...agg.entries()]
    .map(([key, v]) => {
      let total = 0;
      let asserted = 0;
      let pass = 0;
      for (const counts of v.elements.values()) {
        for (const f of FIELD_STATES) {
          total += counts[f];
          if (f === 'asserted') asserted += counts[f];
          if (PASSING_STATES.has(f)) pass += counts[f];
        }
      }
      return { key, components: v.components, total, asserted, pass, share: total ? asserted / total : 0 };
    })
    .filter((r) => r.total > 0)
    .sort((a, b) => a.share - b.share || a.key.localeCompare(b.key));
  if (rows.length === 0) return null;

  const labelW = 150;
  const valueW = 48;
  const rowH = 30;
  const barH = 18;
  const top = 6;
  const plotW = Math.max(60, width - labelW - valueW);
  const height = top + rows.length * rowH + 22;
  const x = (share: number) => labelW + share * plotW;
  const color = SERIES[0].color;
  const h = hover !== null ? rows[hover] : undefined;

  return (
    <div ref={ref} className="chart-wrap" style={{ margin: '0.5rem 0 1rem' }}>
      <h3>Information completeness by {breakdown === 'type' ? 'component type' : 'category'}</h3>
      <p className="small muted" style={{ marginTop: 0 }}>
        Share of the 8 component-level fields given as asserted values; lowest first. The table below has the counts.
      </p>
      <svg className="chart" width={width} height={height} role="img" aria-label="Information completeness by component type">
        {[0, 0.5, 1].map((v) => (
          <g key={v}>
            <line className="grid" x1={x(v)} x2={x(v)} y1={top} y2={top + rows.length * rowH} />
            <text x={x(v)} y={height - 6} textAnchor="middle">
              {v * 100}%
            </text>
          </g>
        ))}
        {rows.map((r, i) => {
          const y = top + i * rowH + (rowH - barH) / 2;
          const w = Math.max(0, x(r.share) - labelW);
          const rr = Math.min(4, w);
          // Square at the baseline, 4px rounded at the data end.
          const d = w > 0 ? `M${labelW},${y} h${w - rr} a${rr},${rr} 0 0 1 ${rr},${rr} v${barH - 2 * rr} a${rr},${rr} 0 0 1 ${-rr},${rr} h${-(w - rr)} z` : '';
          return (
            <g
              key={r.key}
              tabIndex={0}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              aria-label={`${r.key}: ${Math.round(r.share * 100)}% asserted`}
            >
              <rect x={0} y={top + i * rowH} width={width} height={rowH} fill={hover === i ? '#f3f5f8' : 'transparent'} />
              <text x={labelW - 8} y={y + barH / 2 + 4} textAnchor="end" style={{ fill: 'var(--text)', fontSize: 12 }}>
                {r.key}
              </text>
              {d && <path d={d} fill={color} />}
              <text x={x(r.share) + 6} y={y + barH / 2 + 4} style={{ fill: 'var(--text)', fontSize: 12 }}>
                {Math.round(r.share * 100)}%
              </text>
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <div className="chart-tooltip" style={{ left: Math.min(x(h.share) + 50, width - 220), top: 40 + hover * rowH }}>
          <div>
            <strong>{Math.round(h.share * 100)}%</strong> <span className="muted">asserted ({h.asserted} of {h.total} fields)</span>
          </div>
          <div className="muted">
            {h.key} · {h.components} component(s) · {Math.round((h.pass / h.total) * 100)}% satisfied
          </div>
        </div>
      )}
    </div>
  );
}
