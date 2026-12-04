# Landing Theme, Customer Tutorial, and AI Assistants Report

Date: 2026-11-15

## Landing page and shared theme

Modified files:

- `public/index.html`
- `public/css/style.css`
- `public/js/customer/core/preload.js`
- `public/js/customer/core/actions.js`
- `public/js/customer/features/profile.js`

The public navigation now includes a keyboard-accessible Light/Dark button with a state-aware icon, label, title, and accessible name. It uses the existing `data-theme` attribute and `customerTheme` browser preference.

The head preload script applies the saved preference before the main stylesheet is loaded, preserving the established Light default when no valid preference exists. The same helper synchronizes the landing button and Customer Portal switches. Because landing, Login, Signup, public catalog pages, and the Customer Portal share the same document theme, the selection remains consistent through those views and after logout. Storage access is guarded so a blocked `localStorage` does not stop page initialization; in that case the current-page theme still works but cannot survive a browser restart.

The public navigation, landing surfaces, controls, authentication surfaces, and responsive menu continue to use shared theme variables. A compact three-action mobile navigation layout accommodates Theme, Log In, and Sign Up.

## Customer tutorial

Modified files:

- `public/index.html`
- `public/js/customer/features/dashboard-tour.js`
- `tests/customer-dashboard-tour-frontend.test.js`
- `tests/landing-theme-and-tour-persistence.test.js`

The existing guided tour now has nine conceptual steps, in this order:

1. Packages
2. Services
3. Rentals and Shop Items
4. AI Chatbot
5. AI Budget Estimator
6. AI Custom Package Builder
7. Service Calendar
8. My Bookings and My Orders
9. My Custom Requests and My Media

The two AI Helper features intentionally use the same real dashboard target while receiving separate explanations. Each explanation states the applicable estimate, availability, checkout, reservation, record, or media limitation. The tour filters missing or hidden targets before it starts instead of retrying an unavailable step indefinitely.

The recurring-popup defect was the persistence failure path: `localStorage` exceptions were silently ignored, `readStoredStatus()` returned no status, and a later page session could prompt again. No logout path was found removing the customer-specific tour key, and initialization is guarded against duplication.

Skip and Finish now validate and store `skipped` or `completed` under the existing customer-specific key. The status is written to in-memory state and `sessionStorage` as a safe session fallback in addition to `localStorage`. Manual **Take a Tour** replay does not remove or overwrite the saved dismissal.

Persistence remains browser- and origin-specific. Clearing site data, using another browser/profile/device, or visiting a different origin can show the tutorial again. Cross-device synchronization would require server-side storage and was intentionally not added.

## Customer AI Chatbot

Modified files:

- `public/js/customer/features/chatbot.js`
- `src/services/ai/chatbot/customer-chatbot-planner.js`
- `src/services/ai/chatbot/customer-chatbot-responder.js`
- `src/routes/ai/chatbot/customer-chatbot-routes.js`
- `tests/customer-chatbot-planner.test.js`

The existing allowlisted catalog, availability, shop-information, booking/order, balance, receipt, and status tools remain intact. No write tool was added.

The greeting and quick questions now cover booking, the Budget Estimator, Custom Package Builder, payment status, orders and receipts, cancellation/refund requests, and Custom Requests. New allowlisted navigation actions point only to the existing signed-in My Custom Requests and My Media pages; guest defense still redirects private destinations to Login.

Booking guidance now distinguishes estimates and recommendations from checkout validation and reservations. Payment guidance preserves shop-only Full Payment, Booking/combined Full Payment or 50% choices when shown, trusted PayMongo confirmation, receipt locations, failed/unconfirmed-payment guidance, the 12-hour voluntary cancellation refund-request rule, separate cancellation/refund review, cash identification and acknowledgment, manual online receiving details and transfer verification, and the absence of automatic PayMongo refunds.

Policy questions can reach read-only guidance, while direct commands to cancel, refund, confirm, or modify a record are still stopped before AI planning. Customer identity remains derived from the authenticated server session, and private tools remain limited to that customer.

## Management AI Agent

Modified files:

- `src/services/ai/workspace/workspace-service.js`
- `src/services/ai/workspace/workspace-validation.js`
- `tests/ai-workspace-response-presentation.test.js`

The existing read-only tools were verified to cover Booking details/readiness/preparation, upcoming and attention-needed Bookings, Booking Conflict and Service Team evidence, overdue returns, Rental availability and inventory issues, Sales Orders, transactions, collection and revenue analysis, Package and Service performance, operational summaries/priorities, and saved AI Business Insights.

Two trusted zero-tool policy intents now answer general cancellation/refund policy and approved-refund procedure questions without inventing records or expanding tool access. The guidance distinguishes a recorded manual online transfer (`pending verification`) from a completed refund, explains the in-person cash and manual online procedures, and states that new PayMongo refunds are not automatic.

The Agent remains read-only. Direct write requests are refused before planning. Administrative Account Management and private Activity Log questions are now deterministically rejected before AI planning, and no account-management or activity-log tool was added. Existing Staff, Owner, and Admin access to the AI workspace remains unchanged.

A limitation remains intentional: the Agent can explain the general refund policy, but it has no newly added tool for private refund-request records. Record-specific questions outside the existing authorized tools return a limitation instead of receiving broader access.

## Verification results

JavaScript syntax checks passed for all nine changed runtime JavaScript files checked.

Final focused test run:

- 29 tests
- 29 passed
- 0 failed
- 0 skipped

Full automated suite, run with `DB_HOST=127.0.0.1` and `DB_PORT=1` to prevent live database access:

- 1,951 tests total
- 1,917 passed
- 29 failed
- 5 skipped
- 0 cancelled

All 29 failures are the database-backed tests in `event-date-reservation-lifecycle.integration.test.js` and `event-date-reservations.integration.test.js`. Every failure reported `ECONNREFUSED 127.0.0.1:1`; none reported an assertion regression. These tests require the compatible local MySQL integration database and should be rerun in manual staging.

AI planner/responder coverage used mocked provider responses. No paid or live OpenAI/Gemini call was made, so real-provider availability, response quality, and configured-key behavior remain staging checks.

Manual staging should verify the landing and authentication screens in both themes at desktop/tablet/mobile widths, theme persistence after a real browser restart and real Login/Signup/Logout, tutorial spotlight geometry on actual devices, customer-owned chatbot navigation, a configured AI-provider response for each updated guidance area, authorized management role behavior, and the database-backed reservation tests.

No database schema or production data was changed. No migration was created or run. No deployment was performed. The changes are ready for manual staging subject to the database, real-provider, and browser checks above.
