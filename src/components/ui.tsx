import type { PremiseStatus, ThesisVerdict } from "@/lib/evaluator";

export type AnyStatus = PremiseStatus | ThesisVerdict;

export const STATUS_STYLE: Record<AnyStatus, { text: string; bg: string; ring: string; dot: string; label: string }> = {
  INTACT: { text: "text-intact", bg: "bg-intact/10", ring: "ring-intact/30", dot: "bg-intact", label: "Intact" },
  STRAINED: { text: "text-strained", bg: "bg-strained/10", ring: "ring-strained/30", dot: "bg-strained", label: "Strained" },
  BROKEN: { text: "text-broken", bg: "bg-broken/10", ring: "ring-broken/30", dot: "bg-broken", label: "Broken" },
  UNAVAILABLE: { text: "text-na", bg: "bg-na/10", ring: "ring-na/30", dot: "bg-na", label: "Unavailable" },
  UNKNOWN: { text: "text-na", bg: "bg-na/10", ring: "ring-na/30", dot: "bg-na", label: "Unknown" },
};

export function StatusBadge({ status, size = "sm" }: { status: AnyStatus; size?: "sm" | "lg" }) {
  const s = STATUS_STYLE[status];
  const pad = size === "lg" ? "px-3 py-1.5 text-sm" : "px-2 py-0.5 text-[11px]";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full font-semibold uppercase tracking-wider ring-1 ${s.text} ${s.bg} ${s.ring} ${pad}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent align-[-2px] ${className}`}
      role="status"
      aria-label="Loading"
    />
  );
}

export function ErrorBox({ title, message }: { title: string; message: string }) {
  return (
    <div className="rounded-lg border border-broken/30 bg-broken/5 px-4 py-3 text-sm" role="alert">
      <p className="font-semibold text-broken">{title}</p>
      <p className="mt-1 text-muted">{message}</p>
    </div>
  );
}

export function SampleBanner({ recordedAt }: { recordedAt: string | null }) {
  return (
    <div className="border-b border-strained/30 bg-strained/10 px-4 py-2 text-center text-xs text-strained sm:text-sm" role="status">
      <strong className="font-semibold">SAMPLE DATA.</strong> No CoinMarketCap API key is configured, so every number is a
      recorded real CMC response{recordedAt ? ` from ${new Date(recordedAt).toUTCString()}` : ""}, not live data. Evidence
      cards are tagged <span className="font-mono">sample</span>.
    </div>
  );
}

export function fmtTime(iso: string | undefined | null): string {
  if (!iso) return "n/a";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}
