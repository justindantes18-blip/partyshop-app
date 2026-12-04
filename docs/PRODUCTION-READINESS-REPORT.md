# PartyShop readiness review — 2026-11-08

Implemented the requested targeted changes. **Not yet certified production-ready:**
29 database integration tests could not run successfully without an isolated MySQL
test schema. Remote hosting, SMTP delivery, actual Gmail rendering and production
WebAuthn still need staging verification. Nothing was deployed and no production
data was changed. The pre-existing working-tree changes were retained.

## Verified findings and changes

| Finding | Change and practical effect |
| --- | --- |
| Node called a fixed localhost verifier with a public `X-PartyShop-Verifier: 1` header. | `FACE_VERIFIER_URL` configures the endpoint. Remote requests require HTTPS; loopback HTTP remains available outside production. A separate 32-byte random secret, represented as 64 hex characters, is sent only in Authorization and compared with `hmac.compare_digest` in Python before upload parsing. Missing/incorrect auth cannot produce a match. |
| A VPS reverse proxy changes the apparent source IP to loopback. | Secret authentication is mandatory even on loopback. Gunicorn is bound to loopback, Nginx terminates TLS, browser-origin requests are rejected, no CORS is enabled, and public health access is blocked. The URL alone or a public IP is not authentication. |
| Python had no portable production dependency/service configuration. | Added pinned Flask, Werkzeug, NumPy, headless OpenCV and Linux Gunicorn requirements; a restricted systemd unit; an HTTPS Nginx example with limits, no request disk buffering, no access logs and a RAM fallback directory; and explicit VPS setup instructions. Linux deployment remains unverified locally. |
| Production reset links could fall back to localhost or use unchecked URLs. | A shared URL helper requires a configured HTTPS origin in production; rejects credentials, paths, query strings, fragments and wildcard hosts. Legacy `BASE_URL` and local development defaults remain supported. Reset token generation/hashing, 15-minute expiry, transaction, one-time consumption, session revocation, public responses and rate limits are retained. |
| Passkey configuration only described local/ngrok origins. | Added explicit `PASSKEY_ORIGIN` / `PASSKEY_RP_ID`, HTTPS and RP-host validation, and exact request-Origin lookup. Production excludes local/ngrok origins. Tests reject wildcard, missing, foreign and deceptive origins. Existing credentials stay scoped to their original RP. |
| DB/session initialization failure only logged while the HTTP server could start. | Exposed readiness promises and wait for both before listening. Fatal startup errors are visible with safe codes and exit status 1. DB host/user/message details are not logged by the startup probe. The startup timezone check rejects unexpected values and discards that connection. Pool settings, timezone convention, session table and cookie configuration are retained. |
| Signup was plain text; reset email had minimal HTML and no text alternative. | Added a shared email layout using the existing pink palette, white card, system typography, inline styles and presentation tables. Signup has a selectable contiguous six-digit code and 10-minute expiry; reset has a pink button, fallback URL and 15-minute expiry. Both formats include security notices, branding and escaped dynamic HTML. No external assets, JavaScript or tracking. |
| Auth mail uses supported Nodemailer APIs. | Retained the Gmail `createTransport` / awaited `sendMail` integration; disabled file and URL content access for this auth-only transport. Real Nodemailer 10.3.1 MIME compilation tests confirm multipart text/html alternatives without sending email. SMTP credentials/delivery remain unverified. |
| Updated MySQL2 compatibility needed review. | Installed and locked MySQL2 is 3.24.6, deduplicated through express-mysql-session 3.0.3. The app uses its supported callback pool API; the session package uses `mysql2/promise`. Kept versions and override intact; `npm ls` and package/lock metadata checks passed. Actual database I/O still needs isolated MySQL verification. |
| Runtime version was unspecified. | Added engines `>=24.22.1 <25` in package and lock metadata after checking Hostinger Node 24 support and its security patch guidance. No dependency upgrades or forced audit fixes. See source links in the setup guide. |
| The initial test run had stale refactor assumptions and incomplete browser mocks. | Fixed all 12 non-DB failures in tests, without changing application business behavior. Phase 8 now exercises final manifest verification for changed event types and catering prices. Rental availability inspects executed query behavior and all capacity-protecting states. UI tests follow current accessible switches, privacy-preserving calendar cards, AI-draft scheduling and shared formatters. |
| Existing face-verifier archive was unsafe to deploy. | Read-only ZIP membership check found 3,739 entries, including 3,725 Windows venv entries and 3 private test-image entries. Left that archive unchanged. Added ignore rules and an allowlist packager; generated and CRC-verified a new 11-file VPS bundle with no photos, venv, `.env`, uploads or database contents. Ignore rules do not sanitize old archives. |

Face thresholds remain cosine **0.363** and YuNet score **0.60**. The 20-second
Node timeout, image MIME checks, 5 MB per-image limit, 16-megapixel decode limit,
redirect refusal and safe responses remain. Response size is now bounded in
bytes. Python library diagnostic output is suppressed. Images remain in memory;
the setup guide explicitly calls out swap, crash dumps, WAF/APM capture and
Hostinger upstream buffering, which application code cannot control.

Face matching compares the two photos. It does **not** establish government-ID
authenticity or liveness. No changes were made to `face-verifier/verify.py`, model
binaries or inference thresholds.

## Actual validation results

