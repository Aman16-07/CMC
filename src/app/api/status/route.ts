import { NextResponse, connection } from "next/server";
import { CATALOG, enabledMetrics } from "@/lib/catalog";
import { isSampleMode, loadSampleFixtures } from "@/lib/cmc/client";
import { llmConfigured } from "@/lib/llm/client";
import { PRESETS } from "@/lib/presets";
import { monitoringAvailable } from "@/lib/store";

/** GET -> what this deployment can do (live vs sample data, LLM, catalog, presets). */
export async function GET() {
  await connection();
  const sample = isSampleMode();
  const fixtures = sample ? await loadSampleFixtures() : null;
  const enabled = new Set(enabledMetrics().map((m) => m.id));
  return NextResponse.json({
    cmc: sample ? "sample" : "live",
    sampleRecordedAt: fixtures?.recordedAt ?? null,
    llm: llmConfigured(),
    monitoring: monitoringAvailable(),
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    catalog: Object.values(CATALOG).map((m) => ({ ...m, enabled: enabled.has(m.id) })),
    presets: PRESETS,
  });
}
