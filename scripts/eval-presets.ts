/**
 * Evaluate (and replay) the preset theses against live CMC data and print the verdicts.
 *   npm run eval-presets            # latest verdicts
 *   npm run eval-presets -- --replay
 */
import { evaluateThesis, replayThesis } from "../src/lib/evaluate";
import { formatValue } from "../src/lib/premise";
import { PRESETS } from "../src/lib/presets";

async function main() {
  const replay = process.argv.includes("--replay");
  for (const preset of PRESETS) {
    const r = await evaluateThesis(preset.thesis);
    console.log(`\n=== ${preset.title}  ->  ${r.verdict}${r.sample ? "  [SAMPLE DATA]" : ""}  (asOf ${r.asOf})`);
    for (const p of r.premises) {
      console.log(
        `  ${p.status.padEnd(11)} ${p.description.padEnd(58)} value=${formatValue(p.value, p.unit)}  band=±${p.band}`,
      );
      if (p.error) console.log(`      ! ${p.error.kind}: ${p.error.message}`);
      else console.log(`      ${p.formula}`);
      for (const e of p.evidence) {
        console.log(`      · ${e.endpoint} ${JSON.stringify(e.params)} ${e.field} = ${JSON.stringify(e.value)} @ ${e.dataTimestamp}${e.cached ? " (cached)" : ""}`);
      }
    }
    if (replay) {
      const rp = await replayThesis(preset.thesis, 90);
      console.log(`  replay ${rp.days[0]} .. ${rp.days.at(-1)}  price ${rp.price[0]?.toFixed(2)} -> ${rp.price.at(-1)?.toFixed(2)}`);
      for (const p of rp.premises) {
        const counts = p.statuses.reduce<Record<string, number>>((acc, s) => ((acc[s] = (acc[s] ?? 0) + 1), acc), {});
        console.log(`    ${p.description.padEnd(58)} first broken: ${p.firstBrokenDay ?? "never"}  ${JSON.stringify(counts)}${p.error ? `  ! ${p.error.message}` : ""}`);
      }
      const v = rp.verdicts.reduce<Record<string, number>>((acc, s) => ((acc[s] = (acc[s] ?? 0) + 1), acc), {});
      console.log(`    thesis verdicts over ${rp.days.length} days: ${JSON.stringify(v)}`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
