export interface IdGenerator {
  next(prefix: string): string;
}

/** Deterministic, prefix-scoped sequential ids: req_0001, exe_0001, ... */
export function createSequentialIds(): IdGenerator {
  const counters = new Map<string, number>();
  return {
    next(prefix) {
      const n = (counters.get(prefix) ?? 0) + 1;
      counters.set(prefix, n);
      return `${prefix}_${String(n).padStart(4, "0")}`;
    },
  };
}
