import { NextResponse } from "next/server";
import { jsonError, rateLimit } from "@/lib/api";
import { getStore, monitoringAvailable } from "@/lib/store";
import { snapshotThesis } from "@/lib/tripwire";

export const maxDuration = 60;

/** POST -> run the tripwire for one thesis now (same code path as the scheduled job). */
export async function POST(req: Request, ctx: RouteContext<"/api/theses/[id]/check">) {
  const limited = rateLimit(req, "check", 4);
  if (limited) return limited;
  if (!monitoringAvailable()) return jsonError(503, "not_configured", "Monitoring needs DATABASE_URL on this deployment.");
  const { id } = await ctx.params;
  const store = await getStore();
  const thesis = await store.getThesis(id);
  if (!thesis) return jsonError(404, "not_found", "No saved thesis with that id");
  return NextResponse.json(await snapshotThesis(store, thesis));
}
