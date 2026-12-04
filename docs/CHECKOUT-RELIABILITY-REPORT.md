# Checkout reliability implementation and readiness review

Date: 8 November 2026. This report covers this checkout improvement pass, relative to the workspace as it existed at its start. Earlier security and scheduling changes were preserved.

**The implementation is not a complete production-readiness sign-off.** The consent, recovery, login, closure-management, transaction-resource, and stock-status fixes are implemented. Product reservations before payment, isolated database write/concurrency tests, and real-browser verification remain outstanding. No deployment, schema changes, migrations, production fixtures, or dependency changes were performed.

## Confirmed defects and changes

| Finding | Change |
|---|---|
| A PayMongo cancel return restored the cart without first checking payment. | Both success and cancel navigation now read customer-owned server payment state. A recorded payment takes precedence over URL flags. An unconfirmed payment preserves the draft. |
| The pending checkout contained cart lines but omitted event, venue, fulfillment, payment-plan, and form state. It persisted indefinitely in local storage. | Tab-scoped session storage now keeps the required checkout inputs for two hours, checks the customer ID, and discards legacy local-storage drafts. |
| Booking creation could claim or replay an attempt before checking agreement flags. | Agreement validation now precedes claiming/replaying the booking attempt. Existing combined/sales agreement validation remains in place. |
| Agreement controls were scattered through the payment/review screens. | One mandatory native dialog gates the final checkout dispatcher. Earlier panels remain informational; their checkboxes were removed. |
| Browser deposit/allocation arithmetic did not round identically to the server. | Browser calculations now follow the existing server cent rounding. The modal uses the same breakdown function as the review UI. |
| Post-commit notification callbacks retained the connection and advisory locks during publication. | Commit completes, locks release in reverse order, and the connection releases before callbacks run. Callback failures are logged and cannot trigger rollback of committed work. |
| Sales finalization acquired inventory locks in item iteration order. | It now locks sorted inventory IDs, then sorted variant IDs, before stock mutations. Existing conditional stock decrements and payment replay guards remain. |
| Sales stock status subtracted the sold quantity twice when classifying the remaining stock. | Status is calculated before assigning the decremented quantity. For example, selling one of two units now leaves quantity 1 with status `low`, rather than incorrectly marking it `out`. This follows [MySQL's documented UPDATE assignment semantics](https://dev.mysql.com/doc/refman/8.0/en/ansi-diff-update.html). |
| Login's promotional side contained nested workspace, checklist, budget, and instructional cards. | Replaced with spacious branding, one message, one short description, and a pause control. |
| Closure settings exposed native dates, a status dropdown, manual range filters, and a refresh button. | Replaced with Shop Closed Dates, calendar controls, optional private reason, Close Selected Dates, Edit Dates, and Reopen Dates. |

## Phases

- **A — inspection:** traced all three creation paths, PayMongo preparation/replay, status reads, agreement checks, checkout storage and navigation, trusted payment allocation, transaction callbacks, sales deductions, rental holds, service-team reservations, closure validation, service-duration rules, and the prior integration failures.
- **B — consent and recovery:** implemented the mandatory gate, owned status read, bounded draft, paid-first return handling, and reuse of existing attempts/records.
- **C — UI:** implemented login messaging and simplified closure management using a shared calendar month model. Real-browser visual verification is blocked by the browser host.
- **D — integrity:** fixed confirmed transaction-resource and stock-status defects; retained existing payment finalizers, resource reservation rules, and AI trust boundaries. The missing product payment hold is explicitly unresolved below.
- **E — verification:** added behavioral tests and ran syntax, unit/runtime tests, read-only database checks, and dependency audit. Database write tests remain blocked from the configured business database.

## Before You Pay

The final dispatcher covers packages, standalone services, rentals, products, mixed transactions, and AI Custom Package Builder transactions. The remaining-booking-balance action also uses the dialog.

Opening the dialog performs no booking/order creation or PayMongo session creation. It shows the transaction type, total, due-now amount, remaining balance, and applicable payment conditions. Product-only checkout omits rental conditions; rental conditions appear only when rentals are present. The native dialog provides focus containment, Escape cancellation, and background inertness. Back and Escape leave payment unsubmitted. The checkbox begins unchecked on every opening; the confirm button is disabled until checked; the dispatcher shares one in-flight promise to prevent double submission. Focus returns to the initiating control.

No new refund or cancellation policy, blanket non-refundable statement, or invented full-terms URL was introduced. The workspace does contain legacy non-refundable language, but it does not establish an approved comprehensive policy. The new copy tells customers to resolve unclear cancellation/rescheduling/refund arrangements with PartyShop before paying. An approved policy and URL remain an owner decision.

The server records the first validated acknowledgment's `checkout-conditions-v1` version and server timestamp in existing `checkout_attempts.response_json.payment_acknowledgment`. Subsequent response updates preserve that object. This is a version of the displayed checkout conditions, not a claim that a comprehensive legal policy has been approved. Existing agreement columns/flags continue to be validated.

The existing **50% of the combined booking-plus-shop total** rule is unchanged. No product-upfront exception was introduced. Full payment remains an existing selectable option. Browser/server allocations were compared at cent boundaries; PayMongo requests and financial allocation continue to use server-trusted totals.

## Recovery behavior and limits

The draft retains cart quantities/configuration, direct-package selection, selected add-ons, AI draft identity/review, event dates/times/type, guest-related inputs, structured venue names and official codes, notes, rental-return selection, fulfillment method/date/time/phone/address/instructions, payment plan, and the attempt/prepared-record references. Inputs are restored to Review & Pay; acknowledgment is always reset.

- Storage is per tab and per customer, with a two-hour lifetime. Authentication clearing/logout, successful checkout, and the existing direct-selection abandonment path remove the draft. Legacy local storage is discarded. Customer name/email inputs, credentials, password fields, file contents, card data, and authentication tokens are not serialized by the draft collector. Requested phone/address/notes remain local business inputs until expiry or clearing.
- A draft is saved before creation and again after prepared record IDs become available. An interruption after a server commit can still be found by attempt key even if the response never reached the browser.
- Success/cancel returns, a reload with a pending draft, and a back-forward-cache return check server state. The notice is **Payment Not Completed** when payment is not confirmed; it distinguishes verification failures in its message. URL flags are never proof of payment.
- A matching ready attempt reuses the server-returned existing session. Prepared standalone bookings/orders resume through their owned payment endpoints, retaining server-staged customization references. A changed draft cannot silently submit a fresh duplicate of an unresolved prepared checkout; its prior reviewed details are restored instead.
- Processing and ambiguous provider states are left to the existing server idempotency/recovery rules. Manual-review and expired attempts remain protected. A failed attempt without any prepared records can receive a fresh key after the status read. These rules favor avoiding duplicate charges over automatically bypassing an unresolved checkout.
- New preparations retain server checks for four-hour notice, closures, resources, and trusted prices. Valid already-accepted payment sessions retain their existing recovery path near the event start.
- Browser `File` objects cannot be restored. Their affected references are recorded without bytes. A ready payment session or prepared standalone record reuses staged references. A combined attempt that has not obtained a usable provider session may still require the affected file inputs to be selected again through the existing preparation path. This was not verified end to end in a browser.
- Expired/manual-review attempts require the existing recovery/resolution process. This pass does not invent a provider cancellation endpoint or silently abandon an unresolved charge. A tab that is closed, a draft older than two hours, or a different browser cannot recover these local form inputs from this draft.

## Login and closed-date UI

Login cycles the five requested messages every five seconds with a short fade/slide. It pauses when hidden, outside the visible auth view, manually paused, or under reduced motion. A single timer is retained and cleared on page hide. The first message is present in static HTML. Form controls, passkeys, guest checkout redirection, and authentication endpoints are preserved. Existing compact mobile behavior keeps the login form primary and hides the promotional panel at narrow widths.

Closed-date controls use the checkout calendar's extracted month/day model, adapted to admin styling. Selecting Closed from also selects that date as Closed until when needed; ranges, month navigation, arrow keys, Home/End, Page Up/Down, Escape, and focus return are supported. Past days are disabled; already-closed days are marked but selectable for inspection. Admin uses the server's Manila **today**, not the customer four-hour cutoff. Existing historical-edit restrictions remain.

The private list now loads all current/upcoming closures, including dates beyond the next calendar year, without manual range filters. Reasons remain behind back-office authorization. Create defaults active; reopening is an update preserving the record. The list refreshes on save/edit/reopen, realtime invalidation/resync, and focus, with request coalescing and debounce; refreshing the list does not rebuild the unsaved form. The shared sixty-second invalidation poll was removed; active customer checkout retains its existing cutoff refresh. The settings grid now aligns the profile preview to its content rather than stretching it to the full form height.

## Integrity and concurrency review

The existing booking schedule advisory lock, sorted service-team locks, rental inventory validation, self-exclusion on prepared revalidation, provider ambiguity protection, and payment/webhook idempotency remain in use. The global date-reservation legacy helper was not reintroduced as a ban on independent same-date bookings. Removing post-commit work from the lock lifetime reduces unnecessary contention.

Rental availability still subtracts damaged/lost stock and protected reservations over the event range. Hold expiry still consults provider state and preserves unresolved payments. Combined payment finalization remains transactional; allocations, partial/full balances, receipt generation, fulfillment state, and late-cancelled-payment reconciliation retain their existing services. AI Conflict evidence/contracts and AI Builder trust/validation paths were not rewritten; Builder submission reaches the same consent/recovery dispatcher.

The duration review found an explicit existing rule: `duration_hours` is the included coverage allowance, used for overtime, while an event shorter than that allowance is allowed. Existing behavioral tests enforce that rule. Clown/Magician customer labels now say **Included Performance Duration** to make the distinction clearer. A separate minimum performance/event duration is not configured or enforced by that model. If a one-hour performance must prohibit a thirty-minute event, that is a specific business-rule decision still needed; this pass does not silently change all service allowances into minimum event lengths.

### Remaining product concurrency gap

Trusted sales preparation locks product/variant rows and checks physical stock, but creating an unpaid order does not reserve that quantity. Stock is deducted only during payment finalization. Thus two customers can prepare sessions for the last unit. Conditional decrements prevent negative stock and repeated finalization prevents double deduction, but the second customer can already have paid before fulfillment fails. Sorted finalization locks do **not** solve this reservation gap. This remains a release blocker for a claim of full last-unit checkout reliability.

## Database Changes Required — For ChatGPT Review

No schema changes or SQL migration files were created or executed in this pass. Read-only inspection confirmed the existing acknowledgment JSON field and current order/inventory/closure fields.

For the unresolved product-payment reservation gap, review a dedicated durable product/variant hold design before implementation: ownership by checkout attempt and order/group, reserved quantity, lifecycle state, expiry, and appropriate identity/lookup constraints. Preparation must reserve atomically under inventory locks; resumption must exclude its own hold; capture must consume it once; confirmed cancellation/expiry must release it once; ambiguous or already-paid provider state must prevent premature release. Product-only and combined checkout must share the same mechanism. The owner should approve the hold-expiry policy and manually handle any schema revision; no speculative schema or reservation migration is included here.

No schema revision is needed for the implemented consent timestamp, draft storage, UI, callback-release, or stock-status fixes. A server-persisted cross-device draft would be a separate design decision; this pass uses bounded tab storage.

## Verification

**Final full suite: 1,717 tests; 1,683 passed, 29 failed, 5 skipped.** All 35 added behavioral tests passed. All 493 JavaScript files parsed, and `node --check` passed for all 29 changed/new JavaScript files. The separate read-only MySQL lock test passed (1/1). Verification includes:

- Parsing every application/test JavaScript file and checking changed JavaScript with `node --check`.
- Behavioral tests of the actual modal and dispatcher: seven compositions, unchecked/disabled state, double clicks, cancellation/Escape, focus-return calls, no preparation before acknowledgment, and matching cent allocations.
- Customer-bound/expired draft rejection, restoring schedule/venue codes/notes/fulfillment, excluding files/password fields, paid/unpaid/offline cancel/success/reload branches, and customer-scoped server status reads.
- Login timer looping/visibility/reduced-motion behavior and same-day closure selection without a four-hour restriction.
- Transaction callback ordering, rollback suppression after commit, connection destruction on uncertain lock release, and stock-status/replay tests for both products and variants.
- Existing scheduling, AI, resource, payment, receipt, cancellation, rental, and realtime tests in the full suite.
- A passing read-only MySQL scheduling-lock integration test against the configured database. Read-only column inspection, acknowledgment JSON preservation, and a recovery-status join against a nonexistent customer also succeeded.
- `npm audit`: **0 vulnerabilities**. The sandboxed network request failed; the approved network retry succeeded. No packages or lockfiles were changed.

Browser access returned **“The browser access host is unavailable.”** No real-browser desktop/mobile screenshots, tab/focus behavior, visual layout, PayMongo UI interaction, live payment, or webhook-delivery test is claimed. The UI tests execute production functions using VM/DOM adapters; they do not replace browser validation. No production data was modified to test concurrency.

The configured business database is reachable. The 29 write-integration tests were deliberately run with `DB_HOST=127.0.0.1` and `DB_PORT=1`, because their fixture creation and deletion must not run against that database. Each failed with `ECONNREFUSED` before its business assertion. This is an **unavailable isolated integration environment**, not proof that those assertions pass or that the application is defect-free. They were not disabled or weakened. The legacy date-reservation fixtures also require review as legacy coverage rather than evidence that current production bookings must block an entire date.

## Exact implementation files

New files:

- `public/js/customer/features/payment-consent.js`
- `public/js/customer/features/checkout-recovery.js`
- `public/js/customer/features/login-promotion.js`
- `public/js/admin/features/closure-calendar.js`
- `public/js/shared/calendar-days.js`
- `tests/checkout-reliability-ui.test.js`
- `tests/checkout-recovery-status.test.js`
- `tests/checkout-transaction-resources.test.js`
- `tests/sales-stock-finalization.test.js`
- `docs/CHECKOUT-RELIABILITY-REPORT.md`

Updated files:

- `public/index.html`, `public/admin.html`
- `public/css/style.css`, `public/css/admin.css`
- `public/js/customer/app.js`
- `public/js/customer/features/auth.js`, `catalog.js`, `checkout.js`, `payments.js`
- `public/js/admin/features/ops-config.js`
- `public/js/shared/business-availability.js`
- `src/database/transaction.js`
- `src/routes/booking/booking-create-routes.js`
- `src/routes/checkout/combined-checkout-prepare-routes.js`, `combined-checkout-status-routes.js`, `sales-order-checkout-routes.js`
- `src/routes/system/business-closure-routes.js`
- `src/services/checkout/checkout-attempts.js`
- `src/services/sales/sales-order-payments.js`
- `src/services/booking/business-closures.js`
- `tests/booking-checkout-regressions.test.js`
- `tests/booking-resource-architecture-part1.test.js`
- `tests/business-scheduling-ui.test.js`
- `tests/frontend-identity-security.test.js`

Three prior UI/security test expectations were updated to the requested renamed controls and removal of legacy storage. Added behavioral tests cover the replacement behavior. Existing database integration tests remain unchanged.

## Decisions and validation needed before release

1. Resolve product payment holds and verify two-customer last-unit/variant/combined contention on an isolated database.
2. Run the full write-integration suite against a dedicated, correctly provisioned test database; inspect any underlying schema, fixture, or application failures then exposed.
3. Restore browser automation access and verify actual responsive layouts, keyboard navigation, modal focus, every checkout composition, and provider-return restoration with representative customization files.
4. Supply approved cancellation, rescheduling, refund, damage/loss, and return-policy text/URL if fuller contractual wording is required.
5. Confirm whether any service category has a minimum performance duration distinct from its existing included-hours allowance.

## Individual investigation of the 29 database failures

Every entry below failed in fixture setup/cleanup with `ECONNREFUSED 127.0.0.1:1`; no business assertion was reached. No failure was attributed to a missing schema without evidence. The configured database remains reachable; an isolated write-test target was deliberately not substituted with production.

Additional static review found stale expectations in several legacy date-row lifecycle cases: current `revalidatePreparedBookingCheckout` deliberately releases whole-date rows after validating actual resources. Their expectation that those rows survive payment preparation is incompatible with that path. They need replacement assertions for protected rental/service-team capacity on an isolated fixture, not weakening of resource guarantees or reinstating a global same-date ban. The legacy helper-only tests can remain scoped to compatibility behavior.

| Test | Runtime classification | Source review / remaining question |
|---|---|---|
| A1: newly prepared booking has an expiring prepared event-date reservation | Isolated database unavailable | Fixture explicitly reserves legacy whole-date rows; does not prove current booking creation reserves resources. |
| A2: successful mocked booking checkout moves the reservation to awaiting_payment without expiry | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| A3: required 50% webhook payment confirms the booking and books the date | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| A4: remaining-balance payment makes the booking paid while its booked date stays held | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| A5: replaying the same PayMongo webhook has no duplicate payment or reservation effect | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| A6: prepared rental revalidation excludes the Booking itself | Isolated database unavailable | Actual rental self-exclusion/conflict assertion remains unexecuted against MySQL. |
| A7: a genuine rental conflict from another Booking blocks revalidation | Isolated database unavailable | Actual rental self-exclusion/conflict assertion remains unexecuted against MySQL. |
| A8: an overlapping range from another Booking blocks revalidation | Isolated database unavailable | Actual rental self-exclusion/conflict assertion remains unexecuted against MySQL. |
| B6: customer cancellation request alone does not release the event date | Isolated database unavailable | Cancellation lifecycle and legacy-row cleanup assertion remains unexecuted against MySQL. |
| B7: cancellation rejection does not release the event date | Isolated database unavailable | Cancellation lifecycle and legacy-row cleanup assertion remains unexecuted against MySQL. |
| B8: approved cancellation uses the dedicated flow and removes all booking date rows | Isolated database unavailable | Cancellation lifecycle and legacy-row cleanup assertion remains unexecuted against MySQL. |
| B9: generic status update cannot cancel or reactivate a released cancelled booking | Isolated database unavailable | Cancellation lifecycle and legacy-row cleanup assertion remains unexecuted against MySQL. |
| C10/C13: prepared multi-day combined Custom Package has one expiring row for every inclusive day | Isolated database unavailable | Fixture explicitly reserves legacy whole-date rows; does not prove current booking creation reserves resources. |
| C11: successful mocked combined checkout moves all booking dates to awaiting_payment without expiry | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| C12: required combined payment changes every booking date to booked | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| C14: standalone Sales Order finalization records one trusted transaction and deducts stock once | Isolated database unavailable | Payment amount, stock, or webhook idempotency assertion remains unexecuted against MySQL; adapter tests are not a substitute. |
| C15: an incomplete verified Sales Order amount cannot mark the order paid | Isolated database unavailable | Payment amount, stock, or webhook idempotency assertion remains unexecuted against MySQL; adapter tests are not a substitute. |
| C16: replaying a signed Sales Order webhook does not duplicate revenue or stock deduction | Isolated database unavailable | Payment amount, stock, or webhook idempotency assertion remains unexecuted against MySQL; adapter tests are not a substitute. |
| D14: shop-only combined checkout creates no event-date reservation rows | Isolated database unavailable | Product-only combined checkout must not create event-date rows; live write behavior not verified. |
| E15: definite PayMongo rejection before session creation releases the prepared date | Isolated database unavailable | Definite provider rejection cleanup requires isolated end-to-end database validation. |
| E16: ambiguous PayMongo network failure retains the prepared date until TTL reclaim | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| E17: session-created persistence failure recovery preserves awaiting_payment without expiry | Isolated database unavailable | Stale legacy-row lifecycle expectation in addition to the environment block; resource protection must be tested instead. |
| two concurrent bookings cannot reserve the same single event date | Isolated database unavailable | Direct legacy reservation-helper coverage; not an application-wide prohibition on independent same-date bookings. |
| overlapping multi-day event ranges cannot both be reserved | Isolated database unavailable | Direct legacy reservation-helper coverage; not an application-wide prohibition on independent same-date bookings. |
| non-overlapping event dates can both be reserved | Isolated database unavailable | Direct legacy reservation-helper coverage; not an application-wide prohibition on independent same-date bookings. |
| retrying the same booking reservation is idempotent | Isolated database unavailable | Direct legacy reservation-helper coverage; not an application-wide prohibition on independent same-date bookings. |
| expired prepared reservation can be reclaimed | Isolated database unavailable | Direct legacy reservation-helper coverage; not an application-wide prohibition on independent same-date bookings. |
| awaiting_payment reservation cannot be reclaimed | Isolated database unavailable | Direct legacy reservation-helper coverage; not an application-wide prohibition on independent same-date bookings. |
| reservation can move to booked and then be released | Isolated database unavailable | Direct legacy reservation-helper coverage; not an application-wide prohibition on independent same-date bookings. |

The schema and real concurrency outcome of these write scenarios remain unverified. No tests were skipped or removed to convert these failures into a green suite. The five existing conditional skips remain reported; the opt-in read-only lock scenario was also run separately and passed.
