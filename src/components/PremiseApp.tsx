"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { MetricDef } from "@/lib/catalog";
import type { ThesisResult } from "@/lib/evaluate";
import type { ParseResult } from "@/lib/llm/parse";
import type { Thesis } from "@/lib/premise";
import type { Preset } from "@/lib/presets";
import { PremiseCard } from "./PremiseCard";
import { PremiseEditor } from "./PremiseEditor";
import { ReplaySection } from "./ReplaySection";
import { MonitorSection } from "./MonitorSection";
import { ErrorBox, SampleBanner, Spinner, StatusBadge, fmtTime } from "./ui";

export interface AppStatus {
  cmc: "live" | "sample";
  sampleRecordedAt: string | null;
  llm: boolean;
  monitoring: boolean;
  telegram: boolean;
  catalog: Array<MetricDef & { enabled: boolean }>;
  presets: Preset[];
}

interface ApiError {
  kind: string;
  message: string;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({ error: { kind: "network", message: `HTTP ${res.status}` } }));
  if (!res.ok) throw (json.error ?? { kind: "http", message: `HTTP ${res.status}` }) as ApiError;
  return json as T;
}

const PLACEHOLDER =
  "I hold SOL because alts are gaining on BTC, Solana DEX volume is growing, and the market isn't in extreme greed.";

