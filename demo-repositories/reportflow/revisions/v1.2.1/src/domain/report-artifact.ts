import type { ReportTemplateId } from "./report-request";

export interface ReportArtifact {
  id: string;
  executionId: string;
  requestId: string;
  template: ReportTemplateId;
  rowCount: number;
  checksum: string;
  storageKey: string;
  createdAt: string;
}
