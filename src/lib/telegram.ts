/**
 * Minimal Telegram Bot API client for tripwire alerts.
 * Linking: the UI shows https://t.me/<bot>?start=<thesisId>; pressing Start sends
 * "/start <thesisId>" to our webhook, which stores the chat id for that thesis.
 */

const API = "https://api.telegram.org";

export function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

async function call<T>(method: string, body: Record<string, unknown>): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method} failed: ${json.description ?? res.status}`);
  return json.result as T;
}

let botUsername: Promise<string> | null = null;
export function getBotUsername(): Promise<string> {
  botUsername ??= call<{ username: string }>("getMe", {}).then((r) => r.username);
  return botUsername;
}

export async function deepLink(thesisId: string): Promise<string | null> {
  if (!telegramConfigured()) return null;
  try {
    return `https://t.me/${await getBotUsername()}?start=${encodeURIComponent(thesisId)}`;
  } catch {
    return null;
  }
}

export function sendMessage(chatId: string, text: string) {
  return call("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
}

export function setWebhook(url: string, secret: string) {
  return call("setWebhook", { url, secret_token: secret, allowed_updates: ["message"] });
}

/** Secret Telegram echoes in X-Telegram-Bot-Api-Secret-Token; derived from CRON_SECRET if unset. */
export function webhookSecret(): string | null {
  const s = process.env.TELEGRAM_WEBHOOK_SECRET ?? process.env.CRON_SECRET;
  return s ? s.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 256) : null;
}
