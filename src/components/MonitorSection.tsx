"use client";

import Link from "next/link";
import { useState } from "react";
import type { Thesis } from "@/lib/premise";
import type { AppStatus } from "./PremiseApp";
import { ErrorBox, Spinner } from "./ui";

/** "Save & monitor": stores the thesis, takes the first snapshot, offers the Telegram link. */
export function MonitorSection({ thesis, status }: { thesis: Thesis; status: AppStatus | null }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; telegramLink: string | null } | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/theses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ thesis }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `HTTP ${res.status}`);
      setSaved({ id: json.thesis.id, telegramLink: json.telegramLink });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const available = status?.monitoring ?? false;
  return (
    <section className="rounded-xl border border-line bg-panel p-4 sm:p-5" aria-labelledby="monitor-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-xl">
          <h3 id="monitor-heading" className="font-semibold">
            Tripwires: get told when a reason breaks
          </h3>
          <p className="mt-0.5 text-sm text-muted">
            Every 6 hours Premise re-checks saved theses, stores a snapshot of every premise, and sends a Telegram message when one changes state, with the
            number, the threshold and the CMC endpoint it came from.
          </p>
        </div>
        {!saved && (
          <button
            type="button"
            onClick={save}
            disabled={saving || !available}
            className="inline-flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-4 py-2 text-sm font-semibold text-accent hover:bg-accent/20 disabled:opacity-40"
          >
            {saving && <Spinner />} Save &amp; monitor
          </button>
        )}
      </div>
      {!available && status && <p className="mt-3 text-xs text-faint">Monitoring isn&apos;t configured on this deployment (no database).</p>}
      {error && (
        <div className="mt-3">
          <ErrorBox title="Couldn't save" message={error} />
        </div>
      )}
      {saved && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-intact/30 bg-intact/5 px-4 py-3 text-sm">
          <span className="text-intact">✓ Saved. The first snapshot has been taken.</span>
          <Link href={`/thesis/${saved.id}`} className="font-medium text-accent hover:text-text">
            Open monitoring page →
          </Link>
          {saved.telegramLink ? (
            <a href={saved.telegramLink} target="_blank" rel="noreferrer" className="rounded-md bg-[#229ED9] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
              Get Telegram alerts
            </a>
          ) : (
            <span className="text-xs text-faint">Telegram alerts aren&apos;t configured on this deployment.</span>
          )}
        </div>
      )}
    </section>
  );
}
