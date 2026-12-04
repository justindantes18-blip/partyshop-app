# PartyShop Account Management, Notifications, and Activity Logs Report

Date: 2026-11-15  
Status: Implemented and ready for controlled manual/staging verification  
Deployment: Not performed

## Outcome

PartyShop now has a dedicated Admin-only Account Management module, backend-enforced separation of administrative and operational records, corrected management notification scopes, Admin-only administrative realtime delivery, structured notification navigation, expanded customer and management notification coverage, and additional operational activity logging.

The implementation reuses the existing `users`, `password_resets`, `user_sessions`, `notifications`, and `admin_activity_logs` structures. No schema migration, SQL setup script, table creation, column change, data backfill, production data write, or deployment was generated or executed.

## Account Management

### Management Console

- Added an Admin-only **Account Management** sidebar entry under Administration.
- Added **Customers**, **Staff**, and **Owners** tabs.
- Added name/email/phone search and actual `users.status` filtering.
- Added create controls for Staff and Owner accounts only.
- Added permitted-profile editing, activation/deactivation, and secure password-reset initiation.
- Kept booking-derived customer classifications in the existing Customers module separate from actual account status.
- Reused the existing confirmation UI and requires explicit confirmation before Owner deactivation.
- Added responsive styling consistent with the current Management Console theme.

### API

All routes below use a dedicated Admin-only middleware and revalidate the current session account against the database:

- `GET /api/admin/accounts`
- `POST /api/admin/accounts`
- `PATCH /api/admin/accounts/:id`
- `PATCH /api/admin/accounts/:id/status`
- `POST /api/admin/accounts/:id/password-reset`

Owner, Staff, Customer, Guest, and unauthenticated requests cannot use these endpoints. Frontend hiding is an additional usability control, not the authorization boundary.

### Security behavior

- Only `full_name`, `email`, `phone`, and `address` are editable; role/status mass assignment is ignored.
- Account creation accepts only `staff` or `owner`; Admin creation and role conversion are unavailable.
- Emails and phone numbers are normalized and validated.
- Duplicate email addresses are rejected, including database uniqueness races.
- Passwords and hashes are never returned or displayed.
- New privileged accounts receive a cryptographically random, bcrypt-hashed unknown credential plus a hashed, 15-minute password-setup token.
- The setup/reset token is never returned, logged, or placed in an administrative notification.
- Existing password-reset email and public reset-page infrastructure is reused.
- If invitation delivery fails, the unusable token is removed, the account remains protected by its unknown random credential, and an Admin-only attention notification is created. An Admin can retry Password Reset after email configuration is corrected.
- Admin accounts cannot be edited, reset, or status-managed through this module.
- Self-deactivation is explicitly blocked.
- Deactivation preserves all historical business records, revokes stored sessions, and subsequent authenticated requests also reject inactive accounts through database-backed session revalidation.
- Accounts are never permanently deleted.

## Administrative and Operational Separation

### Activity Logs

Account-administration events consistently use the reserved module `account_administration`, including account creation, permitted profile changes, activation/deactivation, and administrative password-reset initiation.

Backend query rules now enforce:

- Admin: all authorized records, operational-only records, or administrative-only records.
- Owner and Staff: operational records only, even if they directly request `scope=administrative` or `module=account_administration`.
- Customer and Guest: no Management Console activity access.

The filtering occurs in the database query before rows are returned. Search, module filtering, action filtering, and result counts therefore operate only on authorized rows. The application currently has no Activity Log export endpoint, so there is no separate export path that can bypass these rules.

The existing Activity Logs UI was retained. The actor heading is now **Performed By**, and Admin receives an activity-scope filter. Owner and Staff do not receive the administrative option and remain protected by the backend even if the UI is manipulated.

### Operational audit coverage

Existing writers were preserved and checked before adding coverage. New or corrected operational logging covers:

- Booking status changes and cancellation approval/rejection.
- Sales-order status changes.
- Inventory variant creation, editing, and deletion.
- Significant Shop Settings changes.
- Business-closure creation, editing, and deactivation.