| Check | Result |
| --- | --- |
| Baseline `npm test` | 1,611 tests: 1,566 pass, 41 fail, 4 skip. |
| Final `npm.cmd test` (same npm script) | **1,627 tests: 1,594 pass, 29 fail, 4 skip**; exit 1. All failures are `ECONNREFUSED` for the explicitly isolated, unavailable test endpoint. |
| Focused auth/startup/reset/passkey/signup and affected UI checks | 93 tests: 92 pass, one optional live-verifier test skipped in this run. |
| Separate local live Node -> Flask signup suite | **47 pass, zero failures/skips**, with a temporary local Flask process, actual ONNX models and a generated blank PNG. No real ID/selfie fixtures were used. Temporary process stopped afterward. This does not validate remote HTTPS/Nginx/Gunicorn. |
| Python unittest discovery | **32 pass**, including real model loading, boundary thresholds, authentication failures, multipart limits and memory-only upload checks. |
| JavaScript syntax | **483 files pass** using `node --check`; final touched helpers rechecked. |
| Python syntax | **5 files pass** using `ast.parse`, without creating bytecode. |
| `npm audit --json` | **0 vulnerabilities** across all severities; exit 0 after a permitted registry network retry. No package changes. |
| Dependency/module checks | `npm ls --depth=0`, MySQL2 deduplication, package/lock dependencies and engines, preserved override and Nodemailer MIME API checks pass. |
| Whitespace | Targeted `git diff --check` passed; Git reports normal LF/CRLF conversion notices. |
| New verifier archive | Exact 11-file allowlist and ZIP CRC verification passed. |
| Browser/Gmail visual verification | **Unverified.** Browser host was unavailable; Computer Use then stopped because it could not determine Chrome's URL confidently enough to enforce policy. Static preview files are provided for manual inspection. |

For test safety, shell-only overrides set `DB_HOST=127.0.0.1`, `DB_PORT=1` and a
synthetic test DB/user. These did not modify `.env`. The remaining 29 failures are:

- `tests/event-date-reservation-lifecycle.integration.test.js`: 22 tests need the real isolated MySQL schema (including mocked-provider payment and lifecycle cases).
- `tests/event-date-reservations.integration.test.js`: 7 reservation concurrency/lifecycle tests need that schema.

The four full-suite skips were the optional live face-service check (subsequently
passed separately), two FFmpeg/ffprobe highlight/worker checks whose binaries were
unavailable, and one optional FFmpeg proxy integration check. No failing test was
removed or newly skipped to improve the totals. The full suite remains red until
the database checks can be run against an appropriate disposable schema.

No booking, rental, payment, inventory, PayMongo or AI implementation files were
edited for this work. The only `server.js` edits are authentication config
validation and the readiness gate around the existing listener/startup jobs.

## Exact files edited in this task

These lists describe this task's edits, not all pre-existing `git status` changes.

Modified existing files (23):

```text
.gitignore
db.js
package.json
package-lock.json
server.js
src/config/session-store.js
src/routes/auth/signup-routes.js
src/routes/auth/password-reset-routes.js
src/services/auth/auth-mail-service.js
src/services/auth/face-verification-service.js
src/utils/auth/passkey-config.js
face-verifier/service.py
face-verifier/test_service.py
tests/account-ui-organization.test.js
tests/admin-receipt-modal.test.js
tests/customer-administrative-venue-preview.test.js
tests/customer-ai-presentation-handoff.test.js
tests/customer-dashboard-settings-layout.test.js
tests/customer-shared-availability-flow.test.js
tests/manual-visual-polish.test.js
tests/phase8-consistency-concurrency-hardening.test.js
tests/rental-checkout-hold-race.test.js
tests/signup-identity.test.js
```

Created files (18):

```text
src/config/auth-production.js
src/services/auth/auth-email-templates.js
src/utils/auth/public-url.js
face-verifier/requirements.txt
face-verifier/deploy/nginx.conf
face-verifier/deploy/partyshop-face-verifier.service
face-verifier/deploy/partyshop-face-verifier.tmpfiles.conf
face-verifier/deploy/verifier.env.example
scripts/package-face-verifier.py
tests/auth-email-templates.test.js
tests/auth-production-config.test.js
tests/auth-startup.test.js
tests/password-reset-flow.test.js
docs/production.env.example
docs/PRODUCTION-SETUP.md
docs/PRODUCTION-READINESS-REPORT.md
docs/email-previews/signup.html
docs/email-previews/password-reset.html
```

Also generated `%TEMP%\partyshop-face-verifier-vps.zip` and validation logs in
`%TEMP%` (not deployment inputs). Reviewed `src/middleware/session.js` without
changing its existing session/cookie behavior. `.env` and the live VPS were not
read or modified.

## Operator handoff

Use [PRODUCTION-SETUP.md](PRODUCTION-SETUP.md) for the environment-variable table,
copy-paste Ubuntu commands, HTTPS/certificate setup, secret generation/rotation,
firewall expectations and the complete staging checklist. Environment placeholders
are in [production.env.example](production.env.example) and
[verifier.env.example](../face-verifier/deploy/verifier.env.example).

Preview the [signup email](email-previews/signup.html) and
[password reset email](email-previews/password-reset.html). Set the matching
verifier secret in **both** environments before testing signup; missing secrets
intentionally fail closed, including in local development. SMTP delivery, Gmail
mobile/desktop rendering, real production-domain passkeys, disposable-MySQL tests,
remote VPS TLS, resource limits and infrastructure non-retention remain release
gates. No automated deployment is included.
