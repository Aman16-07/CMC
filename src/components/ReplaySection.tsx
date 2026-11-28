"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReplayResult } from "@/lib/evaluate";
import type { PremiseStatus, ThesisVerdict } from "@/lib/evaluator";
import { formatValue, type Thesis } from "@/lib/premise";
import { EvidenceList } from "./EvidenceList";
import { ErrorBox, Spinner } from "./ui";

const COLOR: Record<PremiseStatus | ThesisVerdict, string> = {
  INTACT: "var(--intact)",
  STRAINED: "var(--strained)",
  BROKEN: "var(--broken)",
  UNAVAILABLE: "var(--line)",
  UNKNOWN: "var(--line)",
};
const GLYPH: Record<string, string> = { INTACT: "✓", STRAINED: "!", BROKEN: "✕", UNAVAILABLE: "–", UNKNOWN: "–" };

const PRICE_H = 170;
const ROW_H = 18;
const ROW_LABEL_H = 20;
const ROW_GAP = 10;
const PAD_L = 8;
const PAD_R = 56; // y-axis labels on the right
const AXIS_H = 22;

function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min === max) return [min];
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Number(v.toPrecision(10)));
  return out;
}

function fmtPrice(v: number): string {
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  return `$${v.toPrecision(3)}`;
}

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function ReplaySection({ thesis, presetSlug }: { thesis: Thesis; presetSlug: string | null }) {
  const [data, setData] = useState<ReplayResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/replay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(presetSlug ? { preset: presetSlug, days: 90 } : { thesis, days: 90 }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
      setData(json);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-xl border border-line bg-panel" aria-labelledby="replay-heading">
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
        <div>
          <h3 id="replay-heading" className="font-semibold">
            Replay: would this thesis have held?
          </h3>
          <p className="mt-0.5 text-sm text-muted">
            The same rules, re-run at each of the last 90 days on CMC historical data.
          </p>
        </div>
        {!data && (
          <button
            type="button"
            onClick={run}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-4 py-2 text-sm font-semibold text-accent hover:bg-accent/20 disabled:opacity-50"
          >
            {loading && <Spinner />} {loading ? "Replaying 90 days…" : "Replay last 90 days"}
          </button>
        )}
      </div>
      {error && (
        <div className="px-4 pb-4 sm:px-5">
          <ErrorBox title="Replay failed" message={error} />
        </div>
      )}
      {data && <ReplayChart data={data} />}
    </section>
  );
}

