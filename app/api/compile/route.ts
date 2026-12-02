import { compilePolicy } from "@/lib/compiler/compile";
import { CompileBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";
import type { Finding } from "@/lib/agent/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Draft policy from the user's decisions (not executable until approved). */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, CompileBody);
  if (!body.ok) return body.response;
  try {
    const run = await compilePolicy({ promise: body.data.promise, investigation: { ...body.data.investigation, findings: body.data.investigation.findings as Finding[] }, decisions: body.data.decisions });
    return Response.json({ draft: run.draft ?? null, problems: run.problems, status: run.result.status, usage: run.result.usage, failures: run.result.failures });
  } catch (e) {
    return errorResponse(e);
  }
}
