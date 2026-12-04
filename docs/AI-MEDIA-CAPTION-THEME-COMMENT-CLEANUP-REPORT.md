# PartyShop AI Media Caption, Customer Theme, and Frontend Cleanup Report

Date: November 15, 2026

## Outcome

The Management Console now includes a back-office-only AI Caption Generator for a single JPEG, PNG, WebP, or MP4 upload. The caption is returned to a normal editable textarea for manual selection and copying. The feature has no Save, History, publishing, or social-account integration and does not persist captions or uploaded media in MySQL.

The Customer Details drawer now uses the Management Console's existing theme tokens instead of fixed dark colors, so it follows light/dark changes while open and after reopening.

Unnecessary development comments were removed from browser-delivered application HTML, CSS, and JavaScript. The third-party SimpleWebAuthn attribution was preserved, and public assets were scanned for common credential patterns.

No SQL was executed, no schema or migration was created, no production environment variable was changed, and no deployment was performed.

## AI Caption Generator

### Integration and access

The UI is under Management Console > AI Tools > AI Caption Generator. The API endpoints are:

- `GET /api/admin/ai-media-caption/status`
- `POST /api/admin/ai-media-caption`

Both endpoints use the existing `requireBackOffice` middleware. The existing back-office role set is `owner`, `staff`, and `admin`; unauthenticated and customer requests are rejected before upload processing. Generation is limited to eight authenticated-actor requests per 15 minutes.

### Providers and models

- Photos: the existing OpenAI Responses integration, using `MEDIA_CAPTION_IMAGE_MODEL` when configured, otherwise the existing `OPENAI_MODEL`, whose application default is `gpt-4.1-mini`.
- Videos: the existing Google Gemini integration, using `MEDIA_CAPTION_VIDEO_MODEL`, then `VIDEO_AI_MODEL`, then the existing application default `gemini-3.8-flash`.

The feature requires `AI_ENABLED=true` and the relevant existing provider key. Provider secrets remain server-side.

### Photo analysis

After signature validation, the server reads the single temporary image and submits it as a multimodal OpenAI input with the selected style and optional staff-supplied details. The prompt requires visible-media grounding, treats text and instructions found inside media as untrusted, prohibits unsupported names, dates, locations, prices, services, or sensitive-trait inferences, and asks for caption-only output.

### Video analysis and limitations

An MP4 is signature-checked and validated with the existing `ffprobe` integration. The complete temporary MP4 is uploaded to Gemini and referenced in a direct video-generation request; the implementation does not claim frame-only analysis. The Gemini file is deleted in `finally` after either success or failure.

Limits are one file per request, 10 MB for a photo, 50 MB for a video, and three minutes for a video. Supported video input is MP4 only. Provider interpretation can still miss or misinterpret visual/audio details, so staff should review every generated caption. Real provider behavior, including audio understanding and account-specific model availability, still requires controlled testing with the configured accounts.

### Temporary files and privacy

Uploads are written under a randomly named request directory in the operating system's temporary directory, with a random server filename. Claimed MIME type must match a recognized file signature. Local request directories are removed before the response is sent on success, validation failure, provider failure, or upload failure. Uploads are never placed in a public directory and existing customer media is not changed.

No generated caption, upload, or event-detail text is saved to a caption table or customer media record. The OpenAI photo path retains the application's existing AI usage audit behavior, which records attribution/model/token metadata but not the caption or uploaded media.

### Editing and copying behavior

The result is an ordinary editable `textarea`, so mouse selection, Ctrl+A, Ctrl+C, context-menu Copy, and manual edits work normally. Failed requests or setting changes do not erase the current text. Text changes only after a successful Generate/Regenerate action or an explicit Clear. There is no Copy button, Save action, history, or automatic posting.

## Customer Details Theme Fix

The root cause was fixed dark RGBA backgrounds and related dark-oriented values on the customer drawer panel, history rows, summary sections, and footer. These declarations overrode the active light theme even though the global theme state was correct.

