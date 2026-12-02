/**
 * CreditStack expectation from processing facts. Automatic retries only exist through execution,
 * so this evaluator reads the runner's non-billing domain events (one per processing attempt:
 * page, trigger, status, causing step). It never reads usage records, the credit ledger or Stripe.
 */
import type { ConcreteRules, DomainEvidence, UnitEvaluation } from "./types";

export function evaluateCreditStack(r: ConcreteRules, evidence: DomainEvidence): UnitEvaluation {
  const explanation: string[] = [];
  if (evidence.transitions.some((t) => t.entityType === "billing_period" && t.to === "closed"))
    return { units: 0, unitsByStep: {}, explanation, indeterminate: "scenario spans more than one billing period; per-period charges are not supported" };

  const attempts = evidence.events.filter((e) => e.type === "processing.attempt");
  const unitsByStep: Record<number, number> = {};
  const add = (step: number) => (unitsByStep[step] = (unitsByStep[step] ?? 0) + 1);

  if (r.creditUnit === "successful_page") {
    const counted = new Set<string>();
    for (const a of attempts) {
      if (a.attributes.status !== "succeeded" || counted.has(a.subject.id)) continue;
      counted.add(a.subject.id);
      add(a.causedByStep);
    }
    explanation.push(`${counted.size} distinct page(s) successfully processed (${attempts.length} attempt(s) in total)`);
  } else {
    let counted = 0;
    for (const a of attempts) {
      if (a.attributes.status === "failed" && r.failedAttemptsConsume !== true) continue;
      if (a.attributes.trigger === "automatic_retry" && r.automaticRetriesConsume !== true) continue;
      counted++;
      add(a.causedByStep);
    }
    const failed = attempts.filter((a) => a.attributes.status === "failed").length;
    const auto = attempts.filter((a) => a.attributes.trigger === "automatic_retry").length;
    explanation.push(
      `${counted} of ${attempts.length} attempt(s) consume credits (failed: ${failed}${r.failedAttemptsConsume === true ? "" : " excluded"}; automatic retries: ${auto}${r.automaticRetriesConsume === true ? "" : " excluded"})`,
    );
  }
  const units = Object.values(unitsByStep).reduce((x, y) => x + y, 0);
  return { units, unitsByStep, explanation };
}
