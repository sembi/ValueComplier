import crypto from "node:crypto";
import { verifyApprovedPolicy } from "@/lib/compiler/compile";
import { executeAppLevel } from "@/lib/compiler/run";
import { submitToStripe } from "@/lib/compiler/billing";
import { RunBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";
import type { Signed } from "@/lib/compiler/signing";
import type { CommercialPolicy } from "@/lib/compiler/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Executes scenarios through the real application (app-level results returned immediately) and,
 * optionally, submits the application's own usage to the Stripe sandbox, returning signed receipts
 * for polling via /api/billing-status and /api/reconcile.
 */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, RunBody);
  if (!body.ok) return body.response;
  try {
    const policy = verifyApprovedPolicy(body.data.policy as Signed<CommercialPolicy>);
    const runRef = `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
    const results = body.data.scenarios.map((s) => executeAppLevel(policy, s, body.data.revision));
    const receipts = body.data.submitToStripe
      ? await Promise.all(results.filter((r) => r.app && r.expected).map((r) => submitToStripe(runRef, r)))
      : [];
    return Response.json({ runRef, results, receipts });
  } catch (e) {
    return errorResponse(e);
  }
}