function ReplayChart({ data }: { data: ReplayResult }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(300, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = data.days.length;
  const plotW = width - PAD_L - PAD_R;
  const x = (i: number) => PAD_L + (n <= 1 ? 0 : (i / (n - 1)) * plotW);
  const cellW = plotW / n;

  const prices = data.price.filter((p): p is number => p != null);
  const pMin = Math.min(...prices);
  const pMax = Math.max(...prices);
  const pad = (pMax - pMin) * 0.08 || pMax * 0.05 || 1;
  const yMin = pMin - pad;
  const yMax = pMax + pad;
  const y = (v: number) => 8 + (1 - (v - yMin) / (yMax - yMin)) * (PRICE_H - 16);
  const ticks = prices.length ? niceTicks(yMin, yMax, 3) : [];

  const path = useMemo(() => {
    let d = "";
    data.price.forEach((p, i) => {
      if (p == null) return;
      d += `${d && data.price[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(p).toFixed(1)}`;
    });
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, width]);

  const rows = [
    ...data.premises.map((p, i) => ({ key: p.premise.id, title: `${i + 1} · ${p.premise.label}`, statuses: p.statuses as string[], p })),
    { key: "verdict", title: "Thesis verdict (replayable premises)", statuses: data.verdicts as string[], p: null },
  ];
  const rowsTop = PRICE_H + AXIS_H + 12;
  const rowY = (r: number) => rowsTop + r * (ROW_LABEL_H + ROW_H + ROW_GAP);
  const height = rowY(rows.length) + 4;

  const monthTicks = data.days
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => d.endsWith("-01"))
    .filter(({ i }) => i > 4 && i < n - 6);

  const brokenMarkers = data.premises
    .map((p, r) => ({ r, day: p.firstBrokenDay, i: p.firstBrokenDay ? data.days.indexOf(p.firstBrokenDay) : -1 }))
    .filter((m) => m.i > 0); // day 0 = already broken when the window starts

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = Math.round(((px - PAD_L) / plotW) * (n - 1));
    setHover(i >= 0 && i < n ? i : null);
  }

  const h = hover;
  const priceChange = prices.length > 1 ? ((prices[prices.length - 1] / prices[0] - 1) * 100).toFixed(1) : null;

  return (
    <div className="border-t border-line" data-replay-ready>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 text-xs sm:px-5">
        <p className="text-muted">
          <span className="font-semibold text-text">{data.thesis.asset} price (USD)</span> {shortDate(data.days[0])} – {shortDate(data.days[n - 1])}
          {priceChange && <span className="tabular"> · {Number(priceChange) >= 0 ? "+" : ""}{priceChange}%</span>}
          {data.sample && <span className="ml-2 rounded bg-strained/15 px-1.5 py-0.5 font-mono text-[10px] text-strained">sample</span>}
        </p>
        <ul className="flex flex-wrap gap-3 text-muted" aria-label="Legend">
          {(["INTACT", "STRAINED", "BROKEN", "UNAVAILABLE"] as const).map((s) => (
            <li key={s} className="flex items-center gap-1.5">
              <svg width="14" height="10" aria-hidden>
                <rect width="14" height="10" rx="2" fill={COLOR[s]} />
                {s === "BROKEN" && <rect width="14" height="10" rx="2" fill="url(#hatch)" />}
              </svg>
              <span className="font-mono text-[10px]">{GLYPH[s]}</span> {s === "UNAVAILABLE" ? "No data / live only" : s.toLowerCase()}
            </li>
          ))}
        </ul>
      </div>

      <div ref={wrap} className="relative px-1 pb-2 pt-2 sm:px-3">
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${data.thesis.asset} price and premise status over ${n} days`}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          className="block touch-none select-none"
        >
          <defs>
            <pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="5" stroke="rgba(0,0,0,0.45)" strokeWidth="1.6" />
            </pattern>
          </defs>

          {/* price chart */}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD_L} x2={PAD_L + plotW} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
              <text x={PAD_L + plotW + 6} y={y(t) + 3} fontSize="10" fill="var(--faint)" className="tabular font-mono">
                {fmtPrice(t)}
              </text>
            </g>
          ))}
          {brokenMarkers.map((m) => (
            <line key={`bm${m.r}`} x1={x(m.i)} x2={x(m.i)} y1={4} y2={rowY(m.r) + ROW_LABEL_H + ROW_H} stroke="var(--broken)" strokeOpacity="0.55" strokeWidth="1" strokeDasharray="3 3" />
          ))}
          <path d={path} fill="none" stroke="var(--text)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {monthTicks.map(({ d, i }) => (
            <text key={d} x={x(i)} y={PRICE_H + 14} fontSize="10" fill="var(--faint)" className="font-mono">
              {shortDate(d)}
            </text>
          ))}
          <line x1={PAD_L} x2={PAD_L + plotW} y1={PRICE_H} y2={PRICE_H} stroke="var(--line-strong)" />

          {/* status rows */}
          {rows.map((row, r) => {
            const top = rowY(r);
            const fb = row.p?.firstBrokenDay;
            const narrow = width < 560;
            const note = row.p
              ? row.p.error
                ? row.p.replayable
                  ? narrow ? "no history" : `no history: ${row.p.error.message}`
                  : narrow ? "live only" : "live only: CMC has no history for this metric"
                : fb
                  ? fb === data.days[0]
                    ? narrow ? "broken from start" : "already broken when the window starts"
                    : `first broke ${shortDate(fb)}`
                  : narrow ? "never broke" : "never broke in 90 days"
              : "";
            return (
              <g key={row.key}>
                <text x={PAD_L} y={top + 13} fontSize="11.5" fill={row.p ? "var(--text)" : "var(--muted)"} fontWeight={row.p ? 500 : 600}>
                  {width < 560 && row.title.length > 30 ? row.title.slice(0, 28) + "…" : row.title}
                  <tspan fill={fb ? "var(--broken)" : "var(--faint)"} fontSize="10.5" className="font-mono">
                    {note ? `  ${note}` : ""}
                  </tspan>
                </text>
                {row.statuses.map((s, i) => (
                  <g key={i}>
                    <rect
                      x={PAD_L + i * cellW + 0.5}
                      y={top + ROW_LABEL_H}
                      width={Math.max(cellW - 1, 0.5)}
                      height={ROW_H}
                      rx={cellW > 6 ? 2 : 0}
                      fill={COLOR[s as PremiseStatus]}
                      opacity={s === "UNAVAILABLE" || s === "UNKNOWN" ? 0.6 : 0.9}
                    />
                    {s === "BROKEN" && (
                      <rect x={PAD_L + i * cellW + 0.5} y={top + ROW_LABEL_H} width={Math.max(cellW - 1, 0.5)} height={ROW_H} fill="url(#hatch)" />
                    )}
                  </g>
                ))}
                {row.p && fb && fb !== data.days[0] && (
                  <text x={x(data.days.indexOf(fb))} y={top + ROW_LABEL_H + ROW_H / 2 + 4} fontSize="11" textAnchor="middle" fill="#0a0c10" fontWeight="700">
                    ✕
                  </text>
                )}
              </g>
            );
          })}

          {/* crosshair */}
          {h != null && (
            <g pointerEvents="none">
              <line x1={x(h)} x2={x(h)} y1={4} y2={height - 4} stroke="var(--accent)" strokeWidth="1" />
              {data.price[h] != null && <circle cx={x(h)} cy={y(data.price[h]!)} r="4.5" fill="var(--text)" stroke="var(--panel)" strokeWidth="2" />}
            </g>
          )}
        </svg>

        {h != null && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-64 rounded-lg border border-line-strong bg-bg/95 p-3 text-xs shadow-xl backdrop-blur"
            style={{ left: Math.min(Math.max(x(h) - 128, 4), width - 260) }}
          >
            <p className="font-mono text-[11px] text-faint">{data.days[h]}</p>
            <p className="tabular mt-0.5 font-semibold">{data.price[h] != null ? fmtPrice(data.price[h]!) : "n/a"}</p>
            <ul className="mt-2 space-y-1">
              {data.premises.map((p) => (
                <li key={p.premise.id} className="flex items-start justify-between gap-2">
                  <span className="text-muted">{p.premise.label}</span>
                  <span className="tabular shrink-0 font-mono" style={{ color: COLOR[p.statuses[h]] === "var(--line)" ? "var(--faint)" : COLOR[p.statuses[h]] }}>
                    {GLYPH[p.statuses[h]]} {p.values[h] != null ? formatValue(p.values[h], p.unit) : "–"}
                  </span>
                </li>
              ))}
              <li className="flex justify-between gap-2 border-t border-line pt-1">
                <span className="font-medium text-text">Thesis</span>
                <span className="font-mono" style={{ color: COLOR[data.verdicts[h]] === "var(--line)" ? "var(--faint)" : COLOR[data.verdicts[h]] }}>
                  {GLYPH[data.verdicts[h]]} {data.verdicts[h].toLowerCase()}
                </span>
              </li>
            </ul>
          </div>
        )}
      </div>

      <div className="grid gap-2 border-t border-line px-4 py-3 sm:px-5">
        <details className="group">
          <summary className="text-xs font-medium text-muted hover:text-text">▸ View as table</summary>
          <div className="mt-2 max-h-80 overflow-auto rounded-md border border-line">
            <table className="tabular w-full text-left font-mono text-[11px]">
              <thead className="sticky top-0 bg-panel-2 text-faint">
                <tr>
                  <th className="px-2 py-1.5">Day</th>
                  <th className="px-2 py-1.5">Price</th>
                  {data.premises.map((p, i) => (
                    <th key={p.premise.id} className="px-2 py-1.5" title={p.description}>
                      P{i + 1}
                    </th>
                  ))}
                  <th className="px-2 py-1.5">Thesis</th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((d, i) => (
                  <tr key={d} className="border-t border-line">
                    <td className="px-2 py-1 text-muted">{d}</td>
                    <td className="px-2 py-1">{data.price[i] != null ? fmtPrice(data.price[i]!) : "–"}</td>
                    {data.premises.map((p) => (
                      <td key={p.premise.id} className="px-2 py-1">
                        {p.values[i] != null ? `${formatValue(p.values[i], p.unit)} ${GLYPH[p.statuses[i]]}` : "–"}
                      </td>
                    ))}
                    <td className="px-2 py-1">{data.verdicts[i]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details className="group">
          <summary className="text-xs font-medium text-muted hover:text-text">▸ Historical CMC calls behind this replay</summary>
          <div className="mt-2">
            <EvidenceList items={[...(data.priceEvidence ? [data.priceEvidence] : []), ...data.premises.flatMap((p) => p.evidence)]} />
          </div>
        </details>
      </div>
    </div>
  );
}
