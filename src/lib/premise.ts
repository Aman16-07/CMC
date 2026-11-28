import { z } from "zod";
import { CATALOG, METRIC_IDS, MetricId } from "./catalog";

export const ComparatorSchema = z.enum([">", "<"]);
export type Comparator = z.infer<typeof ComparatorSchema>;

/** A structured premise. Every field is checked against the catalog before evaluation. */
export const PremiseSchema = z.object({
  id: z.string().min(1).max(40),
  /** The user's own words for this reason, e.g. "alts gaining on BTC". */
  label: z.string().min(1).max(120),
  metric: z.enum(METRIC_IDS),
  asset: z.string().max(20).nullable().optional(),
  window_days: z.number().int().nullable().optional(),
  category: z.string().max(80).nullable().optional(),
  network: z.string().max(40).nullable().optional(),
  dex: z.string().max(60).nullable().optional(),
  comparator: ComparatorSchema,
  threshold: z.number(),
  /** One sentence on why this metric captures the user's reason. */
  rationale: z.string().max(300).optional(),
});
export type Premise = z.infer<typeof PremiseSchema>;

export const ThesisSchema = z.object({
  asset: z.string().min(1).max(20),
  text: z.string().min(1).max(2000),
  premises: z.array(PremiseSchema).min(1).max(5),
});
export type Thesis = z.infer<typeof ThesisSchema>;

export interface PremiseIssue {
  premiseId: string;
  message: string;
}

/**
 * Catalog validation beyond the zod shape: required params present, windows in range,
 * thresholds sane. Returns a normalised premise (defaults filled) or issues.
 */
export function validatePremise(p: Premise, thesisAsset: string): { premise?: Premise; issues: PremiseIssue[] } {
  const def = CATALOG[p.metric as MetricId];
  const issues: PremiseIssue[] = [];
  if (!def) return { issues: [{ premiseId: p.id, message: `Metric ${p.metric} is not in the catalog` }] };

  const out: Premise = { ...p };
  if (def.params.asset) {
    out.asset = (p.asset || thesisAsset).toUpperCase();
  } else {
    out.asset = null;
  }
  if (def.params.windowDays) {
    const w = p.window_days ?? def.params.windowDays.default;
    if (w < def.params.windowDays.min || w > def.params.windowDays.max) {
      issues.push({
        premiseId: p.id,
        message: `window_days ${w} outside ${def.params.windowDays.min}-${def.params.windowDays.max} for ${def.id}`,
      });
    }
    out.window_days = w;
  } else {
    out.window_days = null;
  }
  if (def.params.category) {
    if (!p.category) issues.push({ premiseId: p.id, message: `${def.id} needs a category name` });
  } else {
    out.category = null;
  }
  if (def.params.dex) {
    if (!p.network || !p.dex) issues.push({ premiseId: p.id, message: `${def.id} needs network and dex slugs` });
    out.network = p.network?.toLowerCase() ?? null;
    out.dex = p.dex?.toLowerCase() ?? null;
  } else {
    out.network = null;
    out.dex = null;
  }
  if (!Number.isFinite(p.threshold)) issues.push({ premiseId: p.id, message: "threshold must be a finite number" });
  if (def.id === "fear_greed" && (p.threshold < 0 || p.threshold > 100)) {
    issues.push({ premiseId: p.id, message: "Fear & Greed threshold must be 0-100" });
  }
  if (def.id === "btc_dominance" && (p.threshold <= 0 || p.threshold >= 100)) {
    issues.push({ premiseId: p.id, message: "BTC dominance threshold must be between 0 and 100" });
  }
  if (def.unit === "bool" && (p.threshold <= 0 || p.threshold >= 1)) {
    issues.push({ premiseId: p.id, message: "Boolean metrics use threshold 0.5" });
  }
  return issues.length ? { issues } : { premise: out, issues };
}

/** Short human description, e.g. "BTC dominance < 57%". */
export function describePremise(p: Premise): string {
  const def = CATALOG[p.metric];
  const parts: string[] = [def.label];
  if (p.asset) parts[0] = `${p.asset} ${def.label.toLowerCase()}`;
  if (p.category) parts.push(`vs "${p.category}"`);
  if (p.network && p.dex) parts.push(`(${p.network}/${p.dex})`);
  if (p.window_days) parts.push(`over ${p.window_days}d`);
  if (def.unit === "bool") {
    return `${parts.join(" ")} ${p.comparator === ">" ? "is true" : "is false"}`;
  }
  return `${parts.join(" ")} ${p.comparator} ${formatValue(p.threshold, def.unit)}`;
}

export function formatValue(v: number | null | undefined, unit: string): string {
  if (v == null || !Number.isFinite(v)) return "n/a";
  switch (unit) {
    case "%":
      return `${v.toFixed(2)}%`;
    case "pp":
      return `${v >= 0 ? "+" : ""}${v.toFixed(2)} pp`;
    case "USD":
      if (Math.abs(v) >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
      if (Math.abs(v) >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
      return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
    case "bool":
      return v >= 0.5 ? "yes" : "no";
    default:
      return v.toFixed(v >= 100 ? 1 : 2);
  }
}
