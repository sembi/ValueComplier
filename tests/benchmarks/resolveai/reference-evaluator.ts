/**
 * Independent ground truth for ResolveAI scenarios.
 *
 * Reads ONLY the scenario's action list (scenario intent) and an approved commercial policy.
 * It does not import the application, the runner, the usage ledger or Stripe output, and it
 * does not reuse the application's closure/billing logic: it models resolutions from the
 * customer-activity point of view (who answered, who acted, silence measured on its own clock).
 */
export const UNIT_PRICE_CENTS = 200; // "$2 for every issue successfully resolved by AI"

export interface ResolveAIPolicy {
  id: string;
  description: string;
  /** AI answered without approvals and the customer confirmed. */
  confirmedAutonomous: boolean;
  /** AI executed an action after a human approved it (human did not do the work). */
  approvedAIExecution: boolean;
  /** AI answered and the customer went silent for `silenceHours` (assumed resolution). */
  assumedResolutionAfterSilence: boolean;
  silenceHours: number;
  /** A human took over and the issue was then resolved. */
  humanTakeover: boolean;
  /** An agent closed the conversation (without takeover) after an AI answer. */
  agentClosedAfterAIAnswer: boolean;
  /** A reopening within the verification window voids the resolution. */
  reopenWithinWindowVoids: boolean;
  verificationWindowHours: number;
}

const base = { silenceHours: 24, verificationWindowHours: 24 } as const;

export const POLICIES: Record<string, ResolveAIPolicy> = {
  example_frozen: {
    ...base,
    id: "example_frozen",
    description: "Confirmed autonomous or human-approved AI execution; no silence, takeover or reopen within 24h",
    confirmedAutonomous: true,
    approvedAIExecution: true,
    assumedResolutionAfterSilence: false,
    humanTakeover: false,
    agentClosedAfterAIAnswer: false,
    reopenWithinWindowVoids: true,
  },
  autonomous_confirmed_only: {
    ...base,
    id: "autonomous_confirmed_only",
    description: "Only customer-confirmed resolutions with no human involvement",
    confirmedAutonomous: true,
    approvedAIExecution: false,
    assumedResolutionAfterSilence: false,
    humanTakeover: false,
    agentClosedAfterAIAnswer: false,
    reopenWithinWindowVoids: true,
  },
  assumed_resolution: {
    ...base,
    id: "assumed_resolution",
    description: "As example, plus 24h customer silence after an AI answer counts",
    confirmedAutonomous: true,
    approvedAIExecution: true,
    assumedResolutionAfterSilence: true,
    humanTakeover: false,
    agentClosedAfterAIAnswer: false,
    reopenWithinWindowVoids: true,
  },
  closure_after_ai_answer: {
    ...base,
    id: "closure_after_ai_answer",
    description: "Any resolution after the AI answered counts, including silence, takeover and later reopening",
    confirmedAutonomous: true,
    approvedAIExecution: true,
    assumedResolutionAfterSilence: true,
    humanTakeover: true,
    agentClosedAfterAIAnswer: true,
    reopenWithinWindowVoids: false,
  },
};

type Attribution = "ai" | "ai_with_approval" | "human" | "none";
interface Resolution {
  kind: "confirmed" | "agent_closed" | "silence";
  at: number;
  attribution: Attribution;
  voided: boolean;
}
interface IssueModel {
  aiAnswered: boolean;
  approvedExecution: boolean;
  takenOver: boolean;
  awaitingCustomerSince: number | null;
  resolutions: Resolution[];
}

export interface ReferenceExpectation {
  policy: string;
  quantity: number;
  amount: number;
  /** Resolutions whose eligibility cannot be decided yet (window still open at scenario end). */
  undetermined: string[];
  perIssue: Record<string, { eligible: boolean; basis: string }>;
}

type A = Record<string, unknown>;

