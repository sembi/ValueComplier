import type { SimulatedClock } from "./types";

export const DEFAULT_SIMULATION_START = "2026-11-02T09:00:00.000Z";

export function createSimulatedClock(startIso: string = DEFAULT_SIMULATION_START): SimulatedClock {
  let t = Date.parse(startIso);
  if (Number.isNaN(t)) throw new Error(`invalid simulation start ${startIso}`);
  return {
    now: () => new Date(t).toISOString(),
    advance: (ms) => {
      if (!(ms >= 0)) throw new Error("clock can only move forward");
      t += ms;
    },
  };
}
