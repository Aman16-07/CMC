import { NextResponse } from "next/server";
import { LlmError } from "./llm/client";
import { Thesis, ThesisSchema } from "./premise";
import { getPreset } from "./presets";

/** Small helpers shared by route handlers. */

export function jsonError(status: number, kind: string, message: string) {
  return NextResponse.json({ error: { kind, message } }, { status });
}

export function llmErrorResponse(err: unknown) {
  if (err instanceof LlmError) {
    const status = err.kind === "not_configured" ? 503 : err.kind === "rate_limited" ? 429 : 422;
    return jsonError(status, err.kind, err.message);
  }
  return jsonError(500, "internal", (err as Error)?.message ?? "Unexpected error");
}

/** Body is either { preset: "sol" } or { thesis: {...} }. */
export function thesisFromBody(body: unknown): { thesis?: Thesis; error?: NextResponse } {
  const b = (body ?? {}) as { preset?: unknown; thesis?: unknown };
  if (typeof b.preset === "string") {
    const p = getPreset(b.preset);
    return p ? { thesis: p.thesis } : { error: jsonError(404, "not_found", `Unknown preset ${b.preset}`) };
  }
  const parsed = ThesisSchema.safeParse(b.thesis);
  if (!parsed.success) {
    return { error: jsonError(400, "invalid_thesis", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")) };
  }
  return { thesis: parsed.data };
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/**
 * Fixed-window per-IP limiter (per server instance). Protects the LLM and CMC budgets from
 * casual abuse of the public demo; not a security boundary.
 */
const windows = new Map<string, { start: number; count: number }>();
export function rateLimit(req: Request, bucket: string, limit: number, windowMs = 60_000): NextResponse | null {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start > windowMs) {
    windows.set(key, { start: now, count: 1 });
    return null;
  }
  w.count++;
  if (w.count > limit) {
    return jsonError(429, "rate_limited", `Too many requests. Limit is ${limit} per minute for this action.`);
  }
  return null;
}
