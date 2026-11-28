import { describe, expect, it } from "vitest";
import type { SavedThesis, SnapshotPremise } from "../store";
import { diffSnapshots, formatAlert, formatChangeLine } from "../tripwire";

const dom = (status: SnapshotPremise["status"], value: number | null): SnapshotPremise => ({
  id: "alts",
  label: "alts gaining on BTC",
  description: "BTC dominance < 57.00%",
  status,
  value,
  threshold: 57,
  comparator: "<",
  unit: "%",
  source: { endpoint: "/v1/global-metrics/quotes/latest", field: "data.btc_dominance", dataTimestamp: "2026-12-03T06:00:00.000Z" },
});

const fg = (status: SnapshotPremise["status"], value: number): SnapshotPremise => ({
  id: "fg",
  label: "no extreme greed",
  description: "Fear & Greed index < 75.00",
  status,
  value,
  threshold: 75,
  comparator: "<",
  unit: "index",
  source: { endpoint: "/v3/fear-and-greed/latest", field: "data.value", dataTimestamp: "2026-12-03T05:45:00.000Z" },
});

describe("diffSnapshots", () => {
  it("no previous snapshot -> no changes (first snapshot never alerts)", () => {
    expect(diffSnapshots(null, [dom("BROKEN", 58.2)])).toEqual([]);
  });

  it("reports status changes only", () => {
    const changes = diffSnapshots([dom("STRAINED", 56.4), fg("INTACT", 40)], [dom("BROKEN", 58.2), fg("INTACT", 45)]);
    expect(changes).toHaveLength(1);
    expect(changes[0].previous.status).toBe("STRAINED");
    expect(changes[0].current.status).toBe("BROKEN");
  });

  it("ignores UNAVAILABLE on either side so transient API errors don't alert", () => {
    expect(diffSnapshots([dom("INTACT", 50)], [dom("UNAVAILABLE", null)])).toEqual([]);
    expect(diffSnapshots([dom("UNAVAILABLE", null)], [dom("BROKEN", 58.2)])).toEqual([]);
  });

  it("ignores premises that are new in the current snapshot", () => {
    expect(diffSnapshots([fg("INTACT", 40)], [fg("INTACT", 40), dom("BROKEN", 58.2)])).toEqual([]);
  });
});

describe("alert formatting", () => {
  it("matches the spec's tripwire message shape", () => {
    expect(formatChangeLine("SOL", dom("BROKEN", 58.2), "2026-12-03T06:00:12Z")).toBe(
      "SOL thesis: premise 'alts gaining on BTC' BROKEN — BTC dominance 58.20% > 57.00% (source: /v1/global-metrics/quotes/latest, 2026-12-03 06:00 UTC)",
    );
  });

  it("shows the real relation when a '>' premise breaks", () => {
    const p: SnapshotPremise = { ...fg("BROKEN", 20), comparator: ">", threshold: 25, description: "Fear & Greed index > 25.00" };
    expect(formatChangeLine("ETH", p, "2026-12-03T06:00:00Z")).toContain("Fear & Greed index 20.00 < 25.00");
  });

  it("builds a full alert with previous state, verdict, summary and link", () => {
    const thesis = { id: "abc", asset: "SOL" } as SavedThesis;
    const msg = formatAlert(
      thesis,
      { verdict: "BROKEN", takenAt: "2026-12-03T06:00:00Z" },
      [{ current: dom("BROKEN", 58.2), previous: dom("STRAINED", 56.4) }],
      "BTC dominance moved above the limit.",
      "https://premise.example",
    );
    expect(msg).toContain("(was STRAINED)");
    expect(msg).toContain("Overall: BROKEN");
    expect(msg).toContain("BTC dominance moved above the limit.");
    expect(msg).toContain("https://premise.example/thesis/abc");
  });
});
