import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as run } from "@/app/api/run/route";
import { POST as approve } from "@/app/api/policy/approve/route";
import { POST as regress } from "@/app/api/regress/route";
import { POST as reconcile } from "@/app/api/reconcile/route";
import { assessVerifiability } from "@/lib/compiler/capabilities";
import type { CommercialPolicy } from "@/lib/compiler/policy";
import { REPORTFLOW_SCENARIOS } from "../benchmarks/reportflow/scenarios";
import { RF } from "../compiler/helpers";

const SECRET = "demo-secret-for-tests";
const req = (body: unknown, secret: string | null = SECRET) =>
  new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-demo-access": secret } : {}) }, body: JSON.stringify(body) });

const draft = (): CommercialPolicy => {
  const r = RF("original_successful_request");
  return {
    schemaVersion: 1,
    policyId: "pol_api",
    version: 1,
    status: "draft",
    promise: "$1 per successfully generated report.",
    repository: "reportflow",
    revision: "v1.0.0",
    investigation: { runId: "inv_x", recorded: true, mode: "quick" },
    decisions: [{ index: 1, answer: "Once per original request", status: "approved" }],
    decisionsApplied: [{ decision: 1, dimensions: ["billableUnit", "duplicateNotifications"], supported: true, resolvesFindings: [], note: "" }],
    billableEntity: "an original request with at least one successful execution",
    rules: r,
    evidence: [],
    unresolved: [],
    verifiability: assessVerifiability(r, "reportflow", "v1.0.0"),
    createdAt: new Date().toISOString(),
  };
};
const s2 = REPORTFLOW_SCENARIOS.find((s) => s.id === "s2_success_then_replay")!;
const scenario = { id: "replay", title: "Replay", plainEnglish: "success then replay", purpose: "distinguishing", origin: "user_authored", actions: s2.actions };

beforeAll(() => {
  process.env.DEMO_ACCESS_SECRET = SECRET;
  process.env.RUN_SIGNING_SECRET = "test-only-signing-secret-0123456789";
});
afterAll(() => {
  delete process.env.DEMO_ACCESS_SECRET;
});

describe("workflow API (application level, offline)", () => {
  it("requires the access secret", async () => {
    expect((await run(req({}, null))).status).toBe(401);
    expect((await run(req({}, "wrong-secret-value-x"))).status).toBe(401);
  });

  it("approve → run returns immediate application-level results", async () => {
    const a = await approve(req({ policy: draft() }));
    expect(a.status).toBe(200);
    const { policy } = await a.json();
    expect(policy.payload.status).toBe("approved");
    const r = await run(req({ policy, revision: "v1.0.0", scenarios: [scenario] }));
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body.results[0]).toMatchObject({ verdict: "application_overbilling", expected: { units: 1 }, app: { units: 2 } });
    expect(body.receipts).toEqual([]);
  });

  it("rejects a tampered policy and invalid bodies", async () => {
    const { policy } = await (await approve(req({ policy: draft() }))).json();
    policy.payload.rules.billableUnit.value = "successful_execution";
    expect((await run(req({ policy, revision: "v1.0.0", scenarios: [scenario] }))).status).toBe(400);
    expect((await run(req({ revision: "latest" }))).status).toBe(400);
    expect((await approve(req({ policy: { ...draft(), rules: { kind: "reportflow" } } }))).status).toBe(400);
  });

  it("reconcile rejects forged receipts before touching Stripe", async () => {
    const forged = { payload: { stripe: { customerId: "cus_attacker" } }, signature: "0".repeat(64) };
    expect((await reconcile(req({ receipt: forged }))).status).toBe(400);
  });

  it("regress reports changes across revisions", async () => {
    const { policy } = await (await approve(req({ policy: draft() }))).json();
    const body = await (await regress(req({ policy, scenarios: [scenario], base: "v1.0.0", head: "v1.2.0" }))).json();
    expect(body.rows[0].change).toBe("resolved");
  });

  it("returns 404 when the demo access secret is not configured", async () => {
    delete process.env.DEMO_ACCESS_SECRET;
    expect((await run(req({}))).status).toBe(404);
    process.env.DEMO_ACCESS_SECRET = SECRET;
  });
});
