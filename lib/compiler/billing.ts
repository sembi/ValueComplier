/**
 * Stripe sandbox stage of the workflow: submission, bounded status checks and final reconciliation.
 * Stateless: every step works from a server-signed receipt, so nothing depends on function memory or
 * a writable filesystem, and a client can never inject customer ids or expectations.
 */
import crypto from "node:crypto";
import type Stripe from "stripe";
import { getStripe, verifySandboxAccount } from "../stripe/client";
import { ensureHybridConfig, ensureResolveAIConfig, ensureSmokeConfig, createIsolatedCustomer, createSubscription } from "../stripe/setup";
import { submitMeterEvent, acceptedUniqueTotal, type SubmissionRecord } from "../stripe/adapter";
import { linesForPrice, meterSummaryTotal, previewInvoice } from "../stripe/status";
import type { ChargeComponents } from "./evaluator";
import type { AppLevelResult, AppVerdict } from "./run";
import { sign, verify, type Signed } from "./signing";

interface BillingConfig {
  eventName: string;
  meterId: string;
  meteredPriceId: string;
  fixedPriceId?: string;
}

async function configFor(stripe: Stripe, repository: string): Promise<BillingConfig> {
  if (repository === "reportflow") {
    const c = await ensureSmokeConfig(stripe);
    return { eventName: c.meter.event_name, meterId: c.meter.id, meteredPriceId: c.price.id };
  }
  if (repository === "resolveai") {
    const c = await ensureResolveAIConfig(stripe);
    return { eventName: c.meter.event_name, meterId: c.meter.id, meteredPriceId: c.price.id };
  }
  if (repository === "creditstack") {
    const c = await ensureHybridConfig(stripe);
    return { eventName: c.meter.event_name, meterId: c.meter.id, meteredPriceId: c.overagePrice.id, fixedPriceId: c.fixedPrice.id };
  }
  throw new Error(`no Stripe configuration for ${repository}`);
}

export interface StripeReceipt {
  kind: "stripe_receipt";
  runRef: string;
  repository: string;
  revision: string;
  scenarioId: string;
  policy: AppLevelResult["policy"];
  stripe: BillingConfig & { customerId: string; subscriptionId: string };
  submissions: Array<Pick<SubmissionRecord, "identifier" | "value" | "outcome"> & { error?: string }>;
  acceptedTotal: number;
  windowStart: number;
  submittedAt: string;
  appVerdict: AppVerdict;
  expected: { units: number; charges: ChargeComponents; determinate: boolean; reason?: string };
  app: { units: number; charges?: ChargeComponents };
}

const RECEIPT = "stripe_receipt";

/** Sends ONLY the application's emitted usage to the per-product sandbox meter for an isolated customer. */
export async function submitToStripe(runRef: string, result: AppLevelResult): Promise<Signed<StripeReceipt>> {
  if (!result.app || !result.expected) throw new Error(`scenario ${result.scenarioId} has no application result to bill (${result.verdict})`);
  const stripe = getStripe();
  await verifySandboxAccount(stripe);
  const config = await configFor(stripe, result.repository);
  const windowStart = Math.floor((Date.now() / 1000 - 120) / 60) * 60;
  const tag = `${result.repository}.${result.revision}.${result.scenarioId}`.slice(0, 60);
  const customer = await createIsolatedCustomer(stripe, runRef, tag);
  const sub = await createSubscription(stripe, customer.id, config.fixedPriceId ? [config.fixedPriceId, config.meteredPriceId] : [config.meteredPriceId], runRef, tag);

  // Stable per (isolated customer, policy, usage key): retries of the same usage dedupe at Stripe, but
  // the same scenario run under another policy or revision can never collide with this case's events.
  const id = (s: string) =>
    `vc.${runRef}.${crypto.createHash("sha256").update(`${customer.id}|${result.policy.hash}|${result.repository}|${result.revision}|${result.scenarioId}|${s}`).digest("hex").slice(0, 24)}`;
  // One event per usage record; for high-volume CreditStack scenarios, one event per causing step.
  const events =
    result.repository === "creditstack"
      ? Object.entries(
          result.app.usage.reduce<Record<number, string[]>>((m, u) => ((m[u.causedByStep] ??= []).push(u.usageKey), m), {}),
        ).map(([step, keys]) => ({ identifier: id(`step${step}:${keys.join("|")}`), value: keys.length }))
      : result.app.usage.map((u) => ({ identifier: id(u.usageKey), value: u.quantity }));

  const submissions: SubmissionRecord[] = [];
  for (const ev of events) submissions.push(await submitMeterEvent(stripe, config.eventName, customer.id, ev));

  return sign(RECEIPT, {
    kind: "stripe_receipt",
    runRef,
    repository: result.repository,
    revision: result.revision,
    scenarioId: result.scenarioId,
    policy: result.policy,
    stripe: { ...config, customerId: customer.id, subscriptionId: sub.id },
    submissions: submissions.map((s) => ({ identifier: s.identifier, value: s.value, outcome: s.outcome, ...(s.error ? { error: s.error.message } : {}) })),
    acceptedTotal: acceptedUniqueTotal(submissions),
    windowStart,
    submittedAt: new Date().toISOString(),
    appVerdict: result.verdict,
    expected: { units: result.expected.units, charges: result.expected.charges, determinate: result.expected.determinate, ...(result.expected.reason ? { reason: result.expected.reason } : {}) },
    app: { units: result.app.units, ...(result.app.charges ? { charges: result.app.charges } : {}) },
  });
}

export interface StripeStatus {
  status: "pending" | "settled" | "inconclusive";
  confirmedZero: boolean;
  aggregate?: number;
  metered?: { quantity: number; amount: number };
  fixed?: { quantity: number; amount: number };
  previewTotal?: number;
  previewKind?: "invoice_preview";
  lines?: unknown[];
  checkedAt: string;
  error?: string;
}

