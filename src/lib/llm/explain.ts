import type Anthropic from "@anthropic-ai/sdk";
import type { MetricUnit } from "../catalog";
import type { PremiseStatus, ThesisVerdict } from "../evaluator";
import { formatValue } from "../premise";
import { LLM_BETAS, LLM_MODEL, getAnthropic, llmConfigured } from "./client";

/**
 * "Explain why": a short plain-English summary written ONLY from evaluated numbers.
 * Every number in the model's text is checked against the numbers we passed in; if the
 * model introduces any other figure, its text is discarded and a deterministic summary
 * is used instead.
 */

export interface ExplainItem {
  label: string;
  description: string;
  status: PremiseStatus;
  value: number | null;
  threshold: number;
  comparator: ">" | "<";
  unit: MetricUnit;
  previousStatus?: PremiseStatus | null;
  previousValue?: number | null;
}

export interface ExplainInput {
  asset: string;
  verdict: ThesisVerdict;
  previousVerdict?: ThesisVerdict | null;
  items: ExplainItem[];
}

export interface ExplainResult {
  text: string;
  /** "llm" if the model's text passed the number check, "template" otherwise. */
  source: "llm" | "template";
  rejectedReason?: string;
}

function facts(input: ExplainInput): string {
  const lines = input.items.map((it) => {
    const now = `${it.status}: value ${formatValue(it.value, it.unit)} vs threshold ${it.comparator} ${formatValue(it.threshold, it.unit)}`;
    const before =
      it.previousStatus && it.previousStatus !== it.status
        ? ` (was ${it.previousStatus}${it.previousValue != null ? ` at ${formatValue(it.previousValue, it.unit)}` : ""})`
        : "";
    return `- "${it.label}" [${it.description}] -> ${now}${before}`;
  });
  const verdictLine =
    input.previousVerdict && input.previousVerdict !== input.verdict
      ? `Overall verdict: ${input.verdict} (was ${input.previousVerdict})`
      : `Overall verdict: ${input.verdict}`;
  return [`Asset: ${input.asset}`, verdictLine, ...lines].join("\n");
}

const NUMBER_RE = /-?\$?\d[\d,]*(?:\.\d+)?\s*[BMK%]?/g;

function toNumber(token: string): number {
  const t = token.replace(/[$,\s]/g, "");
  const mult = /B$/.test(t) ? 1e9 : /M$/.test(t) ? 1e6 : /K$/.test(t) ? 1e3 : 1;
  return parseFloat(t.replace(/[BMK%]$/, "")) * mult;
}

/** Numbers the summary is allowed to mention: everything in the facts text (as rendered). */
export function allowedNumbers(input: ExplainInput): number[] {
  const text = facts(input);
  const nums = (text.match(NUMBER_RE) ?? []).map(toNumber).filter(Number.isFinite);
  return [...nums, ...nums.map(Math.abs)];
}

/** Returns the first number in `text` that isn't backed by the input, or null if all are. */
export function findUnbackedNumber(text: string, allowed: number[]): string | null {
  for (const token of text.match(NUMBER_RE) ?? []) {
    const n = toNumber(token);
    if (!Number.isFinite(n)) continue;
    const ok = allowed.some((a) => {
      if (a === n) return true;
      const tol = Math.max(Math.abs(a) * 0.005, 0.01);
      return Math.abs(a - n) <= tol;
    });
    if (!ok) return token.trim();
  }
  return null;
}

export function templateSummary(input: ExplainInput): string {
  const changed = input.items.filter((i) => i.previousStatus && i.previousStatus !== i.status);
  const broken = input.items.filter((i) => i.status === "BROKEN");
  const strained = input.items.filter((i) => i.status === "STRAINED");
  const describe = (i: ExplainItem) =>
    `"${i.label}" is ${i.status} (${formatValue(i.value, i.unit)} vs ${i.comparator} ${formatValue(i.threshold, i.unit)})`;
  const parts: string[] = [`${input.asset} thesis is ${input.verdict}.`];
  if (changed.length) parts.push(`Changed: ${changed.map(describe).join("; ")}.`);
  else if (broken.length) parts.push(`Broken: ${broken.map(describe).join("; ")}.`);
  if (strained.length && !changed.length) parts.push(`Close to breaking: ${strained.map(describe).join("; ")}.`);
  if (!broken.length && !strained.length && !changed.length) parts.push("Every premise holds with room to spare.");
  return parts.join(" ");
}

type ExplainClient = Pick<Anthropic, "beta">;

export async function explain(input: ExplainInput, opts: { client?: ExplainClient } = {}): Promise<ExplainResult> {
  if (!opts.client && !llmConfigured()) return { text: templateSummary(input), source: "template", rejectedReason: "LLM not configured" };
  const client = opts.client ?? getAnthropic();
  try {
    const response = await client.beta.messages.create({
      model: LLM_MODEL,
      max_tokens: 4000,
      betas: LLM_BETAS,
      fallbacks: "default",
      output_config: { effort: "low" },
      system:
        "You write a 2-3 sentence plain-English summary of why an investment thesis is in its current state. Use ONLY the facts provided. Do not add any number, percentage, price, date or statistic that is not written in the facts; do not compute new numbers (no differences or ratios). Do not give advice or predictions. Lead with what changed or what is broken; mention strained premises as close to breaking.",
      messages: [{ role: "user", content: `Facts:\n${facts(input)}` }],
    });
    if (response.stop_reason === "refusal") return { text: templateSummary(input), source: "template", rejectedReason: "refusal" };
    const text = response.content
      .filter((b): b is Extract<(typeof response.content)[number], { type: "text" }> => b.type === "text")
      .map((b) => b.text)
      .join(" ")
      .trim();
    if (!text) return { text: templateSummary(input), source: "template", rejectedReason: "empty" };
    const bad = findUnbackedNumber(text, allowedNumbers(input));
    if (bad) return { text: templateSummary(input), source: "template", rejectedReason: `introduced figure "${bad}"` };
    return { text, source: "llm" };
  } catch (err) {
    return { text: templateSummary(input), source: "template", rejectedReason: (err as Error).message };
  }
}
