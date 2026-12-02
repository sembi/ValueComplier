import { checkStripe, reconcileReceipt, type StripeReceipt } from "@/lib/compiler/billing";
import { ReceiptBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";
import type { Signed } from "@/lib/compiler/signing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Fetches Stripe evidence itself (never trusts a client-supplied status) and reconciles three layers. */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, ReceiptBody);
  if (!body.ok) return body.response;
  try {
    const receipt = body.data.receipt as Signed<StripeReceipt>;
    const status = await checkStripe(receipt);
    return Response.json({ status, reconciliation: reconcileReceipt(receipt, status) });
  } catch (e) {
    return errorResponse(e);
  }
}
