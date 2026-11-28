import { describe, expect, it } from "vitest";
import { aggregate, classify, firstBroken, headroom, holds, strainBand, transitions } from "../evaluator";

describe("holds", () => {
  it("uses strict comparison", () => {
    expect(holds(58.2, "<", 57)).toBe(false);
    expect(holds(56.9, "<", 57)).toBe(true);
    expect(holds(57, "<", 57)).toBe(false);
    expect(holds(57, ">", 57)).toBe(false);
    expect(holds(57.01, ">", 57)).toBe(true);
  });
});

describe("strainBand", () => {
  it("is 10% of |threshold|", () => {
    expect(strainBand(60)).toBeCloseTo(6);
    expect(strainBand(-20)).toBeCloseTo(2);
  });
  it("never drops below the metric floor", () => {
    expect(strainBand(0, 1)).toBe(1);
    expect(strainBand(2, 1)).toBe(1);
    expect(strainBand(50, 1)).toBeCloseTo(5);
  });
});

describe("classify", () => {
  it("BROKEN when the condition fails", () => {
    expect(classify(58.2, "<", 57)).toBe("BROKEN");
    expect(classify(80, "<", 75)).toBe("BROKEN");
    expect(classify(-3, ">", 0, 1)).toBe("BROKEN");
  });

  it("BROKEN exactly on the threshold", () => {
    expect(classify(75, "<", 75)).toBe("BROKEN");
  });

  it("STRAINED when satisfied but within 10% of the threshold", () => {
    // threshold 60, band 6 -> 54..60 is strained for "<"
    expect(classify(55, "<", 60)).toBe("STRAINED");
    expect(classify(54, "<", 60)).toBe("STRAINED"); // boundary is inclusive
    expect(classify(53.9, "<", 60)).toBe("INTACT");
    // ">" side: threshold 100, band 10 -> 100..110 strained
    expect(classify(105, ">", 100)).toBe("STRAINED");
    expect(classify(110.5, ">", 100)).toBe("INTACT");
  });

  it("uses the floor for zero thresholds", () => {
    // "outperforming BTC" = change > 0 with 1pp floor
    expect(classify(0.4, ">", 0, 1)).toBe("STRAINED");
    expect(classify(1.5, ">", 0, 1)).toBe("INTACT");
    expect(classify(0.4, ">", 0, 0)).toBe("INTACT");
  });

  it("handles negative thresholds", () => {
    // "drawdown no worse than -20%": value > -20, band 2 -> -20..-18 strained
    expect(classify(-19, ">", -20)).toBe("STRAINED");
    expect(classify(-10, ">", -20)).toBe("INTACT");
    expect(classify(-21, ">", -20)).toBe("BROKEN");
  });

  it("boolean metrics (threshold 0.5) never strain", () => {
    expect(classify(1, ">", 0.5, 0)).toBe("INTACT");
    expect(classify(0, ">", 0.5, 0)).toBe("BROKEN");
    expect(classify(0, "<", 0.5, 0)).toBe("INTACT");
  });

  it("UNAVAILABLE for missing values", () => {
    expect(classify(null, "<", 57)).toBe("UNAVAILABLE");
    expect(classify(undefined, "<", 57)).toBe("UNAVAILABLE");
    expect(classify(NaN, "<", 57)).toBe("UNAVAILABLE");
    expect(classify(Infinity, "<", 57)).toBe("UNAVAILABLE");
  });
});

describe("headroom", () => {
  it("is signed distance in band units", () => {
    expect(headroom(54, "<", 60)).toBeCloseTo(1);
    expect(headroom(57, "<", 60)).toBeCloseTo(0.5);
    expect(headroom(66, "<", 60)).toBeCloseTo(-1);
    expect(headroom(120, ">", 100)).toBeCloseTo(2);
  });
});

describe("aggregate", () => {
  it("any BROKEN -> BROKEN", () => {
    expect(aggregate(["INTACT", "BROKEN", "STRAINED"])).toBe("BROKEN");
    expect(aggregate(["UNAVAILABLE", "BROKEN"])).toBe("BROKEN");
  });
  it("else any STRAINED -> STRAINED", () => {
    expect(aggregate(["INTACT", "STRAINED"])).toBe("STRAINED");
  });
  it("all intact -> INTACT, ignoring unavailable", () => {
    expect(aggregate(["INTACT", "INTACT"])).toBe("INTACT");
    expect(aggregate(["INTACT", "UNAVAILABLE"])).toBe("INTACT");
  });
  it("nothing evaluable -> UNKNOWN", () => {
    expect(aggregate(["UNAVAILABLE"])).toBe("UNKNOWN");
    expect(aggregate([])).toBe("UNKNOWN");
  });
});

describe("firstBroken / transitions", () => {
  const s = ["INTACT", "STRAINED", "UNAVAILABLE", "BROKEN", "BROKEN", "INTACT"] as const;
  it("finds the first broken index", () => {
    expect(firstBroken([...s])).toBe(3);
    expect(firstBroken(["INTACT"])).toBe(-1);
  });
  it("lists state changes, skipping gaps", () => {
    expect(transitions([...s])).toEqual([
      { index: 1, from: "INTACT", to: "STRAINED" },
      { index: 3, from: "STRAINED", to: "BROKEN" },
      { index: 5, from: "BROKEN", to: "INTACT" },
    ]);
  });
});
