# Changelog

## 1.2.0
- Credits: credits are recorded per processed page, keyed by the page id (CS-418).

## 1.1.0
- Automatic retries: pages that fail with a transient reason (`ocr_timeout`, `rate_limited`) are
  retried by the platform, up to `MAX_AUTOMATIC_RETRIES` per page. Fewer pages end up failed and
  customers rarely need to retry manually.

## 1.0.0
- Document upload, page-level processing with the extraction engine, failure reasons.
- Customer-initiated retries for failed pages (single page or all failed pages).
- Page processing notifications with at-least-once delivery.
- Credit ledger: credits are recorded from page processing notifications.
- Monthly billing periods with included credits and an allowance view.
