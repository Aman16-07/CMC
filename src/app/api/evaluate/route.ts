import { NextResponse } from "next/server";
import { rateLimit, readJson, thesisFromBody } from "@/lib/api";
import { evaluateThesis } from "@/lib/evaluate";

export const maxDuration = 30;

/** POST { preset } | { thesis } -> live verdict with evidence for every premise. */
export async function POST(req: Request) {
  const limited = rateLimit(req, "evaluate", 30);
  if (limited) return limited;
  const { thesis, error } = thesisFromBody(await readJson(req));
  if (error) return error;
  return NextResponse.json(await evaluateThesis(thesis!));
}
