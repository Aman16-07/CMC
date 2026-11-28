import { NextResponse } from "next/server";
import { jsonError, rateLimit, readJson, thesisFromBody } from "@/lib/api";
import { getStore, monitoringAvailable } from "@/lib/store";
import { deepLink } from "@/lib/telegram";
import { snapshotThesis } from "@/lib/tripwire";

export const maxDuration = 60;

/** POST { preset | thesis } -> saves the thesis for monitoring and takes the first snapshot. */
export async function POST(req: Request) {
  const limited = rateLimit(req, "save", 5);
  if (limited) return limited;
  if (!monitoringAvailable()) return jsonError(503, "not_configured", "Monitoring needs DATABASE_URL on this deployment.");
  const { thesis, error } = thesisFromBody(await readJson(req));
  if (error) return error;
  const store = await getStore();
  const saved = await store.createThesis(thesis!);
  const first = await snapshotThesis(store, saved, { notify: false });
  return NextResponse.json({ thesis: saved, firstSnapshot: first, telegramLink: await deepLink(saved.id) });
}
