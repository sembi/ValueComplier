/** Hand-entered benchmark tables (units; $2 per unit). Double-entry check for the reference evaluator. */
const S = ["s1_ai_confirmed", "s2_silence_smart_close", "s3_approved_ai_execution", "s4_human_takeover", "s5_reopened_in_window", "s6_ai_cannot_answer", "s7_duplicate_closure_notification"] as const;
const row = (...units: number[]) => Object.fromEntries(S.map((s, i) => [s, units[i]])) as Record<(typeof S)[number], number>;

export const EXPECTED_UNITS: Record<string, Record<(typeof S)[number], number>> = {
  example_frozen: row(1, 0, 1, 0, 0, 0, 1), // $2,$0,$2,$0,$0,$0,$2 = $6
  autonomous_confirmed_only: row(1, 0, 0, 0, 0, 0, 1),
  assumed_resolution: row(1, 1, 1, 0, 0, 0, 1),
  closure_after_ai_answer: row(1, 1, 1, 1, 1, 0, 1),
};

/** Units each application revision emits (documented behaviour). */
export const REVISION_UNITS = {
  "v1.0.0": row(1, 0, 1, 0, 1, 0, 1),
  "v1.1.0": row(1, 0, 1, 1, 1, 0, 1),
  "v1.2.0": row(1, 1, 1, 1, 1, 0, 1), // $12
} as const;
