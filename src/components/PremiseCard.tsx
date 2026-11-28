"use client";

import { useState } from "react";
import type { PremiseResult } from "@/lib/evaluate";
import { formatValue } from "@/lib/premise";
import { EvidenceList } from "./EvidenceList";
import { STATUS_STYLE, StatusBadge, fmtTime } from "./ui";

/**
 * Value-vs-threshold meter. The scale is centred on the threshold; the shaded strip is the
 * STRAINED band on the satisfied side; the far side of the threshold is the BROKEN zone.
 */
function Meter({ r }: { r: PremiseResult }) {
  if (r.value == null || r.unit === "bool") return null;
  const span = Math.max(r.band * 3, Math.abs(r.value - r.threshold) * 1.25, Math.abs(r.threshold) * 0.05, 1e-9);
  const lo = r.threshold - span;
  const hi = r.threshold + span;
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100));
  const t = pos(r.threshold);
  const satisfiedRight = r.comparator === ">";
  const bandEdge = pos(satisfiedRight ? r.threshold + r.band : r.threshold - r.band);
  const v = pos(r.value);
  const dot = STATUS_STYLE[r.status].dot;
  return (
    <div className="mt-3" aria-hidden>
      <div className="relative h-2 rounded-full bg-panel-2">
        {/* broken side */}
        <div
          className="absolute inset-y-0 rounded-full bg-broken/20"
          style={satisfiedRight ? { left: 0, width: `${t}%` } : { left: `${t}%`, right: 0 }}
        />
        {/* strained band */}
        <div
          className="absolute inset-y-0 bg-strained/30"
          style={satisfiedRight ? { left: `${t}%`, width: `${bandEdge - t}%` } : { left: `${bandEdge}%`, width: `${t - bandEdge}%` }}
        />
        <div className="absolute -inset-y-1 w-px bg-text/70" style={{ left: `${t}%` }} />
        <div className={`absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-bg ${dot}`} style={{ left: `${v}%` }} />
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-faint">
        <span>{satisfiedRight ? "breaks" : "holds"}</span>
        <span>threshold {formatValue(r.threshold, r.unit)}</span>
        <span>{satisfiedRight ? "holds" : "breaks"}</span>
      </div>
    </div>
  );
}

export function PremiseCard({ r, index }: { r: PremiseResult; index: number }) {
  const [open, setOpen] = useState(index === 0);
  const s = STATUS_STYLE[r.status];
  return (
    <article className={`rounded-xl border border-line bg-panel ring-1 ring-transparent transition hover:border-line-strong`}>
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[11px] text-faint">PREMISE {index + 1}</p>
            <h3 className="mt-0.5 text-base font-semibold leading-snug text-text">&ldquo;{r.premise.label}&rdquo;</h3>
            <p className="mt-1 font-mono text-xs text-muted">{r.description}</p>
          </div>
          <StatusBadge status={r.status} />
        </div>

        {r.error ? (
          <p className="mt-4 rounded-md border border-line bg-bg/60 px-3 py-2 text-sm text-muted">
            <span className="font-semibold text-na">Couldn&apos;t evaluate:</span> {r.error.message}
          </p>
        ) : (
          <>
            <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className={`tabular text-3xl font-semibold tracking-tight ${s.text}`}>{formatValue(r.value, r.unit)}</span>
              <span className="tabular text-sm text-muted">
                needs {r.comparator} {formatValue(r.threshold, r.unit)}
                {r.unit !== "bool" && <> · strained within ±{formatValue(r.band, r.unit === "pp" ? "index" : r.unit)}</>}
              </span>
            </div>
            <Meter r={r} />
            <p className="mt-3 break-words font-mono text-[11px] leading-relaxed text-faint">{r.formula}</p>
            <p className="mt-1 text-[11px] text-faint">Data as of {fmtTime(r.dataTimestamp)}{r.replayable ? "" : " · live only (no CMC history for this metric)"}</p>
          </>
        )}
        {r.premise.rationale && <p className="mt-3 text-xs text-muted">{r.premise.rationale}</p>}
      </div>

      {r.evidence.length > 0 && (
        <div className="border-t border-line">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-muted hover:text-text sm:px-5"
            aria-expanded={open}
          >
            <span>
              Evidence · {r.evidence.length} CMC {r.evidence.length === 1 ? "call" : "calls"} ·{" "}
              <span className="font-mono">{[...new Set(r.evidence.map((e) => e.endpoint))].join(", ")}</span>
            </span>
            <span className={`transition-transform ${open ? "rotate-90" : ""}`} aria-hidden>
              ▸
            </span>
          </button>
          {open && (
            <div className="px-4 pb-4 sm:px-5">
              <EvidenceList items={r.evidence} />
            </div>
          )}
        </div>
      )}
    </article>
  );
}
