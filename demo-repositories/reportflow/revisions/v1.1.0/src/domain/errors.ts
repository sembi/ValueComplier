export type DomainErrorCode =
  | "not_found"
  | "invalid_transition"
  | "validation_failed"
  | "conflict";

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export const notFound = (entity: string, id: string) => new DomainError("not_found", `${entity} ${id} does not exist`);

export const invalidTransition = (entity: string, id: string, from: string, to: string) =>
  new DomainError("invalid_transition", `${entity} ${id} cannot move from ${from} to ${to}`);

export const validationFailed = (message: string) => new DomainError("validation_failed", message);

export const conflict = (message: string) => new DomainError("conflict", message);
