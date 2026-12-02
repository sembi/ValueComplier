import type Stripe from "stripe";
import { assertTestMode } from "./client";

/** Find an active meter by event_name, or create a sum meter. */
export async function ensureSumMeter(
  stripe: Stripe,
  eventName: string,
  displayName: string,
): Promise<{ meter: Stripe.Billing.Meter; created: boolean }> {
  for await (const m of stripe.billing.meters.list({ status: "active", limit: 100 })) {
    if (m.event_name === eventName) return { meter: assertTestMode(m), created: false };
  }
  const meter = await stripe.billing.meters.create({
    display_name: displayName,
    event_name: eventName,
    default_aggregation: { formula: "sum" },
    customer_mapping: { type: "by_id", event_payload_key: "stripe_customer_id" },
    value_settings: { event_payload_key: "value" },
  });
  return { meter: assertTestMode(meter), created: true };
}

/** Find an active price by lookup_key, or create it. */
export async function ensurePrice(
  stripe: Stripe,
  lookupKey: string,
  create: Omit<Stripe.PriceCreateParams, "lookup_key">,
): Promise<{ price: Stripe.Price; created: boolean }> {
  const existing = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1, expand: ["data.tiers"] });
  if (existing.data[0]) return { price: assertTestMode(existing.data[0]), created: false };
  const price = await stripe.prices.create({ ...create, lookup_key: lookupKey });
  return { price: assertTestMode(price), created: true };
}

export async function ensureSmokeConfig(stripe: Stripe) {
  const { meter, created: meterCreated } = await ensureSumMeter(stripe, "vc_smoke_unit", "ValueCompiler smoke unit");
  const { price, created: priceCreated } = await ensurePrice(stripe, "vc_smoke_unit_usd_100", {
    currency: "usd",
    unit_amount: 100,
    billing_scheme: "per_unit",
    recurring: { interval: "month", usage_type: "metered", meter: meter.id },
    product_data: { name: "ValueCompiler smoke: $1 per unit" },
  });
  return { meter, price, meterCreated, priceCreated };
}

export async function ensureHybridConfig(stripe: Stripe) {
  const { meter, created: meterCreated } = await ensureSumMeter(stripe, "vc_credit_unit", "ValueCompiler document credit");
  const { price: fixedPrice, created: fixedCreated } = await ensurePrice(stripe, "vc_creditstack_base_2000", {
    currency: "usd",
    unit_amount: 2000,
    recurring: { interval: "month", usage_type: "licensed" },
    product_data: { name: "CreditStack plan: $20/month" },
  });
  const { price: overagePrice, created: overageCreated } = await ensurePrice(stripe, "vc_creditstack_credit_graduated", {
    currency: "usd",
    billing_scheme: "tiered",
    tiers_mode: "graduated",
    tiers: [
      { up_to: 100, unit_amount: 0 },
      { up_to: "inf", unit_amount: 20 },
    ],
    recurring: { interval: "month", usage_type: "metered", meter: meter.id },
    product_data: { name: "CreditStack credits: 100 included, then $0.20" },
  });
  return { meter, fixedPrice, overagePrice, meterCreated, fixedCreated, overageCreated };
}

/** ResolveAI: dedicated sum meter + $2/unit monthly metered price. */
export async function ensureResolveAIConfig(stripe: Stripe) {
  const { meter, created: meterCreated } = await ensureSumMeter(stripe, "vc_resolveai_resolution", "ValueCompiler ResolveAI AI resolution");
  const { price, created: priceCreated } = await ensurePrice(stripe, "vc_resolveai_resolution_usd_200", {
    currency: "usd",
    unit_amount: 200,
    billing_scheme: "per_unit",
    recurring: { interval: "month", usage_type: "metered", meter: meter.id },
    product_data: { name: "ResolveAI: $2 per AI resolution" },
  });
  return { meter, price, meterCreated, priceCreated };
}

/**
 * Fresh, isolated customer per scenario/run. Synthetic only.
 * send_invoice requires an email; we use the reserved example.com domain (test mode sends nothing).
 */
export async function createIsolatedCustomer(stripe: Stripe, runId: string, scenarioId: string) {
  const customer = await stripe.customers.create({
    name: `vc ${scenarioId}`,
    email: `vc-${runId}-${scenarioId}`.toLowerCase().replace(/[^a-z0-9-]/g, "-") + "@example.com",
    metadata: { vc_run: runId, vc_scenario: scenarioId, vc_synthetic: "true" },
  });
  return assertTestMode(customer);
}

/**
 * send_invoice so the subscription goes active without a payment method.
 * No live charge is possible in a sandbox.
 */
export async function createSubscription(
  stripe: Stripe,
  customerId: string,
  priceIds: string[],
  runId: string,
  scenarioId: string,
) {
  const sub = await stripe.subscriptions.create({
    customer: customerId,
    items: priceIds.map((price) => ({ price })),
    collection_method: "send_invoice",
    days_until_due: 30,
    metadata: { vc_run: runId, vc_scenario: scenarioId },
  });
  return assertTestMode(sub);
}
