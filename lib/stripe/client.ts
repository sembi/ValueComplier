/**
 * Server-only Stripe client. Sandbox/test mode ONLY.
 *
 * Two independent guards:
 *  1. Key prefix: refuse anything that is not sk_test_ / rk_test_.
 *  2. Object mode: every object we rely on must carry livemode === false.
 *     (In a proxied environment the real key may be injected outside the
 *     process, so guard 2 is the authoritative check.)
 */
import Stripe from "stripe";

if (typeof window !== "undefined") {
  throw new Error("lib/stripe/client must never be imported in the browser");
}

export class LiveModeRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveModeRefused";
  }
}

const TEST_PREFIXES = ["sk_test_", "rk_test_"];
const LIVE_PREFIXES = ["sk_live_", "rk_live_", "pk_live_"];

export function assertSandboxKey(key: string | undefined): string {
  if (!key || key.trim() === "") {
    throw new Error("STRIPE_SECRET_KEY is not set (sandbox key required)");
  }
  const k = key.trim();
  if (LIVE_PREFIXES.some((p) => k.startsWith(p))) {
    throw new LiveModeRefused("Live Stripe keys are refused. Use a sandbox (test-mode) key.");
  }
  if (!TEST_PREFIXES.some((p) => k.startsWith(p))) {
    throw new LiveModeRefused("Stripe key must be a test-mode secret (sk_test_) or restricted (rk_test_) key.");
  }
  return k;
}

export function assertTestMode<T extends { livemode?: boolean | null; id?: string; object?: string }>(obj: T): T {
  if (obj.livemode !== false) {
    throw new LiveModeRefused(
      `Refusing Stripe object ${obj.object ?? "?"} ${obj.id ?? ""}: livemode is ${String(obj.livemode)}`,
    );
  }
  return obj;
}

let cached: Stripe | null = null;

export function getStripe(): Stripe {
  if (cached) return cached;
  const key = assertSandboxKey(process.env.STRIPE_SECRET_KEY);
  // apiVersion is left to the SDK's pinned default (see docs/STRIPE_FINDINGS.md).
  // fetch-based client: works on Vercel/Edge-compatible runtimes and honours
  // NODE_USE_ENV_PROXY=1 in proxied sandboxes (the default https client does not).
  cached = new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(),
    maxNetworkRetries: 2,
    timeout: 20_000,
    appInfo: { name: "valuecompiler-sandbox" },
  });
  return cached;
}

/** Confirms the account behind the (possibly injected) key is in test mode. */
export async function verifySandboxAccount(stripe: Stripe): Promise<void> {
  const balance = await stripe.balance.retrieve();
  if (balance.livemode !== false) {
    throw new LiveModeRefused("Stripe account responded with livemode != false; aborting.");
  }
}
