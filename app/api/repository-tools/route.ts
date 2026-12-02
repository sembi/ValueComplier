/**
 * Simulated GitHub MCP connector over HTTP (read-only, development proof).
 * POST { tool, arguments, repository? } with header `x-demo-access: <DEMO_ACCESS_SECRET>`.
 * Returns 404 when DEMO_ACCESS_SECRET is not configured. Real source, real tool execution;
 * no GitHub OAuth, no external MCP server.
 */
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { createRepositoryConnector } from "@/lib/repository/connector";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ tool: z.string().max(64), arguments: z.record(z.string(), z.unknown()) });
const SAMPLE_REPOSITORIES = ["reportflow", "resolveai"];

function authorized(req: Request): boolean {
  const secret = process.env.DEMO_ACCESS_SECRET;
  const given = req.headers.get("x-demo-access") ?? "";
  if (!secret) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!process.env.DEMO_ACCESS_SECRET) return new Response("Not found", { status: 404 });
  if (!authorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid body" }, { status: 400 });
  const connector = createRepositoryConnector({ allowedRepositories: SAMPLE_REPOSITORIES });
  const result = connector.call(parsed.data.tool, parsed.data.arguments);
  return Response.json({ connector: "simulated-github-mcp", ...result }, { status: result.ok ? 200 : result.error.code === "forbidden" ? 403 : result.error.code === "not_found" ? 404 : 400 });
}
