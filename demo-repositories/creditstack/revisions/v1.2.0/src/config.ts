/** Document-processing credits included in each monthly billing period. */
export const INCLUDED_CREDITS_PER_PERIOD = 100;

/** Length of a billing period. */
export const BILLING_PERIOD_DAYS = 30;

/** Largest document accepted for upload. */
export const MAX_PAGES_PER_DOCUMENT = 500;

/**
 * Automatic retries: after a transient failure the platform retries the page by itself, up to this
 * many times per page, so customers no longer need to retry pages manually.
 */
export const MAX_AUTOMATIC_RETRIES = 2;
