import type { PolicyRules } from "@/lib/compiler/policy";

const PRICE = new Set(["unitPriceCents", "fixedFeeCents", "includedUnitsPerPeriod", "overageUnitCents"]);

/** Builds rules with provenance for tests ("promise" for prices, "decision:1" otherwise, "unresolved" for undecided). */
export function rules(kind: "reportflow" | "resolveai" | "creditstack", values: Record<string, unknown>): PolicyRules {
  const dims = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, { value: v, provenance: v === "undecided" ? "unresolved" : PRICE.has(k) ? "promise" : "decision:1" }]),
  );
  return { kind, ...dims } as unknown as PolicyRules;
}

export const RF = (billableUnit: string) => rules("reportflow", { unitPriceCents: 100, billableUnit, duplicateNotifications: "not_billable" });

export const RA = (p: {
  confirmedAutonomous: boolean;
  approvedAIExecution: boolean;
  assumedResolutionAfterSilence: boolean;
  humanTakeover: boolean;
  agentClosedAfterAIAnswer: boolean;
  reopenWithinWindowVoids: boolean;
  silenceHours?: number;
  verificationWindowHours?: number;
  billableUnit?: string;
  eligibilityTime?: string;
}) =>
  rules("resolveai", {
    unitPriceCents: 200,
    billableUnit: p.billableUnit ?? "issue",
    confirmedAutonomous: p.confirmedAutonomous,
    approvedAIExecution: p.approvedAIExecution,
    assumedResolutionAfterSilence: p.assumedResolutionAfterSilence,
    silenceHours: p.silenceHours ?? 24,
    humanTakeover: p.humanTakeover,
    agentClosedAfterAIAnswer: p.agentClosedAfterAIAnswer,
    reopenWithinWindowVoids: p.reopenWithinWindowVoids,
    verificationWindowHours: p.verificationWindowHours ?? 24,
    eligibilityTime: p.eligibilityTime ?? "event_time",
    duplicateClosures: "not_billable",
  });

export const CS = (creditUnit: string, failedAttemptsConsume: unknown = true, automaticRetriesConsume: unknown = true) =>
  rules("creditstack", { creditUnit, failedAttemptsConsume, automaticRetriesConsume, fixedFeeCents: 2000, includedUnitsPerPeriod: 100, overageUnitCents: 20 });
