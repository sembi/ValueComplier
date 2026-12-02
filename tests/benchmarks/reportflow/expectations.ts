/**
 * Hand-entered table from docs/BUILD_PLAN.md §2 (ReportFlow). Double-entry check against
 * the reference evaluator, plus the documented behaviour of each application revision.
 * Units; $1 per unit.
 */
export const EXPECTED_UNITS = {
  per_successful_request: { s1_single_success: 1, s2_success_then_replay: 1, s3_failure_then_replay: 1, s4_identical_requests: 2, s5_all_attempts_fail: 0, s6_duplicate_notification: 1 },
  per_successful_execution: { s1_single_success: 1, s2_success_then_replay: 2, s3_failure_then_replay: 1, s4_identical_requests: 2, s5_all_attempts_fail: 0, s6_duplicate_notification: 1 },
} as const;

/** Units each revision is documented (brief, columns A/B/C) to emit. */
export const REVISION_UNITS = {
  "v1.0.0": { s1_single_success: 1, s2_success_then_replay: 2, s3_failure_then_replay: 1, s4_identical_requests: 2, s5_all_attempts_fail: 0, s6_duplicate_notification: 1 },
  "v1.1.0": { s1_single_success: 1, s2_success_then_replay: 1, s3_failure_then_replay: 0, s4_identical_requests: 2, s5_all_attempts_fail: 0, s6_duplicate_notification: 1 },
  "v1.2.0": { s1_single_success: 1, s2_success_then_replay: 1, s3_failure_then_replay: 1, s4_identical_requests: 2, s5_all_attempts_fail: 0, s6_duplicate_notification: 1 },
} as const;
