import { CATALOG, MetricUnit } from "./catalog";
import { isSampleMode, loadSampleFixtures } from "./cmc/client";
import { CmcError, EvidenceItem } from "./cmc/types";
import { isoDay } from "./cmc/endpoints";
import { PremiseStatus, ThesisVerdict, aggregate, classify, firstBroken, strainBand, transitions } from "./evaluator";
import { computeLatest, computeSeries, daysBefore, priceSeries } from "./metrics";
import { Premise, Thesis, describePremise, validatePremise } from "./premise";

export interface PremiseError {
  kind: string;
  message: string;
}

export interface PremiseResult {
  premise: Premise;
  description: string;
  metricLabel: string;
  unit: MetricUnit;
  replayable: boolean;
  status: PremiseStatus;
  value: number | null;
  comparator: Premise["comparator"];
  threshold: number;
  /** Width of the STRAINED band in metric units. */
  band: number;
  formula: string;
  dataTimestamp: string;
  evidence: EvidenceItem[];
  error?: PremiseError;
}

export interface ThesisResult {
  thesis: Thesis;
  verdict: ThesisVerdict;
  premises: PremiseResult[];
  asOf: string;
  evaluatedAt: string;
  /** True when responses came from recorded sample fixtures (no CMC key configured). */
  sample: boolean;
}

/** Evaluation date: now when live; the recording date when serving sample fixtures. */
export async function resolveAsOf(): Promise<Date> {
  if (isSampleMode()) {
    const f = await loadSampleFixtures();
    if (f?.recordedAt) return new Date(f.recordedAt);
  }
  return new Date();
}

function toError(err: unknown): PremiseError {
  if (err instanceof CmcError) return { kind: err.kind, message: err.userMessage };
  return { kind: "internal", message: (err as Error)?.message ?? String(err) };
}

export async function evaluatePremise(p: Premise, thesisAsset: string, asOf: Date): Promise<PremiseResult> {
  const def = CATALOG[p.metric];
  const { premise, issues } = validatePremise(p, thesisAsset);
  const base = {
    premise: premise ?? p,
    description: describePremise(premise ?? p),
    metricLabel: def.label,
    unit: def.unit,
    replayable: def.replay,
    comparator: p.comparator,
    threshold: p.threshold,
    band: strainBand(p.threshold, def.strainFloor),
  };
  if (!premise) {
    return {
      ...base,
      status: "UNAVAILABLE",
      value: null,
      formula: "",
      dataTimestamp: "",
      evidence: [],
      error: { kind: "invalid_premise", message: issues.map((i) => i.message).join("; ") },
    };
  }
  try {
    const r = await computeLatest(premise, asOf);
    return {
      ...base,
      status: classify(r.value, premise.comparator, premise.threshold, def.strainFloor),
      value: r.value,
      formula: r.formula,
      dataTimestamp: r.dataTimestamp,
      evidence: r.evidence,
    };
  } catch (err) {
    return { ...base, status: "UNAVAILABLE", value: null, formula: "", dataTimestamp: "", evidence: [], error: toError(err) };
  }
}

export async function evaluateThesis(thesis: Thesis, asOfOverride?: Date): Promise<ThesisResult> {
  const asOf = asOfOverride ?? (await resolveAsOf());
  const premises = await Promise.all(thesis.premises.map((p) => evaluatePremise(p, thesis.asset, asOf)));
  return {
    thesis,
    verdict: aggregate(premises.map((p) => p.status)),
    premises,
    asOf: asOf.toISOString(),
    evaluatedAt: new Date().toISOString(),
    sample: isSampleMode(),
  };
}

// ---------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------

export interface ReplayPremise {
  premise: Premise;
  description: string;
  unit: MetricUnit;
  replayable: boolean;
  values: Array<number | null>;
  statuses: PremiseStatus[];
  firstBrokenDay: string | null;
  transitions: Array<{ day: string; from: PremiseStatus; to: PremiseStatus }>;
  evidence: EvidenceItem[];
  error?: PremiseError;
}

export interface ReplayResult {
  thesis: Thesis;
  days: string[];
  price: Array<number | null>;
  priceEvidence: EvidenceItem | null;
  priceError?: PremiseError;
  premises: ReplayPremise[];
  verdicts: ThesisVerdict[];
  asOf: string;
  sample: boolean;
}

export function replayDays(asOf: Date, count: number): Date[] {
  return Array.from({ length: count }, (_, i) => daysBefore(asOf, count - 1 - i));
}

export async function replayThesis(thesis: Thesis, count = 90, asOfOverride?: Date): Promise<ReplayResult> {
  const asOf = asOfOverride ?? (await resolveAsOf());
  const days = replayDays(asOf, Math.min(Math.max(count, 7), 90));
  const dayKeys = days.map(isoDay);

  const premiseJobs = thesis.premises.map(async (raw): Promise<ReplayPremise> => {
    const def = CATALOG[raw.metric];
    const { premise } = validatePremise(raw, thesis.asset);
    const p = premise ?? raw;
    const base = { premise: p, description: describePremise(p), unit: def.unit, replayable: def.replay };
    const empty = days.map(() => "UNAVAILABLE" as PremiseStatus);
    if (!premise) {
      return { ...base, values: days.map(() => null), statuses: empty, firstBrokenDay: null, transitions: [], evidence: [], error: { kind: "invalid_premise", message: "Premise failed validation" } };
    }
    if (!def.replay) {
      return {
        ...base,
        values: days.map(() => null),
        statuses: empty,
        firstBrokenDay: null,
        transitions: [],
        evidence: [],
        error: { kind: "not_replayable", message: `CMC has no historical endpoint for ${def.label}; evaluated live only.` },
      };
    }
    try {
      const s = await computeSeries(premise, days, asOf);
      const statuses = s.values.map((v) => classify(v, premise.comparator, premise.threshold, def.strainFloor));
      const fb = firstBroken(statuses);
      return {
        ...base,
        values: s.values,
        statuses,
        firstBrokenDay: fb >= 0 ? dayKeys[fb] : null,
        transitions: transitions(statuses).map((t) => ({ day: dayKeys[t.index], from: t.from, to: t.to })),
        evidence: s.evidence,
      };
    } catch (err) {
      return { ...base, values: days.map(() => null), statuses: empty, firstBrokenDay: null, transitions: [], evidence: [], error: toError(err) };
    }
  });

  const priceJob = priceSeries(thesis.asset, days, asOf).then(
    (r) => ({ values: r.values, evidence: r.evidence, error: undefined as PremiseError | undefined }),
    (err) => ({ values: days.map(() => null), evidence: null, error: toError(err) }),
  );

  const [premises, price] = await Promise.all([Promise.all(premiseJobs), priceJob]);
  const verdicts = days.map((_, i) => aggregate(premises.filter((p) => p.replayable).map((p) => p.statuses[i])));

  return {
    thesis,
    days: dayKeys,
    price: price.values,
    priceEvidence: price.evidence,
    priceError: price.error,
    premises,
    verdicts,
    asOf: asOf.toISOString(),
    sample: isSampleMode(),
  };
}
