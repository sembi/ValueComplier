import { approvePolicy } from "@/lib/compiler/compile";
import { CommercialPolicy } from "@/lib/compiler/policy";
import { ApproveBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Explicit approval: validates the draft and returns a server-signed approved policy. */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, ApproveBody);
  if (!body.ok) return body.response;
  const draft = CommercialPolicy.safeParse(body.data.policy);
  if (!draft.success) return Response.json({ error: "invalid_policy", issues: draft.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  try {
    return Response.json({ policy: approvePolicy(draft.data) });
  } catch (e) {
    return errorResponse(e);
  }
}
