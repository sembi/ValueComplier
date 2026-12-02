import { checkStripe, type StripeReceipt } from "@/lib/compiler/billing";
import { ReceiptBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";
import type { Signed } from "@/lib/compiler/signing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** One bounded Stripe check for a signed receipt (poll until "settled"). */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, ReceiptBody);
  if (!body.ok) return body.response;
  try {
    return Response.json(await checkStripe(body.data.receipt as Signed<StripeReceipt>));
  } catch (e) {
    return errorResponse(e);
  }
}