export function referenceExpectation(actions: readonly A[], policy: ResolveAIPolicy): ReferenceExpectation {
  let t = 0; // hours, own clock: only advance_clock moves time
  const issues = new Map<string, IssueModel>();
  const issueOfAction = new Map<string, string>();
  const get = (ref: unknown) => {
    const m = issues.get(String(ref));
    if (!m) throw new Error(`reference: unknown issue ${String(ref)}`);
    return m;
  };
  const attribution = (m: IssueModel): Attribution =>
    m.takenOver ? "human" : m.approvedExecution ? "ai_with_approval" : m.aiAnswered ? "ai" : "none";
  const resolve = (m: IssueModel, kind: Resolution["kind"], at: number) => {
    m.resolutions.push({ kind, at, attribution: attribution(m), voided: false });
    m.awaitingCustomerSince = null;
  };

  for (const a of actions) {
    switch (a.type) {
      case "open_issue":
        issues.set(String(a.issue), { aiAnswered: false, approvedExecution: false, takenOver: false, awaitingCustomerSince: null, resolutions: [] });
        break;
      case "ai_respond": {
        const m = get(a.issue);
        if (a.outcome === "answered") {
          m.aiAnswered = true;
          m.awaitingCustomerSince = t;
        }
        break;
      }
      case "propose_action":
        issueOfAction.set(String(a.action), String(a.issue));
        get(a.issue).awaitingCustomerSince = null;
        break;
      case "execute_action": {
        const m = get(issueOfAction.get(String(a.action)));
        m.approvedExecution = true;
        m.awaitingCustomerSince = t;
        break;
      }
      case "customer_message":
        get(a.issue).awaitingCustomerSince = null;
        break;
      case "take_over": {
        const m = get(a.issue);
        m.takenOver = true;
        m.awaitingCustomerSince = null;
        break;
      }
      case "confirm_resolution":
        resolve(get(a.issue), "confirmed", t);
        break;
      case "close_conversation":
        resolve(get(a.issue), "agent_closed", t);
        break;
      case "reopen_issue": {
        const m = get(a.issue);
        const last = m.resolutions.at(-1);
        if (last && t - last.at < policy.verificationWindowHours) last.voided = true;
        m.awaitingCustomerSince = null;
        break;
      }
      case "advance_clock": {
        const to = t + Number(a.hours);
        for (const m of issues.values()) {
          if (m.awaitingCustomerSince !== null && to - m.awaitingCustomerSince >= policy.silenceHours) {
            resolve(m, "silence", m.awaitingCustomerSince + policy.silenceHours);
          }
        }
        t = to;
        break;
      }
      // create_customer, approve_action, decline_action, redeliver_notification: no commercial effect here
    }
  }

  const eligible = (r: Resolution): boolean => {
    if (r.voided && policy.reopenWithinWindowVoids) return false;
    if (r.attribution === "none") return false;
    if (r.kind === "silence") {
      if (!policy.assumedResolutionAfterSilence) return false;
      return r.attribution === "ai" || (r.attribution === "ai_with_approval" && policy.approvedAIExecution);
    }
    if (r.attribution === "human") return policy.humanTakeover;
    if (r.kind === "agent_closed") return policy.agentClosedAfterAIAnswer;
    return r.attribution === "ai" ? policy.confirmedAutonomous : policy.approvedAIExecution;
  };

  const undetermined: string[] = [];
  const perIssue: ReferenceExpectation["perIssue"] = {};
  let quantity = 0;
  for (const [ref, m] of issues) {
    const hit = m.resolutions.find(eligible);
    if (hit && policy.reopenWithinWindowVoids && !hit.voided && t - hit.at < policy.verificationWindowHours) {
      undetermined.push(`${ref}: verification window still open at scenario end`);
    }
    perIssue[ref] = { eligible: !!hit, basis: hit ? `${hit.kind}/${hit.attribution}` : m.resolutions.map((r) => `${r.kind}/${r.attribution}${r.voided ? "/reopened" : ""}`).join(",") || "unresolved" };
    if (hit) quantity += 1; // at most one unit per issue
  }
  return { policy: policy.id, quantity, amount: quantity * UNIT_PRICE_CENTS, undetermined, perIssue };
}
