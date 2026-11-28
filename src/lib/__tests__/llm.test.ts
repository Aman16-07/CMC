import { describe, expect, it, vi } from "vitest";
import { allowedNumbers, explain, ExplainInput, findUnbackedNumber, templateSummary } from "../llm/explain";
import { parseThesis, systemPrompt } from "../llm/parse";
import { enabledMetrics } from "../catalog";

type AnyClient = Parameters<typeof parseThesis>[1] extends { client?: infer C } ? C : never;

function parseClient(parsed: unknown, extra: Record<string, unknown> = {}) {
  const parse = vi.fn(async () => ({ stop_reason: "end_turn", model: "claude-opus-5-5", parsed_output: parsed, ...extra }));
  return { client: { beta: { messages: { parse } } } as unknown as AnyClient, parse };
}

const base = { asset: null, window_days: null, category: null, network: null, dex: null, rationale: "because" };

describe("parseThesis", () => {
  it("accepts catalog premises, fills defaults and assigns ids", async () => {
    const { client, parse } = parseClient({
      asset: "sol",
      premises: [
        { ...base, label: "alts gaining on BTC", metric: "btc_dominance", comparator: "<", threshold: 57, window_days: 30 },
        { ...base, label: "SOL beating BTC", metric: "price_change_vs_btc", comparator: ">", threshold: 0 },
        { ...base, label: "not extreme greed", metric: "fear_greed", comparator: "<", threshold: 75 },
      ],
      unmapped: [{ reason: "the team ships fast", why: "no catalog metric measures shipping speed" }],
    });
    const r = await parseThesis("I hold SOL because alts are gaining on BTC, SOL beats BTC, no greed, team ships fast.", { client });
    expect(r.thesis.asset).toBe("SOL");
    expect(r.thesis.premises.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(r.thesis.premises[0].window_days).toBeNull(); // unused param dropped
    expect(r.thesis.premises[1]).toMatchObject({ asset: "SOL", window_days: 30 }); // defaults filled
    expect(r.unmapped).toHaveLength(1);
    expect(r.rejected).toHaveLength(0);

    const req = (parse.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(req.model).toBe("claude-opus-5-5");
    expect(req.fallbacks).toBe("default");
    expect((req.output_config as { effort: string }).effort).toBe("low");
  });

  it("rejects premises outside the catalog or with invalid params", async () => {
    const { client } = parseClient({
      asset: "SOL",
      premises: [
        { ...base, label: "made up", metric: "tvl_growth", comparator: ">", threshold: 0 },
        { ...base, label: "dex busy", metric: "dex_volume_24h", comparator: ">", threshold: 1e6 }, // missing network/dex
        { ...base, label: "greed", metric: "fear_greed", comparator: "<", threshold: 120 }, // out of range
        { ...base, label: "ok", metric: "fear_greed", comparator: "<", threshold: 75 },
      ],
      unmapped: [],
    });
    const r = await parseThesis("I hold SOL because of several reasons that matter to me.", { client });
    expect(r.thesis.premises).toHaveLength(1);
    expect(r.rejected).toHaveLength(3);
    expect(r.rejected[0].issues[0].message).toContain("not in the catalog");
  });

  it("caps at 5 premises", async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ ...base, label: `r${i}`, metric: "fear_greed", comparator: "<", threshold: 75 }));
    const { client } = parseClient({ asset: "SOL", premises: many, unmapped: [] });
    const r = await parseThesis("I hold SOL for seven separate reasons, honestly.", { client });
    expect(r.thesis.premises).toHaveLength(5);
    expect(r.rejected).toHaveLength(2);
  });

  it("errors clearly when nothing maps, on refusal, and on missing output", async () => {
    await expect(parseThesis("I hold SOL because I like the logo a lot.", parseClient({ asset: "SOL", premises: [], unmapped: [{ reason: "logo", why: "subjective" }] })))
      .rejects.toThrow(/logo/);
    await expect(parseThesis("I hold SOL because reasons and more reasons.", parseClient(null, { stop_reason: "refusal" }))).rejects.toThrow(/declined/);
    await expect(parseThesis("I hold SOL because reasons and more reasons.", parseClient(null))).rejects.toThrow(/structured output/);
    await expect(parseThesis("short", parseClient(null))).rejects.toThrow(/sentence/);
  });

  it("puts every enabled metric id in the system prompt", () => {
    const prompt = systemPrompt(enabledMetrics());
    for (const m of enabledMetrics()) expect(prompt).toContain(`id: ${m.id}`);
    expect(prompt).not.toContain("exchange_concentration");
  });
});

const input: ExplainInput = {
  asset: "SOL",
  verdict: "BROKEN",
  previousVerdict: "STRAINED",
  items: [
    { label: "alts gaining on BTC", description: "BTC dominance < 57.00%", status: "BROKEN", value: 58.2, threshold: 57, comparator: "<", unit: "%", previousStatus: "STRAINED", previousValue: 56.4 },
    { label: "no extreme greed", description: "Fear & Greed index < 75.00", status: "INTACT", value: 9, threshold: 75, comparator: "<", unit: "index" },
  ],
};

function explainClient(text: string) {
  const create = vi.fn(async () => ({ stop_reason: "end_turn", content: [{ type: "text", text }] }));
  return { beta: { messages: { create } } } as unknown as Parameters<typeof explain>[1] extends { client?: infer C } ? C : never;
}

describe("explain", () => {
  it("keeps model text that only uses provided numbers", async () => {
    const text = "SOL's thesis is now BROKEN: BTC dominance rose to 58.20%, above the 57.00% limit (it was 56.40%). Sentiment is still far from greed at 9.00.";
    const r = await explain(input, { client: explainClient(text) });
    expect(r.source).toBe("llm");
    expect(r.text).toBe(text);
  });

  it("discards model text that introduces a new figure", async () => {
    const r = await explain(input, { client: explainClient("BTC dominance hit 58.2%, up 3.2% this week, so SOL may drop 15%.") });
    expect(r.source).toBe("template");
    expect(r.rejectedReason).toContain("3.2");
    expect(r.text).toContain("58.20%");
  });

  it("number checker tolerates rounding but not new values", () => {
    const allowed = allowedNumbers(input);
    expect(findUnbackedNumber("dominance 58.2% vs 57%", allowed)).toBeNull();
    expect(findUnbackedNumber("dominance 58.20 vs 57.00", allowed)).toBeNull();
    expect(findUnbackedNumber("a gap of 1.2 points", allowed)).toBe("1.2");
    expect(findUnbackedNumber("$4B of inflows", allowed)).toBe("$4B");
  });

  it("template summary is deterministic and mentions what changed", () => {
    expect(templateSummary(input)).toBe('SOL thesis is BROKEN. Changed: "alts gaining on BTC" is BROKEN (58.20% vs < 57.00%).');
  });

  it("falls back to the template without an API key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const r = await explain(input);
    expect(r.source).toBe("template");
  });
});