Existing logging remains in place for booking delivery/return/completion, manual payments, base inventory changes, packages, services, custom-request decisions, refund lifecycle actions, Customer Media, and Video Studio operations. Transactional writers are attached to successful mutations so rolled-back operations do not create success records.

## Notifications

### Scope mismatch correction

The Management Console reader previously used an `admin` scope while refund services also wrote `backoffice`, which could hide valid operational notifications.

The corrected behavior is backward-compatible:

- Existing operational rows using `admin` remain readable by authorized management users.
- Existing rows using `backoffice` are also readable.
- New operational notifications normalize to `backoffice`.
- Private administrative notifications use the explicit type `account_administration`, normalize to the `admin` recipient scope, and are excluded for Owner and Staff.
- Historical rows are not rewritten.
- `custom_request` remains outside the general bell so the dedicated inbox/unread workflow is not duplicated.

The same authorization builder is used for notification listing, individual read, mark-all-read, and delete. Owner/Staff cannot retrieve, mark, or delete an administrative notification by guessing its ID.

### Realtime

- Added an authenticated Admin connection set to the existing SSE service.
- Customer notification events remain isolated to the exact Customer ID.
- Operational events remain on the authorized back-office channel.
- Administrative notification events and sensitive refresh signals go only to Admin connections.
- Administrative payloads are never broadcast to Owner or Staff.
- Existing post-commit event queuing and reconnect behavior were preserved.

### Navigation

Notification navigation now uses exact structured types instead of loose message-keyword inference:

- Booking -> Bookings & Rentals.
- Sales order -> relevant Sales Order/Transactions view.
- Payment -> Transactions.
- Booking refund -> booking refund workflow.
- Sales-order refund -> sales-order refund workflow.
- Low stock -> Inventory.
- Custom Request -> exact request conversation.
- Administrative account event -> Admin-only Account Management.

Malformed or missing references do not become authorization grants; destination APIs continue to enforce ownership/role checks.

### Coverage added or corrected

- Customer delivery/fulfillment completion notifications.
- Customer rental-return confirmation.
- Customer booking completion, including QR-driven completion.
- Customer shop-order completion.
- Customer Custom Request status decisions without duplicating message-bell behavior.
- Structured `refund_booking` and `refund_sales_order` notification types across refund submission, decisions, claim methods, conversation, transfer/finalization, and cash-claim workflows.
- Corrected cancellation wording so approved refunds follow the selected claim method and existing conversation instructions rather than incorrectly requiring every refund to be collected in person.
- Deduplicated, event-driven low/out-of-stock operational alerts for manual inventory/variant writes, booking product consumption, shop-order product consumption, and cancellation restocking. Recovery clears the unresolved alert so a later low-stock condition can alert again.

No notification is added for routine page views, filters, theme changes, or AI caption generation.

## Known Schema and Infrastructure Limits

### Shared management read/delete state

The existing `notifications` table has one shared `is_read` value and one physical notification row, with no per-recipient read/dismissal relation. Independent Owner/Staff/Admin read and delete state cannot be implemented correctly with the permitted schema. The implementation therefore retains the existing shared management behavior instead of simulating per-user state or silently turning shared operational notices into one-user notices.

A future manually approved design would require recipient-specific state storage. No such schema change was created.

### Scheduled conditions

The current application has no reliable recurring worker for upcoming-event preparation or overdue-rental detection. No background scheduler was invented. Low-stock alerts are event-driven and deduplicated because inventory mutations already provide a reliable trigger. Upcoming-event and overdue-rental scheduled alerts remain future infrastructure work.

### Historical classification

Historical operational notifications with either `admin` or `backoffice` remain shared. Only explicitly classified `account_administration` notifications and activity rows are private. Older records that were not written with a reliable account-administration classification cannot be reclassified safely without a reviewed data audit/backfill, which was intentionally not performed.

## AI Caption Generator Verification

The existing AI Caption Generator was preserved rather than rebuilt. Automated verification confirms:

- It remains a Management Console feature protected from unauthenticated and Customer requests.
- Admin, Owner, and Staff retain Management Console access.
- Supported photos and MP4 videos are analyzed.
- Captions remain editable and can be copied normally.
- Temporary local media is cleaned after success and failure.
- Temporary provider video uploads are removed after success and failure.
- Captions are stateless and are not permanently saved.
- No social posting, database migration, or caption notification was introduced.
- The existing Customer Details theme correction and public-source comment cleanup remain intact.

Caption-specific result: **11 tests passed, 0 failed, 0 skipped**.

## Files

### Added

- `src/services/admin/account-management.js`
- `src/routes/admin/account-management-routes.js`
- `src/services/notifications/inventory-alerts.js`
- `public/js/admin/features/ops-account-management.js`
- `tests/account-management.test.js`
- `tests/account-management-routes.test.js`
- `tests/notification-activity-permissions.test.js`
- This report

### Modified for this implementation

- `server.js`
- `src/middleware/auth.js`
- `src/routes/admin/admin-activity-routes.js`
- `src/routes/admin/admin-sales-order-routes.js`
- `src/routes/notifications/notification-routes.js`
- `src/services/notifications/notifications.js`
- `src/services/realtime/realtime-service.js`
- Booking delivery, return, fulfillment, status, cancellation, payment, and product-restock modules
- Sales-order completion and payment modules
- Inventory item and variant write routes
- Custom Request management routes
- Refund request, claim-method, and conversation services
- Shop Settings and business-closure modules
- `public/admin.html`
- `public/css/admin.css`
- Admin client, session, routing, activity, notification, and bootstrap scripts
- Customer notification navigation
- Relevant regression tests whose expectations now use structured refund types and the new notification hook

The workspace already contained extensive unrelated/uncommitted work from earlier PartyShop tasks. Those changes were preserved and were not reset or discarded.

## Automated Verification

All commands used `DB_HOST=127.0.0.1` and `DB_PORT=1` so automated tests could not read or modify the user's local PartyShop database.

- Syntax checks: **36 relevant server/browser JavaScript files passed**.
- Focused account/permission/realtime set: **61 passed, 0 failed**.
- Payment/inventory/refund regression set: **132 passed, 0 failed**.
- Final impacted account, notification, activity, refund, fulfillment, inventory, UI, and caption set: **270 passed, 0 failed, 0 skipped**.
- AI Caption Generator subset: **11 passed, 0 failed, 0 skipped**.
- Full repository suite: **1,939 total; 1,905 passed; 29 failed; 5 skipped**.

All 29 full-suite failures are database integration scenarios in:

- `event-date-reservation-lifecycle.integration.test.js` (22)
- `event-date-reservations.integration.test.js` (7)

Each failed with `ECONNREFUSED 127.0.0.1:1`, as expected from deliberately blocking database access. No new unit, route, security, notification, refund, inventory, UI, or caption regression remained. These integration scenarios require the separately designated compatible test database and must not be run against production data.

## Manual/Staging Verification Required

Before controlled Hostinger redeployment:

1. Run the 29 database integration scenarios against an isolated, schema-compatible test database.
2. Confirm the existing `users`, `password_resets`, `user_sessions`, `notifications`, and `admin_activity_logs` columns match the application queries.
3. Verify SMTP delivery and reset links for one test Staff and one test Owner account.
4. In separate Admin, Owner, Staff, and Customer sessions, verify Account Management denial, administrative log privacy, notification privacy, shared operational notification visibility, and realtime updates.
5. Verify Customer booking/order/refund deep links with records that belong to the signed-in Customer and graceful handling of removed records.
6. Exercise low-stock -> recovery -> low-stock again for a base product and a variant.
7. Confirm the existing shared management read/delete behavior is acceptable until a separately reviewed schema enhancement is approved.
8. Perform responsive and Light/Dark visual checks for Account Management, Activity Logs, and the notification dropdown.

No automatic deployment was performed. The application changes are ready for manual review, isolated database integration testing, and a controlled staging/Hostinger redeployment process.
