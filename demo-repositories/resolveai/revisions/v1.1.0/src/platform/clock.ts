export interface Clock {
  /** Current time as an ISO-8601 string. */
  now(): string;
}

/** A clock that can be moved forward (sandbox and simulation environments). */
export interface ControllableClock extends Clock {
  advance(ms: number): void;
}

export const HOUR_MS = 3_600_000;

export const systemClock: Clock = {
  now: () => new Date().toISOString(),
};

export function isControllable(clock: Clock): clock is ControllableClock {
  return typeof (clock as Partial<ControllableClock>).advance === "function";
}

export function hoursBetween(fromIso: string, toIso: string): number {
  return (Date.parse(toIso) - Date.parse(fromIso)) / HOUR_MS;
}

export function addHours(iso: string, hours: number): string {
  return new Date(Date.parse(iso) + hours * HOUR_MS).toISOString();
}
