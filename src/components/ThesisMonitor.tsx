"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { formatValue } from "@/lib/premise";
import type { SavedThesis, Snapshot } from "@/lib/store";
import { ErrorBox, STATUS_STYLE, Spinner, StatusBadge, fmtTime } from "./ui";

interface MonitorData {
  thesis: SavedThesis;
  snapshots: Snapshot[];
  telegram: { configured: boolean; link: string | null; linked: boolean };
}

export function ThesisMonitor({ id }: { id: string }) {
  const [data, setData] = useState<MonitorData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [lastCheck, setLastCheck] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/theses/${encodeURIComponent(id)}`, { cache: "no-store" });
    const json = await res.json();
    if (!res.ok) setError(json?.error?.message ?? `HTTP ${res.status}`);
    else setData(json);
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function checkNow() {
    setChecking(true);
    try {
      const res = await fetch(`/api/theses/${encodeURIComponent(id)}/check`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
      setLastCheck(json.changes ? `${json.changes} premise(s) changed state${json.alerted ? ", Telegram alert sent" : ""}.` : "No premise changed state.");
      await load();
    } catch (e) {
      setLastCheck((e as Error).message);
    } finally {
      setChecking(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
      <Link href="/" className="text-xs text-muted hover:text-text">
        ← Premise
      </Link>
      {error && (
        <div className="mt-6">
          <ErrorBox title="Couldn't load this thesis" message={error} />
        </div>
      )}
      {!data && !error && (
        <p className="mt-10 flex items-center gap-2 text-sm text-muted">
          <Spinner /> Loading snapshots…
        </p>
      )}
      {data && (
        <>
          <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-3xl">
              <p className="font-mono text-xs text-faint">MONITORED THESIS · {data.thesis.asset}</p>
              <h1 className="mt-1 text-xl font-medium leading-snug">&ldquo;{data.thesis.text}&rdquo;</h1>
              <p className="mt-2 text-xs text-faint">
                Saved {fmtTime(data.thesis.createdAt)} · last checked {fmtTime(data.thesis.lastCheckedAt)} · scheduled every 6h
              </p>
            </div>
            {data.thesis.lastVerdict && <StatusBadge status={data.thesis.lastVerdict} size="lg" />}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-panel p-4 text-sm">
            <button
              type="button"
              onClick={checkNow}
              disabled={checking}
              className="inline-flex items-center gap-2 rounded-lg bg-accent-strong px-4 py-2 font-semibold text-white hover:bg-accent disabled:opacity-50"
            >
              {checking && <Spinner />} Run tripwire now
            </button>
            {data.telegram.linked ? (
              <span className="text-intact">✓ Telegram alerts linked</span>
            ) : data.telegram.link ? (
              <a href={data.telegram.link} target="_blank" rel="noreferrer" className="rounded-md bg-[#229ED9] px-3 py-2 text-xs font-semibold text-white hover:opacity-90">
                Get Telegram alerts
              </a>
            ) : (
              <span className="text-xs text-faint">Telegram isn&apos;t configured on this deployment.</span>
            )}
            {lastCheck && <span className="text-muted">{lastCheck}</span>}
          </div>

          <h2 className="mt-8 text-sm font-semibold">Snapshots ({data.snapshots.length})</h2>
          <p className="mt-0.5 text-xs text-muted">Newest first. A row is highlighted when a premise changed state.</p>
          <div className="mt-3 overflow-x-auto rounded-xl border border-line">
            <table className="tabular w-full min-w-[640px] text-left text-xs">
              <thead className="bg-panel-2 text-faint">
                <tr>
                  <th className="px-3 py-2 font-medium">Taken</th>
                  <th className="px-3 py-2 font-medium">Verdict</th>
                  {data.thesis.premises.map((p) => (
                    <th key={p.id} className="px-3 py-2 font-medium">
                      {p.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.snapshots.map((s, i) => {
                  const prev = data.snapshots[i + 1];
                  const changed = prev && s.premises.some((p) => prev.premises.find((q) => q.id === p.id)?.status !== p.status);
                  return (
                    <tr key={s.id} className={`border-t border-line align-top ${changed ? "bg-accent/5" : ""}`}>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-muted">{fmtTime(s.takenAt)}</td>
                      <td className="px-3 py-2">
                        <span className={STATUS_STYLE[s.verdict].text}>{s.verdict}</span>
                        {s.alerted && <span className="ml-1 text-[10px] text-faint">· alerted</span>}
                      </td>
                      {data.thesis.premises.map((tp) => {
                        const p = s.premises.find((x) => x.id === tp.id);
                        if (!p) return <td key={tp.id} />;
                        return (
                          <td key={tp.id} className="px-3 py-2">
                            <span className={STATUS_STYLE[p.status].text}>{p.status}</span>
                            <span className="ml-1 font-mono text-muted">{formatValue(p.value, p.unit)}</span>
                            {p.source && <div className="mt-0.5 truncate font-mono text-[10px] text-faint">{p.source.endpoint}</div>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.snapshots.find((s) => s.summary) && (
            <div className="mt-6 rounded-xl border border-line bg-panel p-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-faint">Latest change explained</p>
              <p className="mt-1 text-sm">{data.snapshots.find((s) => s.summary)!.summary}</p>
            </div>
          )}
        </>
      )}
    </main>
  );
}
