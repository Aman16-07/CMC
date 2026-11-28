import { NextResponse } from "next/server";
import { jsonError, llmErrorResponse, rateLimit, readJson } from "@/lib/api";
import { parseThesis } from "@/lib/llm/parse";

export const maxDuration = 60;

/** POST { text } -> proposed premises for the user to confirm or edit. */
export async function POST(req: Request) {
  const limited = rateLimit(req, "parse", 8);
  if (limited) return limited;
  const body = (await readJson(req)) as { text?: unknown } | null;
  if (typeof body?.text !== "string") return jsonError(400, "invalid_request", "Body must be { text: string }");
  try {
    return NextResponse.json(await parseThesis(body.text));
  } catch (err) {
    return llmErrorResponse(err);
  }
}
