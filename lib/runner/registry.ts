/**
 * Static registry of executable sample-application revisions.
 * Static imports keep the executed source identical to the source exposed by the
 * repository connector (see tests/connector) and make it bundleable for deployment.
 */
import * as reportflowV100 from "@/demo-repositories/reportflow/revisions/v1.0.0/src/index";
import * as reportflowV110 from "@/demo-repositories/reportflow/revisions/v1.1.0/src/index";
import * as reportflowV120 from "@/demo-repositories/reportflow/revisions/v1.2.0/src/index";
import * as reportflowV121 from "@/demo-repositories/reportflow/revisions/v1.2.1/src/index";
import * as reportflowV122 from "@/demo-repositories/reportflow/revisions/v1.2.2/src/index";
import * as resolveaiV100 from "@/demo-repositories/resolveai/revisions/v1.0.0/src/index";
import * as resolveaiV110 from "@/demo-repositories/resolveai/revisions/v1.1.0/src/index";
import * as resolveaiV120 from "@/demo-repositories/resolveai/revisions/v1.2.0/src/index";
import * as creditstackV100 from "@/demo-repositories/creditstack/revisions/v1.0.0/src/index";
import * as creditstackV110 from "@/demo-repositories/creditstack/revisions/v1.1.0/src/index";
import * as creditstackV120 from "@/demo-repositories/creditstack/revisions/v1.2.0/src/index";
import { creditStackRevision } from "./adapters/creditstack";
import { reportFlowRevision } from "./adapters/reportflow";
import { resolveAIRevision } from "./adapters/resolveai";
import type { SampleAppRevision } from "./types";

const REVISIONS: SampleAppRevision[] = [
  reportFlowRevision("v1.0.0", reportflowV100),
  reportFlowRevision("v1.1.0", reportflowV110),
  reportFlowRevision("v1.2.0", reportflowV120),
  reportFlowRevision("v1.2.1", reportflowV121),
  reportFlowRevision("v1.2.2", reportflowV122),
  resolveAIRevision("v1.0.0", resolveaiV100),
  resolveAIRevision("v1.1.0", resolveaiV110),
  resolveAIRevision("v1.2.0", resolveaiV120),
  creditStackRevision("v1.0.0", creditstackV100),
  creditStackRevision("v1.1.0", creditstackV110),
  creditStackRevision("v1.2.0", creditstackV120),
];

export function listRevisions(repoId?: string): SampleAppRevision[] {
  return REVISIONS.filter((r) => !repoId || r.repoId === repoId);
}

export function getRevision(repoId: string, ref: string): SampleAppRevision {
  const rev = REVISIONS.find((r) => r.repoId === repoId && r.ref === ref);
  if (!rev) throw new Error(`Unknown revision ${repoId}@${ref}`);
  return rev;
}
