/**
 * HMAC signing for client-held workflow state (approved policies, run receipts).
 * The server verifies a signature before trusting any client-supplied state, so the browser can
 * never inject arbitrary Stripe customer ids, expectations or policy changes.
 */
import crypto from "node:crypto";
import { canonicalJson } from "./policy";

export class SignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignatureError";
  }
}

export interface Signed<T> {
  payload: T;
  signature: string;
}

function secret(): string {
  const s = process.env.RUN_SIGNING_SECRET;
  if (!s || s.length < 16) throw new SignatureError("RUN_SIGNING_SECRET must be set (at least 16 characters) to sign or verify workflow state");
  return s;
}

const mac = (kind: string, payload: unknown) => crypto.createHmac("sha256", secret()).update(`${kind}\n${canonicalJson(payload)}`).digest("hex");

export function sign<T>(kind: string, payload: T): Signed<T> {
  return { payload, signature: mac(kind, payload) };
}

export function verify<T>(kind: string, signed: Signed<T> | undefined | null): T {
  if (!signed || typeof signed !== "object" || typeof signed.signature !== "string") throw new SignatureError(`missing signed ${kind}`);
  const expected = Buffer.from(mac(kind, signed.payload), "hex");
  const given = Buffer.from(signed.signature, "hex");
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) throw new SignatureError(`invalid ${kind} signature`);
  return signed.payload;
}