Those surfaces now use existing tokens including `--card-bg-strong`, `--text`, `--button-ghost-bg`, `--table-row-bg`, `--surface-2`, `--line`, and existing shadow tokens. The established theme mechanism already updates `data-theme` on both `html` and `body`; because the drawer now consumes those tokens, an open drawer responds immediately to theme changes without a second theme system or a page reload. Existing drawer actions, scrolling, keyboard behavior, and responsive rules were left intact.

## Frontend Comment and Security Cleanup

The cleanup removed 17 unnecessary HTML comment occurrences, 106 CSS comment occurrences, and 164 JavaScript comment occurrences (157 standalone and 7 inline) across 54 browser-delivered application files. Removed material consisted of development section labels, implementation explanations, obsolete notes, and nonessential inline developer annotations. No executable code, elements, styles, or build system was removed or added for this cleanup.

The bundled SimpleWebAuthn attribution comment in `public/vendor/simplewebauthn/index.umd.min.js` remains intact. No other application license, copyright, attribution, or build-directive comments were found among the removed comments.

The public source scan found no OpenAI-style secret keys, Google API keys, AWS access-key identifiers, database/session-secret assignments, or hard-coded bearer-token patterns. This is a targeted static scan, not a claim that browser assets are secret or uninspectable; authentication, authorization, and credentials continue to be enforced server-side.

## Automated Verification

### Focused and regression results

- Caption generator and theme-focused tests: 11/11 passed.
- Frontend comment/security cleanup tests: 2/2 passed.
- Targeted existing feature suites: 101/101 passed.
- Targeted regression and refund suites: 114/114 passed.
- JavaScript syntax checks passed for the new backend/frontend modules and all browser-delivered non-minified JavaScript.
- Final full test command: 1,921 tests; 1,887 passed; 29 failed; 5 skipped; duration 38.7 seconds.

The full suite was run with `DB_HOST=127.0.0.1` and `DB_PORT=1` so automated tests could not execute SQL against the user's local database. All 29 failures were expected connection failures in only these existing database integration suites:

- `tests/event-date-reservation-lifecycle.integration.test.js`: 22 failures
- `tests/event-date-reservations.integration.test.js`: 7 failures

Each failed with `ECONNREFUSED 127.0.0.1:1`. No new caption/theme/comment test failed, and this run does not validate the two database integration suites against MySQL.

Tests use mocked OpenAI/Gemini services; no real provider request was made. Live visual browser testing was unavailable in the current environment.

## Remaining Controlled Testing

Before redeployment, perform these checks in an isolated local or staging environment:

1. Configure `AI_ENABLED`, the relevant provider keys, and `ffprobe`; verify the resolved provider models are available to the configured accounts.
2. Sign in separately as owner and staff, then confirm customer and signed-out access is denied.
3. Exercise real JPEG, PNG, WebP, and MP4 samples, including invalid signatures, over-limit files, a video near three minutes, provider timeout/rate-limit behavior, and local/provider cleanup.
4. Review captions for grounding, style selection, emojis/hashtags, manual editing/copying, regeneration, and preservation of edits after a failed request.
5. Open Customer Details in light and dark modes on desktop and mobile; switch themes while it is open and verify actions, tables, badges, focus states, and scrolling.
6. Run the two event-date integration suites against an isolated compatible test database if database integration coverage is required.
7. Inspect served production assets after the normal hosting pipeline to confirm it does not reintroduce comments or secrets.

The code is ready for local and controlled staging testing. It should not be described as ready for controlled Hostinger redeployment until real provider, visual/responsive, and isolated database-integration checks are complete.

## Exact Files Created

