import { timingSafeEqual } from "node:crypto";
import type { z } from "zod";
import { SignatureError } from "../compiler/signing";
import { LLMError } from "../agent/llm/provider";

/** Returns a Response when the request must be rejected, otherwise null. 404 when no access secret is configured. */
export function guard(req: Request): Response | null {
  const secret = process.env.DEMO_ACCESS_SECRET;
  if (!secret) return new Response("Not found", { status: 404 });
  const given = Buffer.from(req.headers.get("x-demo-access") ?? "");
  const want = Buffer.from(secret);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return Response.json({ error: "unauthorized" }, { status: 401 });
  return null;
}

export async function parseBody<T>(req: Request, schema: z.ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const raw = await req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return { ok: false, response: Response.json({ error: "invalid_request", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 }) };
  return { ok: true, data: parsed.data };
}

export function errorResponse(e: unknown): Response {
  if (e instanceof SignatureError) return Response.json({ error: "invalid_signature", message: e.message }, { status: 400 });
  if (e instanceof LLMError) return Response.json({ error: `llm_${e.kind}`, message: e.message }, { status: e.kind === "not_configured" ? 503 : 502 });
  return Response.json({ error: "failed", message: e instanceof Error ? e.message : String(e) }, { status: 500 });
}
