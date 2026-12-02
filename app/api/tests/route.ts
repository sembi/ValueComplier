import { verifyApprovedPolicy } from "@/lib/compiler/compile";
import { generateAcceptanceTests } from "@/lib/compiler/tests-gen";
import { TestsBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";
import type { Finding } from "@/lib/agent/schemas";
import type { Signed } from "@/lib/compiler/signing";
import type { CommercialPolicy } from "@/lib/compiler/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 180;

/** AI-generated acceptance scenarios for an approved policy (validated against the app's schema). */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, TestsBody);
  if (!body.ok) return body.response;
  try {
    const policy = verifyApprovedPolicy(body.data.policy as Signed<CommercialPolicy>);
    const run = await generateAcceptanceTests({ policy, findings: body.data.findings as Finding[], revision: body.data.revision, requests: body.data.requests });
    return Response.json({ scenarios: run.scenarios, status: run.result.status, problems: run.result.residualProblems, usage: run.result.usage });
  } catch (e) {
    return errorResponse(e);
  }
}