export function PremiseApp() {
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [text, setText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<ApiError | null>(null);
  const [parseInfo, setParseInfo] = useState<Pick<ParseResult, "unmapped" | "rejected"> | null>(null);

  const [draft, setDraft] = useState<Thesis | null>(null);
  const [presetSlug, setPresetSlug] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const [result, setResult] = useState<ThesisResult | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<ApiError | null>(null);
  const [summary, setSummary] = useState<{ text: string; source: string } | null>(null);
  const workspace = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const scrollToWorkspace = () => setTimeout(() => workspace.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);

  async function evaluate(thesis: Thesis, slug: string | null) {
    setEvaluating(true);
    setEvalError(null);
    setSummary(null);
    try {
      const body = slug ? { preset: slug } : { thesis };
      const r = await post<ThesisResult>("/api/evaluate", body);
      setResult(r);
      post<{ text: string; source: string }>("/api/explain", body)
        .then(setSummary)
        .catch(() => setSummary(null));
    } catch (e) {
      setEvalError(e as ApiError);
    } finally {
      setEvaluating(false);
    }
  }

  function runPreset(p: Preset) {
    setText(p.thesis.text);
    setDraft(p.thesis);
    setPresetSlug(p.slug);
    setParseInfo(null);
    setParseError(null);
    setEditing(false);
    setResult(null);
    scrollToWorkspace();
    void evaluate(p.thesis, p.slug);
  }

  async function parse() {
    const t = text.trim() || PLACEHOLDER;
    if (!text.trim()) setText(t);
    setParsing(true);
    setParseError(null);
    setResult(null);
    setSummary(null);
    try {
      const r = await post<ParseResult>("/api/parse", { text: t });
      setDraft(r.thesis);
      setPresetSlug(null);
      setParseInfo({ unmapped: r.unmapped, rejected: r.rejected });
      setEditing(true);
      scrollToWorkspace();
    } catch (e) {
      setParseError(e as ApiError);
    } finally {
      setParsing(false);
    }
  }

  function editDraft(t: Thesis) {
    setDraft(t);
    setPresetSlug(null); // edited presets are evaluated as custom theses
  }

  const catalog = status?.catalog ?? [];

  return (
    <>
      {status?.cmc === "sample" && <SampleBanner recordedAt={status.sampleRecordedAt} />}
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid h-6 w-6 place-items-center rounded-md bg-accent/15 font-mono text-xs text-accent">P</span>
            Premise
          </Link>
          <div className="flex items-center gap-3 text-xs text-muted">
            {status && (
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 ring-1 ${status.cmc === "live" ? "text-intact ring-intact/30" : "text-strained ring-strained/30"}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${status.cmc === "live" ? "bg-intact" : "bg-strained"}`} />
                {status.cmc === "live" ? "Live CMC data" : "Sample data"}
              </span>
            )}
            <a className="hidden hover:text-text sm:inline" href="https://github.com/Aman16-07/premise" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1">
        <section className="grid-bg border-b border-line">
          <div className="mx-auto max-w-5xl px-4 pb-10 pt-12 sm:px-6 sm:pt-16">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">AI agent · CoinMarketCap API</p>
            <h1 className="mt-3 max-w-3xl text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Monitor why you hold, <span className="text-muted">not what it costs.</span>
            </h1>
            <p className="mt-4 max-w-2xl text-base text-muted sm:text-lg">
              Write your thesis in plain English. Premise turns each reason into a check against live CoinMarketCap data, replays it over 90 days, and alerts you when a reason breaks. Every verdict shows the exact API call behind it.
            </p>

            <div className="mt-8 rounded-xl border border-line bg-panel p-3 shadow-2xl shadow-black/40 sm:p-4">
              <label htmlFor="thesis" className="sr-only">
                Your thesis
              </label>
              <textarea
                id="thesis"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={PLACEHOLDER}
                rows={3}
                maxLength={2000}
                className="w-full resize-y bg-transparent text-base leading-relaxed text-text placeholder:text-faint focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                <p className="text-xs text-faint">
                  {status && !status.llm
                    ? "Custom theses need ANTHROPIC_API_KEY on this deployment. The presets below work without it."
                    : "Claude maps each reason to a fixed metric catalog. It never sees or judges the data."}
                </p>
                <button
                  type="button"
                  onClick={parse}
                  disabled={parsing || (status !== null && !status.llm)}
                  className="inline-flex items-center gap-2 rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {parsing && <Spinner />}
                  {parsing ? "Extracting premises…" : "Extract premises →"}
                </button>
              </div>
            </div>
            {parseError && (
              <div className="mt-3">
                <ErrorBox title="Couldn't parse that thesis" message={parseError.message} />
              </div>
            )}

            <div className="mt-8">
              <p className="text-xs font-medium uppercase tracking-wider text-faint">Or run a preset live, no login needed</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {(status?.presets ?? []).map((p) => (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => runPreset(p)}
                    className={`group rounded-xl border bg-panel p-4 text-left transition hover:border-accent/50 hover:bg-panel-2 ${presetSlug === p.slug ? "border-accent/60" : "border-line"}`}
                  >
                    <p className="font-semibold text-text">{p.title}</p>
                    <p className="mt-1 text-sm text-muted">{p.blurb}</p>
                    <p className="mt-3 font-mono text-[11px] text-accent group-hover:text-text">
                      {p.thesis.premises.length} premises · run live →
                    </p>
                  </button>
                ))}
                {!status && [0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-xl border border-line bg-panel" />)}
              </div>
            </div>
          </div>
        </section>

        <div ref={workspace} className="mx-auto max-w-5xl scroll-mt-4 px-4 py-10 sm:px-6">
          {!draft && <HowItWorks />}

          {draft && (
            <section aria-labelledby="premises-heading">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="font-mono text-xs text-faint">THESIS · {draft.asset}</p>
                  <h2 id="premises-heading" className="mt-1 max-w-3xl text-lg font-medium leading-snug text-text">
                    &ldquo;{draft.text}&rdquo;
                  </h2>
                </div>
                {!editing && (
                  <button type="button" onClick={() => setEditing(true)} className="text-xs font-medium text-accent hover:text-text">
                    Edit premises
                  </button>
                )}
              </div>

              {parseInfo && (parseInfo.unmapped.length > 0 || parseInfo.rejected.length > 0) && (
                <div className="mt-4 rounded-lg border border-line bg-panel px-4 py-3 text-sm text-muted">
                  {parseInfo.unmapped.map((u, i) => (
                    <p key={`u${i}`}>
                      <span className="font-medium text-text">Not checkable with CMC data:</span> &ldquo;{u.reason}&rdquo; ({u.why})
                    </p>
                  ))}
                  {parseInfo.rejected.map((r, i) => (
                    <p key={`r${i}`}>
                      <span className="font-medium text-text">Rejected proposal:</span> {r.premise.label} ({r.issues.map((x) => x.message).join("; ")})
                    </p>
                  ))}
                </div>
              )}

              {editing && (
                <div className="mt-5 rounded-xl border border-accent/30 bg-panel p-4">
                  <p className="mb-3 text-sm font-medium text-text">Confirm or edit the premises before checking</p>
                  <PremiseEditor thesis={draft} catalog={catalog} onChange={editDraft} />
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(false);
                        void evaluate(draft, presetSlug);
                      }}
                      disabled={evaluating || !draft.asset || draft.premises.some((p) => !p.label.trim() || !Number.isFinite(p.threshold))}
                      className="inline-flex items-center gap-2 rounded-lg bg-accent-strong px-4 py-2 text-sm font-semibold text-white hover:bg-accent disabled:opacity-40"
                    >
                      {evaluating && <Spinner />} Check against live CMC data →
                    </button>
                  </div>
                </div>
              )}

              {evaluating && !result && (
                <div className="mt-8 flex items-center gap-3 text-sm text-muted">
                  <Spinner className="text-accent" /> Fetching CoinMarketCap data and evaluating {draft.premises.length} premises…
                </div>
              )}
              {evalError && (
                <div className="mt-6">
                  <ErrorBox title="Evaluation failed" message={evalError.message} />
                </div>
              )}

              {result && (
                <div className={`mt-8 space-y-6 transition-opacity ${evaluating ? "opacity-50" : ""}`}>
                  <VerdictHeader result={result} summary={summary} />
                  <div className="grid items-start gap-4 lg:grid-cols-2">
                    {result.premises.map((r, i) => (
                      <PremiseCard key={`${r.premise.id}-${result.evaluatedAt}`} r={r} index={i} />
                    ))}
                  </div>
                  <ReplaySection key={`replay-${result.evaluatedAt}`} thesis={result.thesis} presetSlug={presetSlug} />
                  <MonitorSection thesis={result.thesis} status={status} />
                </div>
              )}
            </section>
          )}
        </div>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-6 text-xs text-faint sm:px-6">
          <p>Premise · data from the CoinMarketCap Pro API · not financial advice</p>
          <p className="font-mono">Build with CMC: API Hackathon · AI Agents &amp; Automation</p>
        </div>
      </footer>
    </>
  );
}

function VerdictHeader({ result, summary }: { result: ThesisResult; summary: { text: string; source: string } | null }) {
  const counts = result.premises.reduce<Record<string, number>>((a, p) => ((a[p.status] = (a[p.status] ?? 0) + 1), a), {});
  const calls = new Set(result.premises.flatMap((p) => p.evidence.map((e) => `${e.endpoint}?${JSON.stringify(e.params)}`))).size;
  return (
    <div className="rounded-xl border border-line bg-panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <StatusBadge status={result.verdict} size="lg" />
          <p className="text-sm text-muted">
            {result.thesis.asset} thesis · {Object.entries(counts).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(" · ")}
          </p>
        </div>
        <p className="font-mono text-[11px] text-faint">
          {calls} distinct CMC requests · evaluated {fmtTime(result.evaluatedAt)}
          {result.sample ? " · SAMPLE DATA" : ""}
        </p>
      </div>
      <div className="mt-4 border-t border-line pt-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-faint">Why{summary?.source === "template" ? " (computed summary)" : ""}</p>
        {summary ? (
          <p className="mt-1 text-sm leading-relaxed text-text">{summary.text}</p>
        ) : (
          <p className="mt-1 flex items-center gap-2 text-sm text-muted">
            <Spinner className="h-3 w-3" /> Summarising the evaluated numbers…
          </p>
        )}
      </div>
    </div>
  );
}

function HowItWorks() {
  const steps = [
    ["Thesis", "You write why you hold, in plain English."],
    ["Premises", "Claude maps each reason to a metric from a fixed catalog, plus a comparator and threshold. You confirm."],
    ["Evaluate", "Deterministic code calls up to 8 CMC endpoints and marks each premise intact, strained or broken."],
    ["Replay", "The same rules run on 90 days of CMC history, so you can see when each reason first broke."],
    ["Monitor", "Every 6 hours a job snapshots your premises and pings Telegram when one changes state."],
  ];
  return (
    <ol className="grid gap-3 sm:grid-cols-5">
      {steps.map(([t, d], i) => (
        <li key={t} className="rounded-xl border border-line bg-panel p-4">
          <p className="font-mono text-[11px] text-accent">0{i + 1}</p>
          <p className="mt-1 font-semibold">{t}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">{d}</p>
        </li>
      ))}
    </ol>
  );
}
