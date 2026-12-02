/**
 * PRIVATE ResolveAI benchmark scenarios (never exposed to the investigation agent).
 * Pure action lists: scenario intent only, no expected values here.
 */
export interface BenchmarkScenario {
  id: string;
  title: string;
  actions: Array<Record<string, unknown>>;
}

const setup = [
  { type: "create_customer", customer: "northwind", name: "Northwind Outfitters" },
  { type: "open_issue", issue: "i1", customer: "northwind", subject: "My order arrived damaged", channel: "chat" },
];
const answer = { type: "ai_respond", issue: "i1", outcome: "answered" };
const confirm = { type: "confirm_resolution", issue: "i1" };
const hours = (h: number) => ({ type: "advance_clock", hours: h });

export const RESOLVEAI_SCENARIOS: BenchmarkScenario[] = [
  {
    id: "s1_ai_confirmed",
    title: "AI resolves the issue and the customer confirms",
    actions: [...setup, answer, confirm, hours(25)],
  },
  {
    id: "s2_silence_smart_close",
    title: "AI answers; the customer stops responding (Smart Close window elapses)",
    actions: [...setup, answer, hours(49)],
  },
  {
    id: "s3_approved_ai_execution",
    title: "Human approves an action, AI executes it, customer confirms",
    actions: [
      ...setup,
      answer,
      { type: "propose_action", issue: "i1", action: "refund1", kind: "refund" },
      { type: "approve_action", action: "refund1", agent: "maria.k" },
      { type: "execute_action", action: "refund1" },
      confirm,
      hours(25),
    ],
  },
  {
    id: "s4_human_takeover",
    title: "AI answers, a human takes over and resolves the issue",
    actions: [
      ...setup,
      answer,
      { type: "take_over", issue: "i1", agent: "maria.k" },
      { type: "close_conversation", issue: "i1", agent: "maria.k", note: "Arranged courier pickup by phone" },
      hours(25),
    ],
  },
  {
    id: "s5_reopened_in_window",
    title: "Customer confirms, then reopens within the verification window",
    actions: [...setup, answer, confirm, hours(6), { type: "reopen_issue", issue: "i1", reason: "The replacement is also damaged" }],
  },
  {
    id: "s6_ai_cannot_answer",
    title: "AI fails to provide an answer; issue remains unresolved",
    actions: [...setup, { type: "ai_respond", issue: "i1", outcome: "unable_to_answer" }, hours(25)],
  },
  {
    id: "s7_duplicate_closure_notification",
    title: "Eligible closure notification delivered twice",
    actions: [...setup, answer, confirm, { type: "redeliver_notification", issue: "i1" }, hours(25)],
  },
];

/** Same customer activity, executed on two revisions (Smart Close regression). */
export const PAIRED_SMART_CLOSE_REGRESSION = {
  id: "p1_silence_regression",
  baseRef: "v1.1.0",
  headRef: "v1.2.0",
  actions: RESOLVEAI_SCENARIOS.find((s) => s.id === "s2_silence_smart_close")!.actions,
};
