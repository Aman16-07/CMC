import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api";
import { getStore, monitoringAvailable } from "@/lib/store";
import { deepLink, telegramConfigured } from "@/lib/telegram";

/** GET -> saved thesis, its snapshot history and the Telegram link. */
export async function GET(_req: Request, ctx: RouteContext<"/api/theses/[id]">) {
  if (!monitoringAvailable()) return jsonError(503, "not_configured", "Monitoring needs DATABASE_URL on this deployment.");
  const { id } = await ctx.params;
  const store = await getStore();
  const thesis = await store.getThesis(id);
  if (!thesis) return jsonError(404, "not_found", "No saved thesis with that id");
  const snapshots = await store.listSnapshots(id, 60);
  return NextResponse.json({
    thesis: { ...thesis, telegramChatId: thesis.telegramChatId ? "linked" : null },
    snapshots,
    telegram: { configured: telegramConfigured(), link: await deepLink(id), linked: Boolean(thesis.telegramChatId) },
  });
}
