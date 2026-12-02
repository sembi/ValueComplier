import { investigate } from "@/lib/agent/investigate";
import { AnalyzeBody } from "@/lib/api/schemas";
import { errorResponse, guard, parseBody } from "@/lib/api/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Real runtime-LLM investigation (quick mode by default for bounded latency). */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const body = await parseBody(req, AnalyzeBody);
  if (!body.ok) return body.response;
  try {
    const { repository, revision, promise, productDescription, mode } = body.data;
    const run = await investigate({ repository, revision, promise, productDescription: productDescription ?? repository }, { mode });
    return Response.json(run);
  } catch (e) {
    return errorResponse(e);
  }
}
