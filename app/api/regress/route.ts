import { verifyApprovedPolicy } from "@/lib/compiler/compile";
import { runAcrossRevisions } from "@/lib/compiler/regress";
import { RegressBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";
import type { Signed } from "@/lib/compiler/signing";
import type { CommercialPolicy } from "@/lib/compiler/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Re-runs an approved policy and suite against two revisions (application level + source changes). */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, RegressBody);
  if (!body.ok) return body.response;
  try {
    const policy = verifyApprovedPolicy(body.data.policy as Signed<CommercialPolicy>);
    return Response.json(runAcrossRevisions(policy, body.data.scenarios, body.data.base, body.data.head));
  } catch (e) {
    return errorResponse(e);
  }
}
