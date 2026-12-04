# Booking scheduling implementation report

Implemented in the existing PartyShop workspace. No deployment, schema changes, migration files, environment edits, dependency additions, or production business-record writes were performed.

## Confirmed original issues

- The event-start validator rejected past times but accepted an event only one hour away.
- Date/time normalization accepted prefixes and some nonexistent calendar dates.
- Closure support was explicitly deferred in code contracts/tests. Checkout supplied an empty disabled-date list, and neither calendar displayed closures.
- Existing deterministic team capacity, preparation/setup, turnaround, rental inventory, checkout holds, and payment recovery already provided the authoritative resource scheduling framework. Those checks were retained.

## Four-hour enforcement and payment protection

`src/utils/shared/date-time.js` now provides a fixed 240-minute minimum using server time. Submitted calendar times are interpreted in Asia/Manila; MySQL UTC handling is unchanged. Exactly 240 minutes passes; one minute short, invalid dates/times, midnight crossings, and month/year transitions are covered by tests. Persisted MySQL Date objects and valid SQL timestamp normalization remain supported; customer request dates use strict ISO validation.

The same gate runs in customer availability preview, rental availability checking, direct booking creation, regular/AI combined checkout preparation, the shared booking creation factory, and prepared-booking revalidation. Closures cover the entire inclusive event date range, with a maximum range of 366 days. Client-supplied clocks and minimum-notice values are ignored.

New commitments recheck under the shared scheduling transaction. Reused combined checkouts defer notice validation to their stored booking. Confirmed/pending commitments and existing provider sessions are exempt from the new notice gate in that revalidator. Existing replay paths for active, paid, and uncertain provider checkouts remain ahead of new-booking validation. Webhooks, successful-payment reconciliation, remaining-balance handling, cancellation, authentication, and notification processing were not rewritten.

## Business closure management and concurrency

Shop Settings now contains a Business Closures section with date-range viewing, active/inactive rows, single-day/range creation, optional internal reasons, editing, and deactivation confirmation. The form preserves errors and prevents duplicate in-flight submissions.

| API | Access and behavior |
| --- | --- |
| `GET /api/shop-settings/availability` | Public bounded date range; returns dates and server timing only |
| `GET /api/shop-settings/closures` | Existing back-office authorization; includes internal reasons and active/inactive records |
| `POST /api/shop-settings/closures` | Owner/admin only; creates a closure |
| `PUT /api/shop-settings/closures/:id` | Owner/admin only; edits or deactivates a current/future closure |
| `GET /api/customer-service-schedule` | Existing customer endpoint; adds closure dates and timing metadata |

Staff can view closures but cannot mutate them. Customers cannot use management endpoints. Authorization uses the existing authenticated database-backed role middleware plus a service-level owner/admin check. SQL parameters carry all user values; public availability and AI evidence omit reasons and creator identifiers.

Active overlapping ranges are rejected with 409. Duplicate inactive creations for the same range are also rejected. Historical closure records cannot be edited. Activation is blocked when accepted/unresolved booking commitments overlap; no bookings or payment records are cancelled or deleted.

The conservative protection includes nonterminal `awaiting_payment` booking records, even when a resource hold has expired. Expiring a hold alone does not cancel a booking or remove its manual-payment/status recovery possibilities. Such records must be resolved through the existing booking lifecycle before activating an overlapping closure.

Closure mutations and all new booking/prepared-checkout transactions share MySQL advisory lock `partyshop:booking-schedule`, using the existing transaction helper. The lock is acquired before transaction work and held through commit/rollback; locking reads see current closure/commitment data. Concurrent duplicate requests or a closure-versus-booking race cannot both commit conflicting states through these application paths. Normal bookings still share dates when the existing team/rental validators allow them.

## Calendars and checkout controls

- Customer calendar adds **Shop Closed**, keeps own booking cards/navigation, and continues distinguishing scheduled events from unavailable dates. Failed availability loads show an unavailable state instead of claiming a date is open.
- Checkout and Custom Package Builder reuse the existing date/time picker. Closed and past dates are disabled; same-day times obey the server cutoff, and today becomes unavailable if no eligible time remains. Multi-day selections are validated across the full range.
- The browser advances the received server clock with a monotonic timer rather than using a customer-supplied wall clock. Final backend validation remains authoritative.
- Selected services/packages remain in the cart when scheduling becomes unavailable. Customer controls refresh while open; owner changes trigger the existing SSE infrastructure, with focus/reconnection and periodic refresh to recover missed or cross-process events.
- Admin calendar shows closures separately from booking counts. Shop Settings list refreshes without replacing an unsaved form. Existing pink/white components and Material Symbols are reused; no inline CSS or embedded JavaScript was added to HTML.

## Existing conflict engine and AI compatibility

Resource/team capacity, setup/preparation, turnover, rental stock, self-exclusion, holds, and existing transaction behavior remain in their established modules. No date becomes globally blocked merely because another event exists.

Trusted conflict evidence now includes additive `business_availability` data. Closure dates enter evidence hashes and compact AI input without private notes. Closure mutations broadcast public availability invalidation and the existing Booking Conflict invalidation event after commit. Existing model configuration, prompt instructions, and response contracts were preserved. Historical/confirmed conflict analysis never calls the four-hour validator. AI-disabled analysis continues returning trusted deterministic evidence.

## Validation

Final results from the completed validation run:

- Runtime: Node.js 24.22.2.
- JavaScript: all 486 project JavaScript files parsed successfully; 35 changed/entry-point files passed `node --check`. The final combined-checkout adjustment and its tests also passed `node --check`.
- `npm test`: **1,682 total: 1,648 passed, 29 database-dependent failures, 5 skipped**.
- New/expanded coverage includes time boundaries, invalid/manipulated API input, actual regular/AI/combined route handlers, prepared-checkout revalidation, active/paid/ambiguous replays, role authorization, privacy, duplicate activation/deactivation behavior, both closure-versus-booking race orderings, calendar rendering, and historical/AI-disabled analysis.
- Read-only live MySQL integration: **1 passed**. Verified public closure reads, UTC sessions, lock contention, rollback, release, and reacquisition. This test performed no business-record writes or schema changes.
- `npm audit`: **0 vulnerabilities**, after retrying with registry access and a temporary cache. No package versions changed.
- Browser visual inspection: **blocked** by `The browser access host is unavailable`. Calendar and form rendering/behavior were tested by executing the production JavaScript with controlled UI fixtures; desktop/mobile browser layout inspection is not claimed.
- Live closure create/edit/deactivate and complete real PayMongo checkout were **not** exercised against the existing database/provider. HTTP/handler tests use isolated in-memory adapters. No claim of full production integration readiness is made.

The 29 database-dependent failures are in `tests/event-date-reservation-lifecycle.integration.test.js` (22) and `tests/event-date-reservations.integration.test.js` (7). These existing suites create/change fixture records and include legacy date-reservation coverage. They were deliberately run with `DB_HOST=127.0.0.1` and `DB_PORT=1` so they could not mutate the configured database. Their connection refusals remain visible; they were not deleted or converted to passing results. The opt-in read-only lock test is skipped during the general suite and was run separately against the configured database.

## Deployment settings and operational limits

No new production environment settings, worker, Redis service, VPS, or dependency is required. Advance notice is fixed at 240 minutes, separate from `minimum_turnaround_minutes`.

Deploy the matching server and client files together when you choose to deploy. All application instances that create bookings or change closures must use this version and the same MySQL primary for the shared advisory lock. Mixed old/new writers or direct database writes outside this protocol are not covered by its concurrency guarantee. The configured database successfully supported the lock during read-only testing.

Normal application INSERT/UPDATE permissions on the existing closure table are required for owner/admin management; those writes were intentionally not executed during verification. Availability failures reject new commitments rather than assume the shop is open.

## Database Changes Required — For ChatGPT Review

**No database changes are required.** Read-only schema inspection confirmed the existing InnoDB `business_closures` table has `id`, `start_date`, `end_date`, `reason` (255 characters), `is_active`, `created_by`, `created_at`, and `updated_at`, plus the primary key, active-range index, and creator index. Relevant existing booking/checkout tables also use InnoDB. The implementation uses these existing fields and the existing MySQL advisory-lock transaction mechanism.

No migration or schema-changing SQL was written or executed. No existing production business records were modified as setup or test fixtures.

## Exact files changed for this request

This list is relative to the workspace snapshot taken immediately before this scheduling task, preserving changes from earlier work.

### Modified (35)

- `src/routes/booking/booking-create-routes.js`
- `src/routes/booking/booking-paymongo-checkout-routes.js`
- `src/routes/booking/customer-availability-routes.js`
- `src/routes/checkout/checkout-availability-routes.js`
- `src/routes/checkout/combined-checkout-prepare-routes.js`
- `src/routes/system/shop-settings-routes.js`
- `src/services/ai/booking-conflicts/booking-conflict-ai.js`
- `src/services/booking/booking-conflict-evidence.js`
- `src/services/booking/booking-creation.js`
- `src/services/booking/booking-event-schedule.js`
- `src/services/booking/customer-flexible-availability.js`
- `src/services/checkout/prepared-booking-checkout.js`
- `src/services/realtime/realtime-events.js`
- `src/services/realtime/realtime-service.js`
- `src/utils/shared/date-time.js`
- `public/js/admin/features/ops-booking-desk.js`
- `public/js/admin/features/ops-config.js`
- `public/js/customer/app.js`
- `public/js/customer/features/bookings.js`
- `public/js/customer/features/checkout.js`
- `public/js/customer/features/dashboard.js`
- `public/js/customer/features/package-builder.js`
- `public/js/shared/realtime-client.js`
- `public/css/admin.css`
- `public/css/style.css`
- `tests/booking-checkout-regressions.test.js`
- `tests/booking-resource-architecture-part1.test.js`
- `tests/customer-scheduling-overtime-ui.test.js`
- `tests/customer-shared-availability-flow.test.js`
- `tests/phase1-scheduling-metadata.test.js`
- `tests/phase7-customer-flexible-availability.test.js`
- `docs/scheduling-phase1-contract.md`
- `docs/service-team-scheduling.md`
- `public/admin.html`
- `public/index.html`

### Created (7)

- `src/services/booking/business-closures.js`
- `src/routes/system/business-closure-routes.js`
- `public/js/shared/business-availability.js`
- `tests/business-scheduling.test.js`
- `tests/business-scheduling-ui.test.js`
- `tests/business-scheduling-lock.integration.test.js`
- `docs/BOOKING-SCHEDULING-IMPLEMENTATION.md`
