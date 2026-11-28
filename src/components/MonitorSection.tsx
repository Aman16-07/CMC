"use client";

import type { Thesis } from "@/lib/premise";
import type { AppStatus } from "./PremiseApp";

/** Placeholder until tripwire monitoring lands (build step 6). */
export function MonitorSection(props: { thesis: Thesis; status: AppStatus | null }) {
  void props;
  return null;
}
