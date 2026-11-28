/**
 * Registers the Telegram webhook for the deployed app.
 *   PREMISE_APP_URL=https://premise-rho.vercel.app npm run telegram-setup
 * Uses TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET (or CRON_SECRET) from .env.local;
 * the deployment must have the same secret configured.
 */
import { getBotUsername, setWebhook, webhookSecret } from "../src/lib/telegram";

async function main() {
  const url = process.env.PREMISE_APP_URL?.replace(/\/$/, "");
  const secret = webhookSecret();
  if (!url || !secret || !process.env.TELEGRAM_BOT_TOKEN) {
    console.error("Need PREMISE_APP_URL, TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET or CRON_SECRET");
    process.exit(1);
  }
  await setWebhook(`${url}/api/telegram/webhook`, secret);
  console.log(`Webhook set to ${url}/api/telegram/webhook for @${await getBotUsername()}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
