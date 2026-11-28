import { NextResponse } from "next/server";
import { formatValue } from "@/lib/premise";
import { getStore, monitoringAvailable } from "@/lib/store";
import { sendMessage, telegramConfigured, webhookSecret } from "@/lib/telegram";
import { appUrl } from "@/lib/tripwire";

/**
 * Telegram webhook. "/start <thesisId>" (from the deep link) links this chat to the thesis;
 * "/stop <thesisId>" unlinks it. Requests must carry the secret set via setWebhook.
 */
export async function POST(req: Request) {
  const secret = webhookSecret();
  if (!secret || req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (!telegramConfigured() || !monitoringAvailable()) return NextResponse.json({ ok: true });

  const update = (await req.json().catch(() => null)) as { message?: { chat?: { id?: number }; text?: string } } | null;
  const chatId = update?.message?.chat?.id;
  const text = update?.message?.text?.trim() ?? "";
  if (!chatId) return NextResponse.json({ ok: true });

  const [cmd, arg] = text.split(/\s+/, 2);
  const store = await getStore();
  if ((cmd === "/start" || cmd === "/stop") && arg) {
    const thesis = await store.getThesis(arg);
    if (!thesis) {
      await sendMessage(String(chatId), "I couldn't find that thesis. Open it in Premise and use the Telegram link again.");
      return NextResponse.json({ ok: true });
    }
    if (cmd === "/stop") {
      await store.setTelegramChat(thesis.id, null);
      await sendMessage(String(chatId), `Stopped alerts for your ${thesis.asset} thesis.`);
      return NextResponse.json({ ok: true });
    }
    await store.setTelegramChat(thesis.id, String(chatId));
    const last = await store.latestSnapshot(thesis.id);
    const lines = [`Premise is now watching your ${thesis.asset} thesis. You'll get a message whenever a premise changes state.`];
    if (last) {
      lines.push("", `Current verdict: ${last.verdict}`);
      for (const p of last.premises) lines.push(`• ${p.label}: ${p.status} (${formatValue(p.value, p.unit)} vs ${p.comparator} ${formatValue(p.threshold, p.unit)})`);
    }
    const url = appUrl();
    if (url) lines.push("", `${url}/thesis/${thesis.id}`);
    lines.push("", `Send /stop ${thesis.id} to unsubscribe.`);
    await sendMessage(String(chatId), lines.join("\n"));
  } else {
    await sendMessage(String(chatId), "Hi! Open a saved thesis in Premise and tap 'Get Telegram alerts' to link it here.");
  }
  return NextResponse.json({ ok: true });
}
