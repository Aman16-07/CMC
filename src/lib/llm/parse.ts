import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { MetricDef, MetricId, enabledMetrics } from "../catalog";
import { Premise, PremiseIssue, Thesis, validatePremise } from "../premise";
import { LLM_BETAS, LLM_MODEL, LlmError, getAnthropic, llmConfigured, toLlmError } from "./client";

/**
 * Thesis -> premises. The LLM only CHOOSES catalog metrics, params, comparator and threshold.
 * It never sees or evaluates market data. Its output is validated with zod and then
 * re-checked against the catalog; anything outside it is rejected.
 */

export const MAX_PREMISES = 5;

function catalogBlock(metrics: MetricDef[]): string {
  return metrics
    .map((m) => {
      const params: string[] = [];
      if (m.params.asset) params.push("asset (ticker; defaults to the thesis asset)");
      if (m.params.windowDays) params.push(`window_days (${m.params.windowDays.min}-${m.params.windowDays.max}, default ${m.params.windowDays.default})`);
      if (m.params.category) params.push("category (CMC category name, e.g. 'Layer 1', 'DeFi', 'Tokenized Gold', 'Memes', 'AI & Big Data')");
      if (m.params.dex) params.push("network + dex (CMC slugs, e.g. solana/raydium, ethereum/uniswap-v3, bsc/pancakeswap-v3, base/aerodrome-slipstream)");
      return [
        `- id: ${m.id}`,
        `  label: ${m.label}`,
        `  unit: ${m.unit}`,
        `  meaning: ${m.description}`,
        `  params: ${params.length ? params.join("; ") : "none"}`,
        `  example: ${m.example}`,
      ].join("\n");
    })
    .join("\n");
}

export function systemPrompt(metrics: MetricDef[]): string {
  return `You convert an investor's plain-English thesis for holding a crypto asset into structured, checkable premises for an app called Premise.

The app monitors the REASONS someone holds an asset, not its price. Deterministic code later fetches CoinMarketCap data and evaluates each premise. Your only job is translation: pick a metric from the catalog, its parameters, a comparator and a threshold for each reason the user gives.

Rules:
1. Use ONLY metric ids from the catalog below. Never invent metrics, endpoints or data sources.
2. Produce one premise per distinct reason the user states, 2 to ${MAX_PREMISES} premises in total. If a reason can't be expressed with the catalog, put it in "unmapped" with a short explanation instead of forcing a bad fit.
3. You don't know current market values and must not guess or mention them. Take thresholds from the user's own words when they give numbers. Otherwise use a conventional, defensible level (catalog examples, index classification boundaries, 0 for "rising"/"outperforming"/"growing").
4. comparator is ">" or "<". The premise is satisfied while (value comparator threshold) holds. Example: "the market isn't in extreme greed" -> fear_greed < 75.
5. "label" restates the reason in the user's own words, short (under 60 characters).
6. "rationale" is one sentence on why this metric measures that reason.
7. "asset" in the top-level output is the ticker the user holds (e.g. SOL, ETH, PAXG). For premise-level asset, use the ticker the reason is about, or null to mean the thesis asset. Set unused params to null.
8. Units: "%" metrics take thresholds in percent (2 means 2%), "pp" in percentage points, "USD" in dollars, "index" on the index's own scale, "bool" always threshold 0.5.

Metric catalog:
${catalogBlock(metrics)}`;
}

function outputSchema(ids: [MetricId, ...MetricId[]]) {
  return z.object({
    asset: z.string(),
    premises: z.array(
      z.object({
        label: z.string(),
        metric: z.enum(ids),
        asset: z.string().nullable(),
        window_days: z.number().int().nullable(),
        category: z.string().nullable(),
        network: z.string().nullable(),
        dex: z.string().nullable(),
        comparator: z.enum([">", "<"]),
        threshold: z.number(),
        rationale: z.string(),
      }),
    ),
    unmapped: z.array(z.object({ reason: z.string(), why: z.string() })),
  });
}

export interface ParseResult {
  thesis: Thesis;
  /** Reasons the LLM could not express with the catalog. */
  unmapped: Array<{ reason: string; why: string }>;
  /** Premises the LLM proposed that failed catalog validation (never evaluated). */
  rejected: Array<{ premise: Partial<Premise>; issues: PremiseIssue[] }>;
  model: string;
}

type ParseClient = Pick<Anthropic, "beta">;

export async function parseThesis(text: string, opts: { client?: ParseClient } = {}): Promise<ParseResult> {
  const trimmed = text.trim();
  if (trimmed.length < 10) throw new LlmError("invalid_output", "Write at least one full sentence describing why you hold the asset.");
  if (trimmed.length > 2000) throw new LlmError("invalid_output", "Thesis is too long (max 2000 characters).");
  if (!opts.client && !llmConfigured()) {
    throw new LlmError("not_configured", "ANTHROPIC_API_KEY is not configured, so custom theses can't be parsed. Try a preset.");
  }
  const metrics = enabledMetrics();
  const ids = metrics.map((m) => m.id) as [MetricId, ...MetricId[]];
  const client = opts.client ?? getAnthropic();

  let response;
  try {
    response = await client.beta.messages.parse({
      model: LLM_MODEL,
      max_tokens: 16000,
      betas: LLM_BETAS,
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(outputSchema(ids)) },
      system: [{ type: "text", text: systemPrompt(metrics), cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `Thesis:\n"""\n${trimmed}\n"""` }],
    });
  } catch (err) {
    throw toLlmError(err);
  }
  if (response.stop_reason === "refusal") throw new LlmError("refused", "The model declined to parse this thesis.");
  if (response.stop_reason === "max_tokens") throw new LlmError("invalid_output", "The model's answer was cut off; try a shorter thesis.");
  const out = response.parsed_output;
  if (!out) throw new LlmError("invalid_output", "The model did not return valid structured output.");

  const asset = out.asset.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!asset) throw new LlmError("invalid_output", "Couldn't tell which asset this thesis is about. Name the ticker, e.g. 'I hold SOL because…'.");

  const accepted: Premise[] = [];
  const rejected: ParseResult["rejected"] = [];
  out.premises.forEach((raw, i) => {
    const candidate: Premise = {
      id: `p${i + 1}`,
      label: raw.label.slice(0, 120),
      metric: raw.metric,
      asset: raw.asset,
      window_days: raw.window_days,
      category: raw.category,
      network: raw.network,
      dex: raw.dex,
      comparator: raw.comparator,
      threshold: raw.threshold,
      rationale: raw.rationale.slice(0, 300),
    };
    // Defence in depth: the enum already restricts metric ids, but re-check everything.
    if (!ids.includes(candidate.metric)) {
      rejected.push({ premise: candidate, issues: [{ premiseId: candidate.id, message: `Metric ${candidate.metric} is not in the catalog` }] });
      return;
    }
    const { premise, issues } = validatePremise(candidate, asset);
    if (premise && accepted.length < MAX_PREMISES) accepted.push(premise);
    else if (premise) rejected.push({ premise, issues: [{ premiseId: premise.id, message: `More than ${MAX_PREMISES} premises; dropped` }] });
    else rejected.push({ premise: candidate, issues });
  });

  if (!accepted.length) {
    throw new LlmError(
      "invalid_output",
      out.unmapped.length
        ? `None of the reasons map to the metric catalog: ${out.unmapped.map((u) => u.reason).join("; ")}`
        : "No checkable premises could be extracted from this thesis.",
    );
  }
  return {
    thesis: { asset, text: trimmed, premises: accepted },
    unmapped: out.unmapped,
    rejected,
    model: response.model,
  };
}