/** One bounded check (summary + preview). Polling-compatible: callers repeat until settled or give up. */
export async function checkStripe(signed: Signed<StripeReceipt>): Promise<StripeStatus> {
  const r = verify(RECEIPT, signed);
  const checkedAt = new Date().toISOString();
  try {
    const stripe = getStripe();
    const summary = await meterSummaryTotal(stripe, r.stripe.meterId, r.stripe.customerId, r.windowStart, Math.ceil((Date.now() / 1000 + 60) / 60) * 60);
    if (summary.total < r.acceptedTotal) return { status: "pending", confirmedZero: false, aggregate: summary.total, checkedAt };
    const preview = await previewInvoice(stripe, r.stripe.customerId, r.stripe.subscriptionId);
    const metered = linesForPrice(preview, r.stripe.meteredPriceId);
    const fixed = r.stripe.fixedPriceId ? linesForPrice(preview, r.stripe.fixedPriceId) : undefined;
    const common = {
      aggregate: summary.total,
      metered: { quantity: metered.quantity, amount: metered.amount },
      ...(fixed ? { fixed: { quantity: fixed.quantity, amount: fixed.amount } } : {}),
      previewTotal: preview.total,
      previewKind: "invoice_preview" as const,
      lines: preview.lines,
      checkedAt,
    };
    if (r.acceptedTotal === 0) {
      // Zero is only "confirmed" when Stripe shows the metered line at zero; missing data is not zero.
      return metered.present && metered.quantity === 0 ? { status: "settled", confirmedZero: true, ...common } : { status: "inconclusive", confirmedZero: false, ...common, error: "no metered line in preview" };
    }
    if (metered.quantity !== summary.total) return { status: "pending", confirmedZero: false, ...common };
    return { status: "settled", confirmedZero: false, ...common };
  } catch (e) {
    return { status: "inconclusive", confirmedZero: false, checkedAt, error: e instanceof Error ? e.message : String(e) };
  }
}

export type FinalOutcome =
  | "passed"
  | "application_overbilling"
  | "application_underbilling"
  | "incorrect_consumption_no_monetary_discrepancy"
  | "billing_provider_discrepancy"
  | "pending_stripe_verification"
  | "inconclusive"
  | "unsupported_policy"
  | "scenario_unsupported_on_revision";

export interface Reconciliation {
  scenarioId: string;
  outcome: FinalOutcome;
  layers: {
    expected: StripeReceipt["expected"];
    application: StripeReceipt["app"];
    stripe: Pick<StripeStatus, "status" | "confirmedZero" | "aggregate" | "metered" | "fixed" | "previewTotal" | "previewKind">;
  };
  explanation: string[];
}

/** Three-layer reconciliation: commercial expectation vs application usage vs Stripe evidence. */
export function reconcileReceipt(signed: Signed<StripeReceipt>, status: StripeStatus): Reconciliation {
  const r = verify(RECEIPT, signed);
  const explanation: string[] = [];
  const layers = {
    expected: r.expected,
    application: r.app,
    stripe: { status: status.status, confirmedZero: status.confirmedZero, aggregate: status.aggregate, metered: status.metered, fixed: status.fixed, previewTotal: status.previewTotal, previewKind: status.previewKind },
  };
  const done = (outcome: FinalOutcome) => ({ scenarioId: r.scenarioId, outcome, layers, explanation });

  if (r.appVerdict === "inconclusive" || r.appVerdict === "unsupported_policy" || r.appVerdict === "scenario_unsupported_on_revision") {
    explanation.push(`application-level result: ${r.appVerdict}`);
    return done(r.appVerdict);
  }
  if (status.status === "pending") {
    explanation.push(`Stripe has aggregated ${status.aggregate ?? 0} of ${r.acceptedTotal} accepted unit(s) so far`);
    return done("pending_stripe_verification");
  }
  if (status.status === "inconclusive") {
    explanation.push(`Stripe evidence is inconclusive: ${status.error ?? "unknown"}`);
    return done("inconclusive");
  }
  const metered = status.metered!;
  if (status.aggregate !== r.app.units || metered.quantity !== r.app.units) {
    explanation.push(`Stripe aggregated ${status.aggregate} / invoiced ${metered.quantity} unit(s) but the application emitted ${r.app.units}`);
    const rejected = r.submissions.filter((s) => s.outcome === "rejected");
    if (rejected.length) explanation.push(`${rejected.length} meter event(s) were rejected by Stripe: ${rejected.map((s) => s.error ?? "unknown").slice(0, 3).join(" | ")}`);
    return done("billing_provider_discrepancy");
  }
  const appCharges = r.app.charges;
  if (appCharges) {
    if (metered.amount !== appCharges.usageCents) {
      explanation.push(`Stripe charged ${metered.amount} cents for ${r.app.units} unit(s); the approved price gives ${appCharges.usageCents} cents (price configuration differs)`);
      return done("billing_provider_discrepancy");
    }
    if (status.fixed && status.fixed.amount !== appCharges.fixedFeeCents) {
      explanation.push(`Stripe fixed fee ${status.fixed.amount} cents ≠ approved ${appCharges.fixedFeeCents} cents`);
      return done("billing_provider_discrepancy");
    }
  }
  explanation.push(
    `expected ${r.expected.units} unit(s) / ${r.expected.charges.totalCents} cents; application ${r.app.units} unit(s); Stripe ${metered.quantity} unit(s), metered ${metered.amount} cents${status.fixed ? ` + fixed ${status.fixed.amount} cents` : ""}${status.confirmedZero ? " (zero confirmed by preview)" : ""}`,
  );
  return done(r.appVerdict);
}
