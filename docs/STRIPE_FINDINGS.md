# Stripe sandbox findings (observed, not assumed)

All results below come from real Stripe **sandbox** runs on 2026-12-02. Raw evidence (object IDs, request IDs, preview/invoice lines, timings) is in `evidence/stripe/`. Every object was checked for `livemode: false`.

## Setup / prerequisites
- Stripe sandbox account; test-mode secret or restricted key (`sk_test_` / `rk_test_`). Live keys are refused by `lib/stripe/client.ts`.
- Restricted key permissions needed: Billing meters & meter events (write), Prices/Products (write), Customers (write), Subscriptions (write), Invoices (write — preview), Test clocks (write), Balance (read, used for the sandbox check).
- SDK `stripe@23.2.0`, API version = SDK default `2026-11-18.endive`. Integration: native **Billing Meters** (Metronome is not used).
- Cloud sandbox: run with `NODE_USE_ENV_PROXY=1`; the client uses `Stripe.createFetchHttpClient()` because the SDK's default Node `https` client bypasses `HTTPS_PROXY`.
- Subscriptions use `collection_method=send_invoice` (so no payment method is needed); this requires a customer email, so customers get a synthetic `@example.com` address. Test mode sends no email.
- Config objects are reused by `event_name` / `lookup_key`: meter `vc_smoke_unit`, price `vc_smoke_unit_usd_100`; meter `vc_credit_unit`, prices `vc_creditstack_base_2000`, `vc_creditstack_credit_graduated`.

## Smoke test — $1/unit sum meter (`npm run stripe:smoke`)
| Scenario | Submissions | Meter aggregate | Preview line | Verdict |
|---|---|---:|---|---|
| two distinct events | accepted, accepted | 2 | qty 2, $2.00 | PASS |
| duplicate delivery (same `identifier`) | accepted, **rejected** | 1 | qty 1, $1.00 | PASS |
| zero usage | — | 0 | qty 0, $0.00 (line present) | PASS |

Observations:
- **Duplicate identifier is rejected synchronously**: HTTP 400 `invalid_request_error`, message `An event already exists with identifier …` (no error `code`). Stripe documents uniqueness for a rolling ≥24h window. The application ledger must still record redelivery; the adapter treats a duplicate rejection as expected dedupe, not as a failure.
- **Aggregation latency**: meter event summaries reflected accepted events after **~50–75 s** (polled every 10 s). Once the summary had settled, the invoice preview matched on the first request.
- Zero-usage "settles" trivially (nothing was submitted). The preview does show an explicit 0-quantity line, which is the positive evidence. A later stage must not equate "nothing seen yet" with zero when events *were* submitted; the poller returns `inconclusive` on timeout.

## Hybrid — $20/mo + graduated (0–100 at $0, then $0.20) (`npm run stripe:hybrid`)
| Units | Metered qty | Metered amount | Fixed line | Preview total | Expected | Verdict |
|---:|---:|---:|---:|---:|---:|---|
| 90 | 90 | $0.00 | $20.00 | $20.00 | $20.00 | PASS |
| 95 | 95 | $0.00 | $20.00 | $20.00 | $20.00 | PASS |
| 100 | 100 | $0.00 | $20.00 | $20.00 | $20.00 | PASS |
| 101 | 101 | $0.20 | $20.00 | $20.20 | $20.20 | PASS |
| 110 | 110 | $2.00 | $20.00 | $22.00 | $22.00 | PASS |
| 115 | 115 | $3.00 | $20.00 | $23.00 | $23.00 | PASS |

Observations:
- 90 and 95 units both preview at $20.00, so **totals alone cannot detect the CreditStack retry miscount**; quantity must be compared. This is confirmed against real Stripe.
- The graduated price appears as **two lines** (Tier 1 qty 100 at $0; Tier 2 qty N−100). Reconciliation sums lines per price ID.
- The preview **mixes periods**: the $20 fixed line covers the *next* period (billed in advance), while metered lines cover the *current* period (billed in arrears). The first period's $20 was a separate `subscription_create` invoice. The reconciler judges fixed and metered lines separately to avoid double counting.

