/**
 * Commercial regression: run an approved policy and test suite against two revisions without
 * changing the expected commercial behaviour (same policy; expectations still derived independently
 * from each revision's actual customer activity and domain facts).
 */
import { createRepositoryConnector } from "../repository/connector";
import { executeAppLevel, type AcceptanceScenario, type AppLevelResult } from "./run";
import type { CommercialPolicy } from "./policy";

export type RevisionChange =
  | "unchanged_pass"
  | "unchanged_fail"
  | "regression"
  | "resolved"
  | "new_billable_capability"
  | "newly_supported_not_billable"
  | "no_longer_supported"
  | "unsupported_on_both"
  | "inconclusive";

export interface RegressionRow {
  scenarioId: string;
  title: string;
  base: AppLevelResult;
  head: AppLevelResult;
  change: RevisionChange;
  note: string;
}

const UNSUPPORTED = "scenario_unsupported_on_revision";

function classify(base: AppLevelResult, head: AppLevelResult): { change: RevisionChange; note: string } {
  const bu = base.verdict === UNSUPPORTED;
  const hu = head.verdict === UNSUPPORTED;
  if (bu && hu) return { change: "unsupported_on_both", note: "the scenario is not supported by either revision" };
  if (bu) {
    const billable = (head.expected?.units ?? 0) > 0;
    return {
      change: billable ? "new_billable_capability" : "newly_supported_not_billable",
      note: `not supported on ${base.revision} (${base.reason}); on ${head.revision}: ${head.verdict}`,
    };
  }
  if (hu) return { change: "no_longer_supported", note: `${head.revision}: ${head.reason}` };
  if (base.verdict === "inconclusive" || head.verdict === "inconclusive") return { change: "inconclusive", note: base.reason ?? head.reason ?? "" };
  const bp = base.verdict === "passed";
  const hp = head.verdict === "passed";
  if (bp && hp) return { change: "unchanged_pass", note: "" };
  if (bp && !hp) return { change: "regression", note: `${head.verdict} on ${head.revision}` };
  if (!bp && hp) return { change: "resolved", note: `${base.verdict} on ${base.revision}, passes on ${head.revision}` };
  const delta = (head.app?.units ?? 0) - (base.app?.units ?? 0);
  return { change: "unchanged_fail", note: `${base.verdict} → ${head.verdict}; application units ${delta >= 0 ? "+" : ""}${delta}` };
}

export function runAcrossRevisions(policy: CommercialPolicy, scenarios: AcceptanceScenario[], baseRef: string, headRef: string) {
  const rows: RegressionRow[] = scenarios.map((s) => {
    const base = executeAppLevel(policy, s, baseRef);
    const head = executeAppLevel(policy, s, headRef);
    return { scenarioId: s.id, title: s.title, base, head, ...classify(base, head) };
  });
  const connector = createRepositoryConnector({ allowedRepositories: [policy.repository] });
  const diff = connector.call("get_repository_diff", { repository: policy.repository, base: baseRef, head: headRef });
  const sourceChanges = diff.ok ? (diff.files as Array<{ path: string; status: string }>).map((f) => ({ path: f.path, status: f.status })) : [];
  return { policy: { policyId: policy.policyId, version: policy.version, hash: policy.hash }, baseRef, headRef, rows, sourceChanges };
}
