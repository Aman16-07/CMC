import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api";
import { getStore, monitoringAvailable } from "@/lib/store";
import { snapshotAll } from "@/lib/tripwire";

export const maxDuration = 300;

/**
 * Scheduled tripwire run. Called by Vercel Cron (daily, the Hobby-plan maximum) and by the
 * GitHub Actions workflow every 6 hours. Both send "Authorization: Bearer $CRON_SECRET".
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return jsonError(503, "not_configured", "CRON_SECRET is not configured");
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return jsonError(401, "unauthorized", "Bad cron secret");
  if (!monitoringAvailable()) return jsonError(503, "not_configured", "DATABASE_URL is not configured");
  const started = Date.now();
  const outcomes = await snapshotAll(await getStore());
  return NextResponse.json({
    ranAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    theses: outcomes.length,
    changed: outcomes.filter((o) => o.changes > 0).length,
    alerted: outcomes.filter((o) => o.alerted).length,
    outcomes,
  });
}