## Test clock — genuine subscription-generated invoice (`npm run stripe:clock`)
- Clock frozen at real "now", subscription created, 110 units submitted with `timestamp = now`, aggregation awaited (62 s), clock advanced to period end + 1 h (ready in ~21 s), then +2 h more so the `send_invoice` draft finalizes.
- Result: invoice with `billing_reason=subscription_cycle`, status **open** (finalized), total **$22.00**; lines: fixed 1 × $20.00, Tier 1 100 units = $0.00, Tier 2 10 units = $2.00 → **PASS**.
- Meter event timestamps must fall within the real-time window (past 35 days, ≤5 min ahead), so events are sent *before* advancing the clock, with the clock frozen at the current real time.
- The clock is kept (`KEEP_CLOCK=1`) for dashboard inspection. Stripe limits the number of test clocks per account, so delete old ones (the script deletes by default).

## Implications for the product
- Poll meter summaries for "accepted unique submitted" (a technical target, not a commercial expectation) with a bounded budget (~2–3 min). On timeout → `inconclusive`.
- Labels: `invoice_preview` for previews; finalized invoices only from test-clock runs.
- Show "pending" in the live demo for ~1 min after submission; keep these recorded runs as clearly labeled backup evidence.

## ReportFlow application usage → Stripe (`npm run sandbox:reportflow`)
Run `rf_mx5xior1_ogeeaw`, 18 isolated customers on the existing $1 meter, concurrency 6, total
wall time ~3 min 14 s. All 18 cases settled within the 18 × 10 s poll budget (aggregation
51–72 s). Stripe aggregate == ReportFlow ledger quantity in every case. Preview totals:
v1.0.0 $7.00, v1.1.0 $5.00, v1.2.0 $6.00. Details: `docs/REPORTFLOW.md`.

## ResolveAI application usage → Stripe (`npm run sandbox:resolveai`)
New dedicated meter `vc_resolveai_resolution` and $2/unit metered price
`vc_resolveai_resolution_usd_200`. Run `rai_mx5y3yy1_4rpr4q`: 8 isolated customers
(all seven scenarios on v1.2.0 + the Smart Close baseline on v1.1.0), concurrency 8, all
settled in ~62 s. Stripe aggregate == ResolveAI ledger in every case; v1.2.0 preview total
$12.00 vs $6.00 expected under the frozen policy; v1.1.0 vs v1.2.0 for identical activity:
$0.00 vs $2.00. A transport-level resend of the same usage identifier was rejected by Stripe
(HTTP 400), consistent with the smoke test. Details: `docs/RESOLVEAI.md`.

## ResolveAI agent-discovered behaviours → Stripe (`sandbox:resolveai --cases …d1…,…d2…`)
Evidence `evidence/stripe/resolveai-2026-12-02T11-07-24-821Z.json`, 4 isolated customers, all settled:
- **d1 (historical closure redelivered after AI involvement changed):**
  - v1.2.0: 1 unit → $2.00, expected $0.00 under every defined policy.
  - v1.1.0: also $2.00.
- **d2 (approved AI-executed refund, no conversational answer):**
  - v1.2.0: 0 units → $0.00, expected $2.00 under the example policy.
  - v1.0.0: bills customer confirmations, so $2.00 (match).

## CreditStack credit consumption → Stripe hybrid price (`npm run sandbox:creditstack`)
Run `cs_mx616h5c_7lsuve`, 11 isolated customers on the Phase 1 hybrid config (`vc_credit_unit`,
$20 fixed fee, graduated 100 × $0 then $0.20). All settled in about 2 min; the Stripe aggregate
equalled the app ledger in every case.
- **What was sent:** total raw units including prior usage in the period; Stripe computed the
  overage. Tier lines were summed per price, and the fixed fee (next period) was judged separately,
  as in Phase 1.
- **Required evidence types:**
  - correct usage and correct invoice: v1.1.0 c1, 110 units, $22.00;
  - wrong usage and wrong invoice: v1.1.0 c2, 115 vs 110, $23.00 vs $22.00;
  - **wrong usage, correct invoice**: v1.1.0 c3, 95 vs 90 credits, $20.00 = $20.00, flagged on
    quantity;
  - allowance boundaries: c4 100 → $20.00 and c5 101 → $20.20.
- **Paired automatic-retry regression:** the same request gives v1.0.0 $22.00 vs v1.1.0 $23.00.
- Details: `docs/CREDITSTACK.md`.
