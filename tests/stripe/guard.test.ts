import { describe, expect, it } from "vitest";
import { assertSandboxKey, assertTestMode, LiveModeRefused } from "@/lib/stripe/client";
import { acceptedUniqueTotal } from "@/lib/stripe/adapter";
import { pollBounded } from "@/lib/stripe/status";
import { judge } from "@/lib/stripe/verdict";

describe("sandbox key guard", () => {
  it("accepts test keys", () => {
    expect(assertSandboxKey("sk_test_abc")).toBe("sk_test_abc");
    expect(assertSandboxKey("rk_test_abc")).toBe("rk_test_abc");
  });
  it("refuses live, unknown and missing keys", () => {
    expect(() => assertSandboxKey("sk_live_abc")).toThrow(LiveModeRefused);
    expect(() => assertSandboxKey("rk_live_abc")).toThrow(LiveModeRefused);
    expect(() => assertSandboxKey("abc")).toThrow(LiveModeRefused);
    expect(() => assertSandboxKey(undefined)).toThrow();
  });
  it("refuses objects that are not explicitly livemode=false", () => {
    expect(() => assertTestMode({ id: "x", livemode: true })).toThrow(LiveModeRefused);
    expect(() => assertTestMode({ id: "x" })).toThrow(LiveModeRefused);
    expect(assertTestMode({ id: "x", livemode: false }).id).toBe("x");
  });
});

describe("acceptedUniqueTotal", () => {
  it("counts distinct accepted identifiers once", () => {
    const at = "t";
    expect(
      acceptedUniqueTotal([
        { identifier: "a", value: 1, outcome: "accepted", submittedAt: at },
        { identifier: "a", value: 1, outcome: "accepted", submittedAt: at },
        { identifier: "b", value: 3, outcome: "accepted", submittedAt: at },
        { identifier: "c", value: 5, outcome: "rejected", submittedAt: at },
      ]),
    ).toBe(4);
  });
});

describe("pollBounded", () => {
  const noSleep = async () => {};
  it("settles as soon as the predicate holds", async () => {
    let n = 0;
    const r = await pollBounded(async () => ++n, (v) => v >= 3, { maxAttempts: 10, intervalMs: 0, sleep: noSleep });
    expect(r).toMatchObject({ status: "settled", value: 3, attempts: 3 });
  });
  it("returns inconclusive after the bound instead of looping", async () => {
    const r = await pollBounded(async () => 0, () => false, { maxAttempts: 4, intervalMs: 0, sleep: noSleep });
    expect(r).toMatchObject({ status: "inconclusive", attempts: 4 });
  });
});

describe("judge", () => {
  const settled = { summaryStatus: "settled", previewStatus: "settled" } as const;
  it("passes only when quantity and amount match", () => {
    expect(judge({ quantity: 2, amount: 200 }, { ...settled, meterAggregate: 2, previewQuantity: 2, previewAmount: 200 }).verdict).toBe("pass");
  });
  it("fails on wrong quantity even when amount matches (graduated tier case)", () => {
    expect(judge({ quantity: 90, amount: 0 }, { ...settled, meterAggregate: 95, previewQuantity: 95, previewAmount: 0 }).verdict).toBe("fail");
  });
  it("never passes on unsettled evidence, including zero", () => {
    const r = judge({ quantity: 0, amount: 0 }, { summaryStatus: "inconclusive", previewStatus: "settled", meterAggregate: 0, previewQuantity: 0, previewAmount: 0 });
    expect(r.verdict).toBe("inconclusive");
  });
});
