/**
 * Records the real CMC responses needed to evaluate + replay every preset, and writes them
 * to src/fixtures/cmc-sample.json. Used only when a deployment has no CMC_API_KEY, and the
 * UI labels every number from it as SAMPLE DATA.
 *   npm run record-fixtures
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { clearCmcCache, setRecorder, type SampleFixtures } from "../src/lib/cmc/client";
import { evaluateThesis, replayThesis } from "../src/lib/evaluate";
import { PRESETS } from "../src/lib/presets";

const key = process.env.CMC_API_KEY;
if (!key) {
  console.error("CMC_API_KEY not set (expected in .env.local)");
  process.exit(1);
}

/** /v1/cryptocurrency/categories is large; keep only categories the presets reference. */
function shrink(callKey: string, body: unknown): unknown {
  if (!callKey.startsWith("/v1/cryptocurrency/categories")) return body;
  const wanted = new Set(PRESETS.flatMap((p) => p.thesis.premises.map((q) => q.category?.toLowerCase()).filter(Boolean)));
  const b = body as { status: unknown; data: Array<{ name: string }> };
  return { ...b, data: b.data.filter((c) => wanted.has(c.name.toLowerCase())) };
}

async function main() {
  const responses: SampleFixtures["responses"] = {};
  setRecorder((callKey, httpStatus, body) => {
    responses[callKey] = { httpStatus, body: shrink(callKey, body) };
  });
  clearCmcCache();
  const asOf = new Date();
  for (const preset of PRESETS) {
    const r = await evaluateThesis(preset.thesis, asOf);
    const rp = await replayThesis(preset.thesis, 90, asOf);
    console.log(`${preset.slug}: ${r.verdict}, replay ${rp.days.length} days`);
  }
  setRecorder(null);
  const fixtures: SampleFixtures = {
    recordedAt: asOf.toISOString(),
    note: "Real CoinMarketCap Pro API responses recorded by scripts/record-fixtures.ts. Served ONLY when CMC_API_KEY is not configured, and labeled as sample data in the UI. The categories list is filtered to the categories the presets use.",
    responses,
  };
  const json = JSON.stringify(fixtures).split(key!).join("<redacted>");
  const out = path.resolve("src/fixtures/cmc-sample.json");
  writeFileSync(out, json + "\n");
  console.log(`wrote ${Object.keys(responses).length} responses (${(json.length / 1024).toFixed(0)} KB) to ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