- `src/services/ai/media-caption/media-caption-generator.js`
- `src/routes/ai/media-caption/admin-media-caption-routes.js`
- `public/css/media-caption.css`
- `public/js/admin/features/ops-media-caption.js`
- `tests/media-caption-generator.test.js`
- `tests/media-caption-routes.test.js`
- `tests/media-caption-admin-ui.test.js`
- `tests/frontend-comment-cleanup.test.js`
- `docs/AI-MEDIA-CAPTION-THEME-COMMENT-CLEANUP-REPORT.md`

## Exact Feature/Test Files Modified

- `server.js`
- `src/middleware/rate-limit.js`
- `src/middleware/errors.js`
- `src/services/ai/runtime/openai-runtime.js`
- `src/services/ai/runtime/ai-request-attribution.js`
- `public/admin.html`
- `public/css/admin.css`
- `public/js/admin/core/ops-client.js`
- `public/js/admin/features/ops-routing.js`
- `public/js/admin/features/ops-session.js`
- `public/js/admin/ops-app.js`
- `tests/admin-sidebar-groups.test.js`
- `tests/video-studio-frontend.test.js`
- `tests/admin-business-insight-presentation.test.js`
- `tests/ai-usage-attribution.test.js`

The `src/middleware/errors.js` adjustment scopes the previously added refund-specific error envelope to refund routes/codes so unrelated Video Studio and other expected 4xx responses retain their established contracts.

## Exact Files Modified by Browser Comment Cleanup

Some files in this list also appear in the feature/theme list above.

- `public/index.html`
- `public/css/admin.css`
- `public/css/admin-print.css`
- `public/css/refund-chat.css`
- `public/css/style.css`
- `public/js/admin/ops-app.js`
- `public/js/admin/core/ops-client.js`
- `public/js/admin/core/ops-formatters.js`
- `public/js/admin/core/ops-interface.js`
- `public/js/admin/features/closure-calendar.js`
- `public/js/admin/features/ops-account.js`
- `public/js/admin/features/ops-ai-workspace.js`
- `public/js/admin/features/ops-audit-trail.js`
- `public/js/admin/features/ops-booking-conflicts.js`
- `public/js/admin/features/ops-booking-desk.js`
- `public/js/admin/features/ops-client-records.js`
- `public/js/admin/features/ops-config.js`
- `public/js/admin/features/ops-customer-media.js`
- `public/js/admin/features/ops-intelligence.js`
- `public/js/admin/features/ops-ledger.js`
- `public/js/admin/features/ops-notices.js`
- `public/js/admin/features/ops-overview.js`
- `public/js/admin/features/ops-package-manager.js`
- `public/js/admin/features/ops-refunds.js`
- `public/js/admin/features/ops-request-desk.js`
- `public/js/admin/features/ops-routing.js`
- `public/js/admin/features/ops-service-manager.js`
- `public/js/admin/features/ops-session.js`
- `public/js/admin/features/ops-stock-control.js`
- `public/js/admin/features/ops-video-studio.js`
- `public/js/customer/app.js`
- `public/js/customer/core/storage.js`
- `public/js/customer/core/ui.js`
- `public/js/customer/features/auth.js`
- `public/js/customer/features/bookings.js`
- `public/js/customer/features/budget-estimator.js`
- `public/js/customer/features/catalog.js`
- `public/js/customer/features/chatbot.js`
- `public/js/customer/features/checkout-recovery.js`
- `public/js/customer/features/checkout.js`
- `public/js/customer/features/dashboard-tour.js`
- `public/js/customer/features/login-promotion.js`
- `public/js/customer/features/navigation.js`
- `public/js/customer/features/package-builder.js`
- `public/js/customer/features/passkeys.js`
- `public/js/customer/features/payment-consent.js`
- `public/js/customer/features/payments.js`
- `public/js/customer/features/profile.js`
- `public/js/customer/features/signup-identity.js`
- `public/js/shared/business-availability.js`
- `public/js/shared/custom-request-helpers.js`
- `public/js/shared/payment-policy.js`
- `public/js/shared/refund-chat.js`
- `public/js/shared/voice-transcription.js`

