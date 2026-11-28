import { NextResponse } from "next/server";
import { rateLimit, readJson, thesisFromBody } from "@/lib/api";
import { evaluateThesis } from "@/lib/evaluate";
import { explain } from "@/lib/llm/explain";

export const maxDuration = 60;

/**
 * POST { preset | thesis } -> short summary written from the evaluated numbers.
 * The thesis is re-evaluated server-side (cache hits) so the summary can only see
 * numbers our own evaluator produced, never client-supplied figures.
 */
export async function POST(req: Request) {
  const limited = rateLimit(req, "explain", 12);
  if (limited) return limited;
  const { thesis, error } = thesisFromBody(await readJson(req));
  if (error) return error;
  const result = await evaluateThesis(thesis!);
  const summary = await explain({
    asset: thesis!.asset,
    verdict: result.verdict,
    items: result.premises
      .filter((p) => p.status !== "UNAVAILABLE")
      .map((p) => ({
        label: p.premise.label,
        description: p.description,
        status: p.status,
        value: p.value,
        threshold: p.threshold,
        comparator: p.comparator,
        unit: p.unit,
      })),
  });
  return NextResponse.json({ ...summary, verdict: result.verdict, asOf: result.asOf });
}
