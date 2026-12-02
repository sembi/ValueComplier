import { invalidTransition } from "./errors";

/**
 * open      – being worked on
 * closed    – its conversation was closed; can still be reopened (see REOPEN_WINDOW_HOURS)
 * archived  – reopen window ended; follow-ups need a new issue
 */
export type IssueStatus = "open" | "closed" | "archived";

export type IssueChannel = "chat" | "email";

export interface Issue {
  id: string;
  customerId: string;
  subject: string;
  channel: IssueChannel;
  status: IssueStatus;
  conversationId: string;
  openedAt: string;
  closedAt?: string;
  reopenDeadline?: string;
  reopenCount: number;
}

const ISSUE_TRANSITIONS: Record<IssueStatus, IssueStatus[]> = {
  open: ["closed"],
  closed: ["open", "archived"],
  archived: [],
};

export function assertIssueTransition(issue: Issue, to: IssueStatus): void {
  if (!ISSUE_TRANSITIONS[issue.status].includes(to)) throw invalidTransition("Issue", issue.id, issue.status, to);
}
