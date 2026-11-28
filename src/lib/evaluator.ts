import type { Comparator } from "./premise";

/**
 * Pure, deterministic verdict logic. No I/O. The LLM never touches this.
 */

export type PremiseStatus = "INTACT" | "STRAINED" | "BROKEN" | "UNAVAILABLE";
export type ThesisVerdict = "INTACT" | "STRAINED" | "BROKEN" | "UNKNOWN";

/** Fraction of |threshold| that counts as "close to breaking". */
export const STRAIN_FRACTION = 0.1;

export function holds(value: number, comparator: Comparator, threshold: number): boolean {
  // Strict comparison: sitting exactly on the threshold does not satisfy the premise.
  return comparator === ">" ? value > threshold : value < threshold;
}

/** Width of the STRAINED band for a threshold: 10% of |threshold|, never below the metric's floor. */
export function strainBand(threshold: number, strainFloor = 0): number {
  return Math.max(Math.abs(threshold) * STRAIN_FRACTION, strainFloor);
}

/**
 * INTACT   - condition holds with room to spare
 * STRAINED - condition holds but value is within the strain band of the threshold
 * BROKEN   - condition does not hold
 */
export function classify(
  value: number | null | undefined,
  comparator: Comparator,
  threshold: number,
  strainFloor = 0,
): PremiseStatus {
  if (value == null || !Number.isFinite(value)) return "UNAVAILABLE";
  if (!holds(value, comparator, threshold)) return "BROKEN";
  const margin = Math.abs(value - threshold);
  return margin <= strainBand(threshold, strainFloor) ? "STRAINED" : "INTACT";
}

/** Signed distance to breaking, as a fraction of the band (for UI meters). >1 = comfortably intact. */
export function headroom(value: number, comparator: Comparator, threshold: number, strainFloor = 0): number {
  const band = strainBand(threshold, strainFloor);
  const signed = comparator === ">" ? value - threshold : threshold - value;
  return band === 0 ? (signed > 0 ? Infinity : signed < 0 ? -Infinity : 0) : signed / band;
}

/**
 * Thesis verdict: any BROKEN -> BROKEN; else any STRAINED -> STRAINED;
 * else INTACT if at least one premise could be evaluated; UNKNOWN if none could.
 */
export function aggregate(statuses: PremiseStatus[]): ThesisVerdict {
  if (statuses.includes("BROKEN")) return "BROKEN";
  if (statuses.includes("STRAINED")) return "STRAINED";
  if (statuses.some((s) => s === "INTACT")) return "INTACT";
  return "UNKNOWN";
}

/** Index of the first BROKEN entry, or -1. */
export function firstBroken(statuses: PremiseStatus[]): number {
  return statuses.indexOf("BROKEN");
}

/** Indices where the status differs from the previous entry (ignoring UNAVAILABLE gaps). */
export function transitions(statuses: PremiseStatus[]): Array<{ index: number; from: PremiseStatus; to: PremiseStatus }> {
  const out: Array<{ index: number; from: PremiseStatus; to: PremiseStatus }> = [];
  let prev: PremiseStatus | null = null;
  statuses.forEach((s, index) => {
    if (s === "UNAVAILABLE") return;
    if (prev && prev !== s) out.push({ index, from: prev, to: s });
    prev = s;
  });
  return out;
}
