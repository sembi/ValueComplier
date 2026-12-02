import { describe, expect, it } from "vitest";
import { reconcile } from "@/lib/reconciliation/reconcile";

const exp = { quantity: 1, amount: 100 };
const settled = (quantity: number, amount: number) => ({ status: "settled" as const, quantity, amount });

describe("reconcile", () => {
  it("match", () => expect(reconcile({ expected: exp, application: { quantity: 1 }, billing: settled(1, 100) }).outcome).toBe("match"));
  it("overbilling is attributed to application logic", () =>
    expect(reconcile({ expected: exp, application: { quantity: 2 }, billing: settled(2, 200) })).toMatchObject({ outcome: "overbilling", cause: "application_logic" }));
  it("underbilling", () => expect(reconcile({ expected: exp, application: { quantity: 0 }, billing: settled(0, 0) }).outcome).toBe("underbilling"));
  it("billing aggregate differing from the app ledger is an ingestion mismatch", () =>
    expect(reconcile({ expected: exp, application: { quantity: 1 }, billing: settled(0, 0) })).toMatchObject({ outcome: "ingestion_mismatch", cause: "billing_ingestion" }));
  it("right quantity, wrong amount is a price/config mismatch", () =>
    expect(reconcile({ expected: exp, application: { quantity: 1 }, billing: settled(1, 150) }).outcome).toBe("price_mismatch"));
  it("unsettled billing is inconclusive, even at zero", () =>
    expect(reconcile({ expected: { quantity: 0, amount: 0 }, application: { quantity: 0 }, billing: { status: "inconclusive", quantity: 0, amount: 0 } }).outcome).toBe("inconclusive"));
  it("same amount but different quantity does not pass", () =>
    expect(reconcile({ expected: { quantity: 90, amount: 0 }, application: { quantity: 95 }, billing: settled(95, 0) }).outcome).toBe("overbilling"));
});
