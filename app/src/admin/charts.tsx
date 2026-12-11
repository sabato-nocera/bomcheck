import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

// Chart colours (reference palette, slots 1 and 2; validated as a pair, light mode).
export const SERIES = [
  { key: 'compliance', label: 'CISA compliance', color: '#257de0' },
  { key: 'completeness', label: 'Information completeness', color: '#f47230' },
] as const;

// Sequential blue ramp for shaded table cells (steps 100, 200, 300, 500, 650).
const RAMP = ['#cce3fd', '#9dc8f7', '#6aabf1', '#2370cd', '#0f4a96'];
const RAMP_TEXT = ['#191919', '#191919', '#191919', '#ffffff', '#ffffff'];

export function shade(share: number | undefined): { background?: string; color?: string } {
  if (share === undefined || !(share > 0)) return {};
  const i = Math.min(RAMP.length - 1, Math.floor(share * RAMP.length - 1e-9));
  return { background: RAMP[i], color: RAMP_TEXT[i] };
}

export function ShadeLegend({ label }: { label: string }) {
  return (
    <div className="legend" aria-hidden="true">
      <span>{label}:</span>
      {RAMP.map((c, i) => (
        <span key={c} className="legend-item">
          <span style={{ display: 'inline-block', width: 18, height: 12, background: c, borderRadius: 2 }} />
          {i * 20}–{(i + 1) * 20}%
        </span>
      ))}
      <span className="legend-item">
        <span style={{ display: 'inline-block', width: 18, height: 12, border: '1px solid var(--border)', borderRadius: 2 }} /> none
      </span>
    </div>
  );
}

export function SeriesLegend() {
  return (
    <div className="legend">
      {SERIES.map((s) => (
        <span key={s.key} className="legend-item">
          <svg width="18" height="10" aria-hidden="true">
            <line x1="1" y1="5" x2="17" y2="5" stroke={s.color} strokeWidth="2" strokeLinecap="round" />
          </svg>
          {s.label}
        </span>
      ))}
    </div>
  );
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.max(200, Math.floor(w)));
    });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export interface TimelinePoint {
  t: number;
  compliance: number;
  completeness: number;
  compliant: boolean;
  by: string;
  note: string;
}

const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const fmtDateTime = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** One small multiple: a group's scores over time, 0–100, shared time domain. */
export function ScoreTimeline({ title, points, domain }: { title: string; points: TimelinePoint[]; domain: [number, number] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const height = 150;
  const m = { top: 10, right: 14, bottom: 22, left: 30 };
  const w = width - m.left - m.right;
  const h = height - m.top - m.bottom;
  const [t0, t1] = domain[1] > domain[0] ? domain : [domain[0] - 3600e3, domain[0] + 3600e3];
  const x = (t: number) => m.left + ((t - t0) / (t1 - t0)) * w;
  const y = (v: number) => m.top + h - (v / 100) * h;

  const nearest = (px: number) => {
    let best = 0;
    let bestD = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(x(p.t) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    setActive(nearest(e.clientX - r.left));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    if (e.key === 'ArrowRight') setActive((a) => Math.min(points.length - 1, (a ?? -1) + 1));
    else if (e.key === 'ArrowLeft') setActive((a) => Math.max(0, (a ?? points.length) - 1));
    else if (e.key === 'Escape') setActive(null);
    else return;
    e.preventDefault();
  };

  const last = points[points.length - 1];
  const a = active !== null ? points[active] : undefined;
  const tipLeft = a ? Math.min(Math.max(x(a.t) + 10, 0), width - 210) : 0;

  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <h3 style={{ marginBottom: 2 }}>{title}</h3>
      <p className="small muted" style={{ margin: '0 0 4px' }}>
        {last
          ? `${points.length} official check(s); latest ${last.compliance.toFixed(1)} / ${last.completeness.toFixed(1)}${last.compliant ? ', compliant' : ''}`
          : 'no official checks yet'}
      </p>
      <div className="chart-wrap" ref={ref}>
        <svg
          className="chart"
          width={width}
          height={height}
          role="img"
          aria-label={`${title}: scores over time. Use the arrow keys to read each check.`}
          tabIndex={0}
          onPointerMove={onMove}
          onPointerLeave={() => setActive(null)}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          {[0, 50, 100].map((v) => (
            <g key={v}>
              <line className="grid" x1={m.left} x2={m.left + w} y1={y(v)} y2={y(v)} />
              <text x={m.left - 6} y={y(v) + 4} textAnchor="end">
                {v}
              </text>
            </g>
          ))}
          <text x={m.left} y={height - 6} textAnchor="start">
            {fmtDate(t0)}
          </text>
          <text x={m.left + w} y={height - 6} textAnchor="end">
            {fmtDate(t1)}
          </text>
          {a && <line className="axis" x1={x(a.t)} x2={x(a.t)} y1={m.top} y2={m.top + h} />}
          {SERIES.map((s) => (
            <g key={s.key}>
              {points.length > 1 && (
                <polyline
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={points.map((p) => `${x(p.t)},${y(p[s.key])}`).join(' ')}
                />
              )}
              {points.map((p, i) => (
                <circle key={i} cx={x(p.t)} cy={y(p[s.key])} r={i === active ? 5.5 : 4} fill={s.color} stroke="#ffffff" strokeWidth={2} />
              ))}
            </g>
          ))}
        </svg>
        {a && (
          <div className="chart-tooltip" style={{ left: tipLeft, top: 4 }}>
            {SERIES.map((s) => (
              <div key={s.key}>
                <svg width="14" height="8" aria-hidden="true">
                  <line x1="1" y1="4" x2="13" y2="4" stroke={s.color} strokeWidth="2" strokeLinecap="round" />
                </svg>{' '}
                <strong>{a[s.key].toFixed(1)}</strong> <span className="muted">{s.label}</span>
              </div>
            ))}
            <div className="muted">
              {fmtDateTime(a.t)} · {a.by}
            </div>
            <div className="muted" style={{ maxWidth: 200, whiteSpace: 'normal' }}>
              {a.note}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
