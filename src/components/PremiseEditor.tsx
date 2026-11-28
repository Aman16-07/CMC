"use client";

import type { MetricDef, MetricId } from "@/lib/catalog";
import type { Premise, Thesis } from "@/lib/premise";

type CatalogEntry = MetricDef & { enabled: boolean };

const input =
  "w-full rounded-md border border-line bg-bg px-2.5 py-1.5 text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none";
const label = "block text-[11px] font-medium uppercase tracking-wider text-faint";

function blankPremise(n: number, metric: CatalogEntry): Premise {
  return {
    id: `p${n}`,
    label: "",
    metric: metric.id,
    comparator: ">",
    threshold: 0,
    window_days: metric.params.windowDays?.default ?? null,
  };
}

/** Lets the user confirm or edit the LLM's proposed premises before anything is evaluated. */
export function PremiseEditor({
  thesis,
  catalog,
  onChange,
}: {
  thesis: Thesis;
  catalog: CatalogEntry[];
  onChange: (t: Thesis) => void;
}) {
  const enabled = catalog.filter((c) => c.enabled);
  const byId = new Map(catalog.map((c) => [c.id, c]));

  const update = (i: number, patch: Partial<Premise>) => {
    const premises = thesis.premises.map((p, j) => (j === i ? { ...p, ...patch } : p));
    onChange({ ...thesis, premises });
  };
  const remove = (i: number) => onChange({ ...thesis, premises: thesis.premises.filter((_, j) => j !== i) });
  const add = () => {
    if (thesis.premises.length >= 5 || !enabled.length) return;
    const nextId = Math.max(0, ...thesis.premises.map((p) => Number(p.id.replace(/\D/g, "")) || 0)) + 1;
    onChange({ ...thesis, premises: [...thesis.premises, blankPremise(nextId, enabled[0])] });
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-28">
          <label className={label} htmlFor="thesis-asset">
            Asset
          </label>
          <input
            id="thesis-asset"
            className={`${input} mt-1 font-mono uppercase`}
            value={thesis.asset}
            maxLength={20}
            onChange={(e) => onChange({ ...thesis, asset: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
          />
        </div>
        <p className="pb-2 text-xs text-muted">Each premise is a metric from the fixed CMC catalog, a comparator and a threshold. Edit anything before checking.</p>
      </div>

      {thesis.premises.map((p, i) => {
        const def = byId.get(p.metric);
        return (
          <fieldset key={p.id} className="rounded-lg border border-line bg-panel-2/50 p-3">
            <legend className="sr-only">Premise {i + 1}</legend>
            <div className="flex items-start gap-2">
              <span className="mt-2 font-mono text-[11px] text-faint">{i + 1}</span>
              <div className="flex-1 space-y-2.5">
                <div>
                  <label className={label} htmlFor={`${p.id}-label`}>
                    Reason (your words)
                  </label>
                  <input
                    id={`${p.id}-label`}
                    className={`${input} mt-1`}
                    value={p.label}
                    maxLength={120}
                    placeholder="e.g. alts are gaining on BTC"
                    onChange={(e) => update(i, { label: e.target.value })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-[2fr_auto_1fr]">
                  <div className="col-span-2 sm:col-span-1">
                    <label className={label} htmlFor={`${p.id}-metric`}>
                      Metric
                    </label>
                    <select
                      id={`${p.id}-metric`}
                      className={`${input} mt-1`}
                      value={p.metric}
                      onChange={(e) => {
                        const m = byId.get(e.target.value as MetricId);
                        update(i, {
                          metric: e.target.value as MetricId,
                          window_days: m?.params.windowDays?.default ?? null,
                          threshold: m?.unit === "bool" ? 0.5 : p.threshold,
                        });
                      }}
                    >
                      {enabled.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} ({m.unit})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={label} htmlFor={`${p.id}-cmp`}>
                      Must be
                    </label>
                    <select
                      id={`${p.id}-cmp`}
                      className={`${input} mt-1 font-mono`}
                      value={p.comparator}
                      onChange={(e) => update(i, { comparator: e.target.value as ">" | "<" })}
                    >
                      <option value=">">&gt; above</option>
                      <option value="<">&lt; below</option>
                    </select>
                  </div>
                  <div>
                    <label className={label} htmlFor={`${p.id}-thr`}>
                      Threshold {def ? `(${def.unit})` : ""}
                    </label>
                    <input
                      id={`${p.id}-thr`}
                      type="number"
                      step="any"
                      className={`${input} tabular mt-1 font-mono`}
                      value={Number.isFinite(p.threshold) ? p.threshold : ""}
                      onChange={(e) => update(i, { threshold: e.target.value === "" ? NaN : Number(e.target.value) })}
                    />
                  </div>
                </div>
                {def && (def.params.asset || def.params.windowDays || def.params.category || def.params.dex) && (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {def.params.asset && (
                      <div>
                        <label className={label} htmlFor={`${p.id}-asset`}>
                          Asset
                        </label>
                        <input
                          id={`${p.id}-asset`}
                          className={`${input} mt-1 font-mono uppercase`}
                          placeholder={thesis.asset}
                          value={p.asset ?? ""}
                          onChange={(e) => update(i, { asset: e.target.value.toUpperCase() || null })}
                        />
                      </div>
                    )}
                    {def.params.windowDays && (
                      <div>
                        <label className={label} htmlFor={`${p.id}-win`}>
                          Window (days)
                        </label>
                        <input
                          id={`${p.id}-win`}
                          type="number"
                          min={def.params.windowDays.min}
                          max={def.params.windowDays.max}
                          className={`${input} tabular mt-1 font-mono`}
                          value={p.window_days ?? def.params.windowDays.default}
                          onChange={(e) => update(i, { window_days: Number(e.target.value) })}
                        />
                      </div>
                    )}
                    {def.params.category && (
                      <div className="col-span-2">
                        <label className={label} htmlFor={`${p.id}-cat`}>
                          CMC category
                        </label>
                        <input
                          id={`${p.id}-cat`}
                          className={`${input} mt-1`}
                          placeholder="e.g. Layer 1"
                          value={p.category ?? ""}
                          onChange={(e) => update(i, { category: e.target.value || null })}
                        />
                      </div>
                    )}
                    {def.params.dex && (
                      <>
                        <div>
                          <label className={label} htmlFor={`${p.id}-net`}>
                            Network
                          </label>
                          <input
                            id={`${p.id}-net`}
                            className={`${input} mt-1 font-mono`}
                            placeholder="solana"
                            value={p.network ?? ""}
                            onChange={(e) => update(i, { network: e.target.value.toLowerCase() || null })}
                          />
                        </div>
                        <div>
                          <label className={label} htmlFor={`${p.id}-dex`}>
                            DEX
                          </label>
                          <input
                            id={`${p.id}-dex`}
                            className={`${input} mt-1 font-mono`}
                            placeholder="raydium"
                            value={p.dex ?? ""}
                            onChange={(e) => update(i, { dex: e.target.value.toLowerCase() || null })}
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}
                {def && <p className="text-[11px] leading-relaxed text-faint">{def.description}</p>}
              </div>
              <button
                type="button"
                onClick={() => remove(i)}
                disabled={thesis.premises.length <= 1}
                className="rounded p-1 text-faint hover:bg-broken/10 hover:text-broken disabled:opacity-30"
                aria-label={`Remove premise ${i + 1}`}
              >
                ✕
              </button>
            </div>
          </fieldset>
        );
      })}
      {thesis.premises.length < 5 && (
        <button type="button" onClick={add} className="text-xs font-medium text-accent hover:text-text">
          + Add premise
        </button>
      )}
    </div>
  );
}
