import type { EvidenceItem } from "@/lib/cmc/types";
import { fmtTime } from "./ui";

function qs(params: Record<string, string>): string {
  const entries = Object.entries(params);
  return entries.length ? "?" + entries.map(([k, v]) => `${k}=${v}`).join("&") : "";
}

function fmtEvidenceValue(v: EvidenceItem["value"]): string {
  if (typeof v === "number") return Number.isInteger(v) ? v.toLocaleString("en-US") : v.toLocaleString("en-US", { maximumFractionDigits: 8 });
  return String(v);
}

/** Every number behind a verdict: which endpoint, which params, which JSON field, when. */
export function EvidenceList({ items }: { items: EvidenceItem[] }) {
  if (!items.length) return null;
  return (
    <ol className="space-y-2">
      {items.map((e, i) => (
        <li key={i} className="rounded-md border border-line bg-bg/60">
          <div className="px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="rounded bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent">GET</span>
              <code className="break-all font-mono text-xs text-text">
                {e.endpoint}
                <span className="text-faint">{qs(e.params)}</span>
              </code>
              {e.sample && <span className="rounded bg-strained/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-strained">sample</span>}
              {e.cached && <span className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-muted" title="Served from Premise's 60-300s response cache">cached</span>}
            </div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
              <dt className="text-faint">field</dt>
              <dd className="break-all font-mono text-muted">{e.field}</dd>
              <dt className="text-faint">value</dt>
              <dd className="tabular break-all font-mono text-text">{fmtEvidenceValue(e.value)}</dd>
              <dt className="text-faint">data time</dt>
              <dd className="font-mono text-muted">{fmtTime(e.dataTimestamp)}</dd>
              <dt className="text-faint">response</dt>
              <dd className="font-mono text-muted">
                status.timestamp {fmtTime(e.cmcTimestamp)} · fetched {fmtTime(e.fetchedAt)}
              </dd>
            </dl>
          </div>
          <details className="group border-t border-line">
            <summary className="flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-muted hover:text-text">
              <span className="transition-transform group-open:rotate-90" aria-hidden>
                ▸
              </span>
              Raw response snippet
            </summary>
            <pre className="max-h-72 overflow-auto border-t border-line bg-black/40 px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
              {e.snippet}
            </pre>
          </details>
        </li>
      ))}
    </ol>
  );
}
