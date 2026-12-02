/**
 * Independent ground truth for ReportFlow scenarios.
 *
 * Reads ONLY the scenario's action list (scenario intent). It does not import the
 * application, the runner, the app's usage ledger, or Stripe output, and it uses its own
 * minimal model rather than the application's counting logic.
 */
export type ReportFlowPolicy = "per_successful_request" | "per_successful_execution";

export const UNIT_PRICE_CENTS = 100; // "$1 per successfully generated report"

export interface ReferenceExpectation {
  policy: ReportFlowPolicy;
  quantity: number;
  amount: number;
}

type A = Record<string, unknown>;

export function referenceExpectation(actions: readonly A[], policy: ReportFlowPolicy): ReferenceExpectation {
  const requestOfExecution = new Map<string, string>();
  const succeededExecutions = new Set<string>();

  for (const a of actions) {
    switch (a.type) {
      case "submit_report_request":
        requestOfExecution.set(String(a.execution), String(a.request));
        break;
      case "replay_execution": {
        const req = requestOfExecution.get(String(a.source));
        if (req === undefined) throw new Error(`reference: replay of unknown execution ${String(a.source)}`);
        requestOfExecution.set(String(a.execution), req);
        break;
      }
      case "complete_execution":
        if (a.outcome === "succeeded") succeededExecutions.add(String(a.execution));
        break;
      // create_customer, start_execution, redeliver_notification: no commercial effect
    }
  }

  const quantity =
    policy === "per_successful_execution"
      ? succeededExecutions.size
      : new Set([...succeededExecutions].map((e) => requestOfExecution.get(e))).size;

  return { policy, quantity, amount: quantity * UNIT_PRICE_CENTS };
}
