/**
 * PRIVATE benchmark scenarios (never exposed to the investigation agent).
 * Pure action lists: scenario intent only, no expected values here.
 */
export interface BenchmarkScenario {
  id: string;
  title: string;
  actions: Array<Record<string, unknown>>;
}

const customer = { type: "create_customer", customer: "acme", name: "Acme Retail" };
const revenueParams = { period: "2026-10", region: "EMEA" };
const submit = (request: string, execution: string) => ({
  type: "submit_report_request",
  request,
  customer: "acme",
  template: "revenue-summary",
  parameters: revenueParams,
  execution,
});
const start = (execution: string) => ({ type: "start_execution", execution });
const succeed = (execution: string) => ({ type: "complete_execution", execution, outcome: "succeeded" });
const fail = (execution: string) => ({
  type: "complete_execution",
  execution,
  outcome: "failed",
  failureReason: "warehouse connection timed out",
});
const replay = (source: string, execution: string) => ({ type: "replay_execution", source, execution, reason: "customer requested regeneration" });

export const REPORTFLOW_SCENARIOS: BenchmarkScenario[] = [
  {
    id: "s1_single_success",
    title: "Single successful report",
    actions: [customer, submit("r1", "e1"), start("e1"), succeed("e1")],
  },
  {
    id: "s2_success_then_replay",
    title: "Successful report followed by a successful replay",
    actions: [customer, submit("r1", "e1"), start("e1"), succeed("e1"), replay("e1", "e2"), start("e2"), succeed("e2")],
  },
  {
    id: "s3_failure_then_replay",
    title: "Failed report followed by a successful replay",
    actions: [customer, submit("r1", "e1"), start("e1"), fail("e1"), replay("e1", "e2"), start("e2"), succeed("e2")],
  },
  {
    id: "s4_identical_requests",
    title: "Two independent requests with identical inputs",
    actions: [customer, submit("r1", "e1"), submit("r2", "e2"), start("e1"), succeed("e1"), start("e2"), succeed("e2")],
  },
  {
    id: "s5_all_attempts_fail",
    title: "All execution attempts fail",
    actions: [customer, submit("r1", "e1"), start("e1"), fail("e1"), replay("e1", "e2"), start("e2"), fail("e2")],
  },
  {
    id: "s6_duplicate_notification",
    title: "Completion notification delivered twice",
    actions: [customer, submit("r1", "e1"), start("e1"), succeed("e1"), { type: "redeliver_notification", execution: "e1" }],
  },
];
