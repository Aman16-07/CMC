/**
 * Premise MCP server (stdio). Lets any MCP-capable assistant check an investment thesis
 * against live CoinMarketCap data.
 *
 *   npm run mcp        # uses CMC_API_KEY / ANTHROPIC_API_KEY from .env.local
 *
 * Tools:
 *   check_thesis(text | preset)          -> verdict, every premise with value, threshold, evidence
 *   replay_thesis(text | preset, days)   -> daily statuses over the last N (<= 90) days
 *
 * stdout carries the MCP protocol, so nothing else may be printed to it.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { evaluateThesis, replayThesis } from "../src/lib/evaluate";
import { parseThesis } from "../src/lib/llm/parse";
import { formatValue, type Thesis } from "../src/lib/premise";
import { PRESETS, getPreset } from "../src/lib/presets";

const server = new McpServer({ name: "premise", version: "1.0.0" });

const presetSlugs = PRESETS.map((p) => p.slug) as [string, ...string[]];

async function resolveThesis(text?: string, preset?: string): Promise<{ thesis: Thesis; note?: string }> {
  if (preset) {
    const p = getPreset(preset);
    if (!p) throw new Error(`Unknown preset "${preset}". Available: ${presetSlugs.join(", ")}`);
    return { thesis: p.thesis };
  }
  if (!text) throw new Error("Provide either `text` (a plain-English thesis) or `preset`.");
  const parsed = await parseThesis(text);
  const notes = [
    ...parsed.unmapped.map((u) => `Not checkable with CMC data: "${u.reason}" (${u.why})`),
    ...parsed.rejected.map((r) => `Rejected premise "${r.premise.label}": ${r.issues.map((i) => i.message).join("; ")}`),
  ];
  return { thesis: parsed.thesis, note: notes.length ? notes.join("\n") : undefined };
}

const thesisInput = {
  text: z.string().min(10).max(2000).optional().describe('Plain-English thesis, e.g. "I hold SOL because alts are gaining on BTC and the market isn\'t in extreme greed."'),
  preset: z.enum(presetSlugs).optional().describe("Use a built-in thesis instead of text (no LLM call needed)."),
};

server.registerTool(
  "check_thesis",
  {
    title: "Check an investment thesis",
    description:
      "Turns a plain-English reason for holding a crypto asset into premises from Premise's fixed metric catalog and evaluates each one against live CoinMarketCap data. Returns INTACT / STRAINED / BROKEN per premise and overall, with the CMC endpoint, JSON field and timestamp behind every number.",
    inputSchema: thesisInput,
  },
  async ({ text, preset }) => {
    try {
      const { thesis, note } = await resolveThesis(text, preset);
      const r = await evaluateThesis(thesis);
      const lines = [
        `${thesis.asset} thesis: ${r.verdict}${r.sample ? " (SAMPLE DATA: no CMC_API_KEY configured)" : ""}, evaluated ${r.evaluatedAt}`,
        ...r.premises.map((p) => {
          const src = p.evidence.map((e) => `${e.endpoint} ${e.field} @ ${e.dataTimestamp}`).join("; ");
          return p.error
            ? `- ${p.status} "${p.premise.label}" [${p.description}]: ${p.error.message}`
            : `- ${p.status} "${p.premise.label}" [${p.description}]: value ${formatValue(p.value, p.unit)} (${p.formula}). Source: ${src}`;
        }),
        ...(note ? ["", note] : []),
      ];
      const structured = {
        asset: thesis.asset,
        verdict: r.verdict,
        sample: r.sample,
        evaluatedAt: r.evaluatedAt,
        premises: r.premises.map((p) => ({
          label: p.premise.label,
          metric: p.premise.metric,
          description: p.description,
          status: p.status,
          value: p.value,
          comparator: p.comparator,
          threshold: p.threshold,
          error: p.error?.message ?? null,
          evidence: p.evidence.map((e) => ({ endpoint: e.endpoint, params: e.params, field: e.field, value: e.value, dataTimestamp: e.dataTimestamp })),
        })),
      };
      return { content: [{ type: "text", text: lines.join("\n") }, { type: "text", text: JSON.stringify(structured) }] };
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: (e as Error).message }] };
    }
  },
);

server.registerTool(
  "replay_thesis",
  {
    title: "Replay a thesis over past days",
    description:
      "Re-evaluates the thesis at each of the last N days (max 90) using CoinMarketCap historical endpoints. Returns, per premise, the first day it broke and how many days it was intact / strained / broken; metrics without CMC history are reported as live-only.",
    inputSchema: { ...thesisInput, days: z.number().int().min(7).max(90).default(90).describe("How many past days to replay (7-90).") },
  },
  async ({ text, preset, days }) => {
    try {
      const { thesis, note } = await resolveThesis(text, preset);
      const r = await replayThesis(thesis, days);
      const count = (xs: string[]) => xs.reduce<Record<string, number>>((a, s) => ((a[s] = (a[s] ?? 0) + 1), a), {});
      const prices = r.price.filter((p): p is number => p != null);
      const lines = [
        `${thesis.asset} replay ${r.days[0]} .. ${r.days.at(-1)}${r.sample ? " (SAMPLE DATA)" : ""}`,
        prices.length > 1 ? `Price ${prices[0].toFixed(2)} -> ${prices.at(-1)!.toFixed(2)} USD (${(((prices.at(-1)! / prices[0]) - 1) * 100).toFixed(1)}%)` : "Price history unavailable",
        ...r.premises.map((p) =>
          p.error
            ? `- "${p.premise.label}": ${p.error.message}`
            : `- "${p.premise.label}" [${p.description}]: first broke ${p.firstBrokenDay ?? "never"}; ${JSON.stringify(count(p.statuses))}; changes: ${p.transitions.map((t) => `${t.day} ${t.from}->${t.to}`).join(", ") || "none"}`,
        ),
        `Thesis verdict by day: ${JSON.stringify(count(r.verdicts))}`,
        ...(note ? ["", note] : []),
      ];
      return { content: [{ type: "text", text: lines.join("\n") }] };
    } catch (e) {
      return { isError: true, content: [{ type: "text", text: (e as Error).message }] };
    }
  },
);

await server.connect(new StdioServerTransport());
