/** An end customer reopening a closed issue within the reopen window. */
export interface IssueReopening {
  id: string;
  issueId: string;
  closureId: string;
  reason: string;
  hoursSinceClosure: number;
  at: string;
}
