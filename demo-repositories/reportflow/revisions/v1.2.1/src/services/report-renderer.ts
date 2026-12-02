import { validationFailed } from "../domain/errors";
import type { ReportArtifact } from "../domain/report-artifact";
import type { ReportExecution } from "../domain/report-execution";
import type { ReportRequest, ReportTemplateId } from "../domain/report-request";
import type { Clock } from "../platform/clock";
import type { IdGenerator } from "../platform/ids";

interface TemplateDefinition {
  title: string;
  required: Record<string, RegExp>;
  optional: Record<string, RegExp>;
  baseRows: number;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;
const PRIORITY = /^(low|normal|high|urgent)$/;

export const REPORT_TEMPLATES: Record<ReportTemplateId, TemplateDefinition> = {
  "revenue-summary": { title: "Revenue summary", required: { period: MONTH }, optional: { region: SLUG }, baseRows: 24 },
  "inventory-aging": { title: "Inventory aging", required: { warehouse: SLUG }, optional: { asOf: DAY }, baseRows: 60 },
  "churn-cohort": { title: "Churn cohort", required: { cohortStart: MONTH }, optional: { segment: SLUG }, baseRows: 12 },
  "support-backlog": { title: "Support backlog", required: { queue: SLUG }, optional: { asOf: DAY, priority: PRIORITY }, baseRows: 30 },
};

export function validateParameters(template: ReportTemplateId, parameters: Record<string, string>): void {
  const def = REPORT_TEMPLATES[template];
  for (const [key, pattern] of Object.entries(def.required)) {
    const value = parameters[key];
    if (value === undefined) throw validationFailed(`Template ${template} requires parameter "${key}"`);
    if (!pattern.test(value)) throw validationFailed(`Parameter "${key}" has an invalid value`);
  }
  for (const [key, value] of Object.entries(parameters)) {
    if (key in def.required) continue;
    const pattern = def.optional[key];
    if (!pattern) throw validationFailed(`Template ${template} does not accept parameter "${key}"`);
    if (!pattern.test(value)) throw validationFailed(`Parameter "${key}" has an invalid value`);
  }
}

/** FNV-1a 32-bit, used for stable artifact checksums. */
function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function canonicalParameters(parameters: Record<string, string>): string {
  return Object.keys(parameters)
    .sort()
    .map((k) => `${k}=${parameters[k]}`)
    .join("&");
}

export class ReportRenderer {
  constructor(
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  render(request: ReportRequest, execution: ReportExecution): ReportArtifact {
    const def = REPORT_TEMPLATES[request.template];
    const params = canonicalParameters(request.parameters);
    const rowCount = def.baseRows + (parseInt(fnv1a(params).slice(0, 2), 16) % 17);
    const id = this.ids.next("art");
    return {
      id,
      executionId: execution.id,
      requestId: request.id,
      template: request.template,
      rowCount,
      checksum: fnv1a(`${request.template}?${params}#${rowCount}`),
      storageKey: `reports/${request.customerId}/${request.id}/${execution.id}.pdf`,
      createdAt: this.clock.now(),
    };
  }
}
