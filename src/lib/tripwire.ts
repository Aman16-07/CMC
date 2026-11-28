import type { ThesisResult } from "./evaluate";
import { evaluateThesis } from "./evaluate";
import { explain } from "./llm/explain";
import { formatValue } from "./premise";
import type { SavedThesis, Snapshot, SnapshotPremise, Store } from "./store";
import { sendMessage, telegramConfigured } from "./telegram";

/** Tripwires: snapshot every saved thesis, detect premise state changes, alert. */

export function toSnapshotPremises(r: ThesisResult): SnapshotPremise[] {
  return r.premises.map((p) => ({
    id: p.premise.id,
    label: p.premise.label,
    description: p.description,
    status: p.status,
    value: p.value,
    threshold: p.threshold,
    comparator: p.comparator,
    unit: p.unit,
    source: p.evidence[0] ? { endpoint: p.evidence[0].endpoint, field: p.evidence[0].field, dataTimestamp: p.evidence[0].dataTimestamp } : null,
    ...(p.error ? { error: p.error.message } : {}),
  }));
}

export interface PremiseChange {
  current: SnapshotPremise;
  previous: SnapshotPremise;
}

/**
 * Premises whose status changed since the previous snapshot. UNAVAILABLE (a failed fetch)
 * is never treated as a state change, so a transient 429 doesn't page anyone.
 */
export function diffSnapshots(previous: SnapshotPremise[] | null, current: SnapshotPremise[]): PremiseChange[] {
  if (!previous) return [];
  const prev = new Map(previous.map((p) => [p.id, p]));
  const out: PremiseChange[] = [];
  for (const c of current) {
    const p = prev.get(c.id);
    if (!p || c.status === "UNAVAILABLE" || p.status === "UNAVAILABLE") continue;
    if (p.status !== c.status) out.push({ current: c, previous: p });
  }
  return out;
}

function relation(value: number, threshold: number): string {
  return value > threshold ? ">" : value < threshold ? "<" : "=";
}

function fmtUtc(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

/**
 * e.g. SOL thesis: premise 'alts gaining on BTC' BROKEN — BTC dominance 58.2% > 57.0%
 *      (source: /v1/global-metrics/quotes/latest, 2026-12-03 06:00 UTC)
 */
export function formatChangeLine(asset: string, c: SnapshotPremise, takenAt: string): string {
  const metric = c.description.replace(/\s[<>]\s.*$/, "");
  const nums =
    c.value != null && c.unit !== "bool"
      ? `${metric} ${formatValue(c.value, c.unit)} ${relation(c.value, c.threshold)} ${formatValue(c.threshold, c.unit)}`
      : `${metric}: ${formatValue(c.value, c.unit)}`;
  const src = c.source ? ` (source: ${c.source.endpoint}, ${fmtUtc(c.source.dataTimestamp || takenAt)})` : "";
  return `${asset} thesis: premise '${c.label}' ${c.status} — ${nums}${src}`;
}

export function formatAlert(thesis: SavedThesis, snap: Pick<Snapshot, "verdict" | "takenAt">, changes: PremiseChange[], summary: string | null, appUrl?: string): string {
  const lines = changes.map((ch) => `${formatChangeLine(thesis.asset, ch.current, snap.takenAt)} (was ${ch.previous.status})`);
  lines.push("", `Overall: ${snap.verdict}`);
  if (summary) lines.push("", summary);
  if (appUrl) lines.push("", `${appUrl}/thesis/${thesis.id}`);
  return lines.join("\n");
}

export interface SnapshotOutcome {
  thesisId: string;
  verdict: string;
  changes: number;
  alerted: boolean;
  error?: string;
}

export function appUrl(): string | undefined {
  if (process.env.PREMISE_APP_URL) return process.env.PREMISE_APP_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return undefined;
}

/** Evaluate one saved thesis, store a snapshot, alert on changes. */
export async function snapshotThesis(store: Store, thesis: SavedThesis, opts: { notify?: boolean } = {}): Promise<SnapshotOutcome> {
  const result = await evaluateThesis({ asset: thesis.asset, text: thesis.text, premises: thesis.premises });
  const current = toSnapshotPremises(result);
  const previous = await store.latestSnapshot(thesis.id);
  const changes = diffSnapshots(previous?.premises ?? null, current);

  let summary: string | null = null;
  if (changes.length) {
    const changedIds = new Map(changes.map((c) => [c.current.id, c.previous]));
    const s = await explain({
      asset: thesis.asset,
      verdict: result.verdict,
      previousVerdict: previous?.verdict ?? null,
      items: current
        .filter((p) => p.status !== "UNAVAILABLE")
        .map((p) => ({
          label: p.label,
          description: p.description,
          status: p.status,
          value: p.value,
          threshold: p.threshold,
          comparator: p.comparator,
          unit: p.unit,
          previousStatus: changedIds.get(p.id)?.status ?? null,
          previousValue: changedIds.get(p.id)?.value ?? null,
        })),
    });
    summary = s.text;
  }

  let alerted = false;
  let error: string | undefined;
  if (changes.length && thesis.telegramChatId && telegramConfigured() && opts.notify !== false) {
    try {
      await sendMessage(thesis.telegramChatId, formatAlert(thesis, { verdict: result.verdict, takenAt: result.evaluatedAt }, changes, summary, appUrl()));
      alerted = true;
    } catch (e) {
      error = (e as Error).message;
    }
  }

  await store.addSnapshot({
    thesisId: thesis.id,
    takenAt: result.evaluatedAt,
    verdict: result.verdict,
    premises: current,
    summary,
    alerted,
  });
  return { thesisId: thesis.id, verdict: result.verdict, changes: changes.length, alerted, ...(error ? { error } : {}) };
}

export async function snapshotAll(store: Store): Promise<SnapshotOutcome[]> {
  const theses = await store.listTheses();
  const out: SnapshotOutcome[] = [];
  // Sequential: theses share cached CMC responses and this keeps us far below rate limits.
  for (const t of theses) {
    try {
      out.push(await snapshotThesis(store, t));
    } catch (e) {
      out.push({ thesisId: t.id, verdict: "UNKNOWN", changes: 0, alerted: false, error: (e as Error).message });
    }
  }
  return out;
}
