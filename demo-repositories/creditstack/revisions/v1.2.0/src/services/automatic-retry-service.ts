import type { EventBus } from "../events/event-bus";
import { MAX_AUTOMATIC_RETRIES } from "../config";
import type { ProcessingStore } from "../store/in-memory-store";
import type { ProcessingService } from "./processing-service";

/**
 * Retries pages whose attempt failed with a transient reason, without customer involvement.
 * Driven by the internal attempt.finished event (published once per attempt), not by
 * notification deliveries.
 */
export function registerAutomaticRetries(bus: EventBus, store: ProcessingStore, processing: ProcessingService): void {
  bus.subscribe("attempt.finished", ({ attempt, page }) => {
    if (attempt.status !== "failed" || !attempt.retryable) return;
    if (page.status !== "failed") return;
    const automatic = page.attemptIds.map((id) => store.attempts.get(id)).filter((a) => a?.trigger === "automatic_retry").length;
    if (automatic >= MAX_AUTOMATIC_RETRIES) return;
    processing.runAttempt(page, "automatic_retry");
  });
}
