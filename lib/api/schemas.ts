import { z } from "zod";
import { Finding } from "../agent/schemas";

export const SignedSchema = z.object({ payload: z.unknown(), signature: z.string().regex(/^[0-9a-f]{64}$/) });
const RepoId = z.enum(["reportflow", "resolveai", "creditstack"]);
const Ref = z.string().regex(/^v\d+\.\d+\.\d+$/);

export const ScenarioSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  title: z.string().min(1).max(140),
  plainEnglish: z.string().max(800),
  purpose: z.enum(["normal", "ambiguous", "failure_recovery", "boundary", "duplicate_delivery", "distinguishing"]),
  origin: z.enum(["ai_generated", "user_authored"]),
  relatedFinding: z.number().int().optional(),
  actions: z.array(z.record(z.string(), z.unknown())).min(1).max(60),
});

export const AnalyzeBody = z.object({ repository: RepoId, revision: Ref, promise: z.string().min(1).max(500), productDescription: z.string().max(300).optional(), mode: z.enum(["quick", "full"]).default("quick") });
export const CompileBody = z.object({
  promise: z.string().min(1).max(500),
  investigation: z.object({ runId: z.string(), recorded: z.boolean(), mode: z.string(), repository: RepoId, revision: Ref, findings: z.array(Finding).min(1).max(10) }),
  decisions: z.array(z.string().min(1).max(1000)).min(1).max(12),
});
export const ApproveBody = z.object({ policy: z.unknown() });
export const TestsBody = z.object({ policy: SignedSchema, findings: z.array(Finding).max(10), revision: Ref, requests: z.array(z.string().max(300)).max(6).default([]) });
export const RunBody = z.object({ policy: SignedSchema, revision: Ref, scenarios: z.array(ScenarioSchema).min(1).max(10), submitToStripe: z.boolean().default(false) });
export const ReceiptBody = z.object({ receipt: SignedSchema });
export const RegressBody = z.object({ policy: SignedSchema, scenarios: z.array(ScenarioSchema).min(1).max(10), base: Ref, head: Ref });
