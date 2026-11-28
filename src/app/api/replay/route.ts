import { NextResponse } from "next/server";
import { rateLimit, readJson, thesisFromBody } from "@/lib/api";
import { replayThesis } from "@/lib/evaluate";

export const maxDuration = 60;

/** POST { preset | thesis, days? } -> daily re-evaluation over the last N (<= 90) days. */
export async function POST(req: Request) {
  const limited = rateLimit(req, "replay", 15);
  if (limited) return limited;
  const body = await readJson(req);
  const { thesis, error } = thesisFromBody(body);
  if (error) return error;
  const days = Number((body as { days?: unknown })?.days ?? 90);
  return NextResponse.json(await replayThesis(thesis!, Number.isFinite(days) ? days : 90));
}
