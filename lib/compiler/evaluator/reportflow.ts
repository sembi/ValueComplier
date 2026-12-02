/**
 * ReportFlow expectation from scenario intent (actions) only. Its own request/execution model:
 * it never imports the application or reads its usage ledger.
 */
import type { ConcreteRules, UnitEvaluation } from "./types";

type A = Record<string, unknown>;

export function evaluateReportFlow(rules: ConcreteRules, actions: readonly A[]): UnitEvaluation {
  const requestOf = new Map<string, string>();
  const requestBilled = new Set<string>();
  const executionBilled = new Set<string>();
  const unitsByStep: Record<number, number> = {};
  const explanation: string[] = [];
  const add = (step: number, why: string) => {
    unitsByStep[step] = (unitsByStep[step] ?? 0) + 1;
    explanation.push(`step ${step}: +1 — ${why}`);
  };

  actions.forEach((a, step) => {
    switch (a.type) {
      case "submit_report_request":
        requestOf.set(String(a.execution), String(a.request));
        break;
      case "replay_execution": {
        const req = requestOf.get(String(a.source));
        if (req !== undefined) requestOf.set(String(a.execution), req);
        break;
      }
      case "complete_execution": {
        if (a.outcome !== "succeeded") break;
        const exe = String(a.execution);
        const req = requestOf.get(exe) ?? `?${exe}`;
        if (rules.billableUnit === "successful_execution") {
          if (!executionBilled.has(exe)) {
            executionBilled.add(exe);
            add(step, `execution ${exe} succeeded (per successful execution)`);
          }
        } else if (!requestBilled.has(req)) {
          requestBilled.add(req);
          add(step, `first successful execution (${exe}) of request ${req}`);
        } else {
          explanation.push(`step ${step}: +0 — execution ${exe} succeeded but request ${req} was already billed`);
        }
        break;
      }
      case "redeliver_notification":
        explanation.push(`step ${step}: +0 — notification redelivery (duplicates not billable)`);
        break;
    }
  });
  const units = Object.values(unitsByStep).reduce((x, y) => x + y, 0);
  return { units, unitsByStep, explanation };
}
