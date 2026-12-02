import type { ActivityLog } from "../activity/activity-log";
import { system } from "../domain/actor";
import { assertIssueTransition } from "../domain/issue";
import type { Clock } from "../platform/clock";
import type { SupportStore } from "../store/in-memory-store";
import type { ScheduledJob } from "./scheduler";

/** Archives closed issues whose reopen window has ended. */
export function archiveClosedIssuesJob(store: SupportStore, activity: ActivityLog, clock: Clock): ScheduledJob {
  return {
    name: "archive-closed-issues",
    run() {
      const now = Date.parse(clock.now());
      let archived = 0;
      for (const issue of store.issues.values()) {
        if (issue.status !== "closed" || !issue.reopenDeadline) continue;
        if (Date.parse(issue.reopenDeadline) > now) continue;
        assertIssueTransition(issue, "archived");
        activity.record("issue", issue.id, issue.status, "archived", system("archive-closed-issues"));
        issue.status = "archived";
        archived++;
      }
      return archived;
    },
  };
}
