/**
 * Post-closure verification window: after a conversation closes, the customer can reopen the
 * issue for this many hours. When the window ends without a reopening, the issue is archived
 * and follow-ups start a new issue.
 */
export const REOPEN_WINDOW_HOURS = 24;

/**
 * Smart Close: a conversation that is waiting on the customer is closed automatically after this
 * many hours without activity.
 */
export const SMART_CLOSE_INACTIVITY_HOURS = 24;
