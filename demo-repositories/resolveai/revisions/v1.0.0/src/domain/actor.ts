export type Actor =
  | { type: "ai" }
  | { type: "customer" }
  | { type: "agent"; agentId: string }
  | { type: "system"; process: string };

export const AI: Actor = { type: "ai" };
export const CUSTOMER: Actor = { type: "customer" };
export const agent = (agentId: string): Actor => ({ type: "agent", agentId });
export const system = (process: string): Actor => ({ type: "system", process });

export function describeActor(actor: Actor): string {
  switch (actor.type) {
    case "agent":
      return `agent:${actor.agentId}`;
    case "system":
      return `system:${actor.process}`;
    default:
      return actor.type;
  }
}
