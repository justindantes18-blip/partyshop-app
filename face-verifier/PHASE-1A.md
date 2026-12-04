# Phase 1A: local signup identity verification

Implemented scope: account information → email OTP → ID image + camera selfie →
server-side face comparison → customer creation → the existing login screen.
There is no OCR, phone OTP, liveness detection, government API integration,
identity search, biometric database, or deployment automation.

## Current architecture and files

The original public `POST /api/signup` in `src/routes/auth/auth-routes.js`
validated name/email/password, checked duplicate email, hashed the password with
bcrypt cost 10, inserted an active customer, and returned the frontend to login.
There was no existing signup email OTP or pending-registration mechanism to reuse.
The public customer INSERT search found this one account-creation path. Passkey
registration attaches credentials to an authenticated existing user.

Inspected: `server.js`, `package.json`, `face-verifier/verify.py`, the auth route
directory (including password reset and passkeys), `src/services/auth/`,
`src/middleware/{session,security,uploads,rate-limit,auth}.js`,
`src/config/{session-store,roles}.js`, `src/database/{query,transaction}.js`,
`src/utils/shared/auth-validation.js`, `src/routes/system/pages.js`, the actual
signup markup in `public/index.html`, customer auth/navigation/action scripts,
and the relevant existing tests. No `.openai/hosting.json` is present.

Existing files modified:

- `face-verifier/verify.py`: add structured codes to existing verification errors;
  retain CLI text, paths, thresholds, alignment, features, comparison and exit codes.
- `src/routes/auth/auth-routes.js`: replace immediate signup INSERT with the
  isolated signup router. Login/logout/current-session/password-change route
  bodies are unchanged.
- `src/routes/auth/password-reset-routes.js`: import the shared email transport.
  All password-reset route logic is unchanged.
- `src/middleware/security.js`: apply existing origin/write and no-cache
  protection to pending signup requests; allow same-origin camera use only on
  `/` and `/index.html`. Microphone access remains blocked everywhere. CSP is unchanged.
- `public/index.html`: extend the existing signup box with email/identity steps
  and load the new CSS/JS.
- `public/js/customer/features/auth.js`: send signup details to start email
  verification, clear password inputs, and clean up when leaving signup.

New files:

- `face-verifier/service.py`
- `face-verifier/test_service.py`
- `face-verifier/PHASE-1A.md` (this report)
- `src/routes/auth/signup-routes.js`
- `src/services/auth/auth-mail-service.js`
- `src/services/auth/face-verification-service.js`
- `public/css/signup-identity.css`
- `public/js/customer/features/signup-identity.js`
- `tests/signup-identity.test.js`
- `tests/signup-identity-frontend.test.js`

No dependencies, npm scripts, model files, production settings, or unrelated
features were changed. Existing workspace changes were preserved.

## Pending signup, email and final account gate

The existing Express session store holds `pendingSignup`: random attempt ID,
normalized full name/email, bcrypt password hash, creation timestamp, trusted
email-verification state, and temporary OTP metadata. It contains no plaintext
password, ID, selfie, landmarks or embeddings. The attempt expires after 30 minutes.

Email OTP uses the same Nodemailer Gmail transport/settings as password reset:
`EMAIL_USER` and `EMAIL_PASS`. The transport was extracted without changing its
configuration. Six-digit codes come from `crypto.randomInt`, expire after 10
minutes, and are stored only as an HMAC using the existing `SESSION_SECRET`.
Comparison uses `timingSafeEqual`. A verified email consumes the OTP metadata.

Routes mounted under the existing `/api` auth mount:

| Route | Effect |
| --- | --- |
| `POST /signup` | Existing validation/hash/duplicate checks; send email code and save pending state only |
| `POST /signup/verify-email` | Validate server-side OTP; unlock identity verification |
| `POST /signup/resend-email` | Send a new code subject to expiry/cooldown/limits |
| `POST /signup/verify-identity` | Require pending state and verified email before parsing uploads; compare; create only on trusted MATCH |
| `POST /signup/cancel` | Clear pending state |

The final transaction rechecks normalized email immediately before the original
active-customer INSERT, using the existing query/transaction helpers. An advisory
lock by hashed email serializes final creation across processes. Signup requests
in the same Node process/session are serialized, and existing pending sessions
are reloaded to prevent stale concurrent submissions. Duplicate requests cannot
create a second customer. `verified=true`, email state or scores from the browser
never authorize creation. Extra multipart fields are rejected.

After success, pending signup and OTP state are cleared. The frontend drops
image references and returns to the existing login screen; signup does not
automatically log the customer in.

## Face service and uploads

Node's isolated face service uses the installed Node runtime's native fetch,
FormData and Blob. It sends `government_id` and `selfie` to the fixed
`http://127.0.0.1:5001/verify`, uses a 20-second timeout, refuses redirects,
bounds response size and validates exact response values. It strips all
unneeded service output. Offline, timeout, invalid response and model errors
fail closed with a safe unavailable message.

Flask loads the existing models once at startup using the Unicode-safe byte
loaders in `verify.py`. It reuses `extract_feature()` for face detection,
`setInputSize((width, height))`, alignment and embeddings. Shared model access
is locked. The latest CLI's exactly-one-face rule is preserved for BOTH images.
An ID containing more than one detectable face is rejected in this version.

Unchanged settings:

```python
COSINE_THRESHOLD = 0.363
YUNET_SCORE_THRESHOLD = 0.60
YUNET_NMS_THRESHOLD = 0.30
YUNET_TOP_K = 5000
```

YuNet remains the detector, SFace remains the verifier, and cosine similarity
greater than or equal to 0.363 is MATCH. The threshold remains an initial reference
requiring calibration on actual ID-versus-camera-selfie cases.

The service binds only to `127.0.0.1:5001`, with debug/reloader disabled. It requires
the Node-only request header `X-PartyShop-Verifier: 1`, rejects browser Origin and
Sec-Fetch-Site headers, and does not enable CORS. The PartyShop CSP also prevents
the frontend connecting to Flask. This is a local internal service, not a public
API; the custom header is not a replacement for network isolation.

Uploads use a separate Multer memory storage instance so existing disk-upload
flows are not changed. Exactly one JPEG/PNG ID and one JPEG/PNG selfie are accepted,
up to 5 MB each. File signatures must match MIME types. Python performs full image
decoding and caps dimensions at 8,000 per side and 16 million pixels. Its request
class uses BytesIO instead of Werkzeug's default disk-spooling file streams.

There are no image writes or cloud/database uploads in this flow. Node drops and
clears its file buffers after handling the request; Python request arrays/features
become eligible for cleanup. Responses contain neither similarity/thresholds nor
embeddings, tensors, paths or traceback details. No permanent verification score
is stored. Logs do not contain image bytes, embeddings, passwords, hashes or OTPs.

## Camera, privacy and retry behavior

The existing signup design is extended with three steps and a concise privacy
notice. The notice describes AI-assisted face matching, explicitly distinguishes
it from official government ID authentication, and does not claim liveness.

ID selection creates a temporary object URL preview with a replace option; it
does not upload immediately. A camera selfie uses `getUserMedia` with front-facing
video and `audio: false`, then video → canvas → JPEG Blob, capped at 1,280 pixels
on its longest side. There is no gallery-selfie upload control. No image is put in
localStorage, sessionStorage or IndexedDB.

Tracks are stopped after capture, leaving the step/view, switching to login,
pagehide, backgrounding, and completion. Late camera permission or capture results
are ignored after leaving; late streams are stopped. Object URLs are revoked when
photos are replaced or signup is cleared.

The Verify button requires successful email verification, an ID and a captured
selfie. Controls are disabled during work. Mismatch, no-face and multiple-face
responses show neutral retry messages; retake and change-ID remain available.
Expired attempts instruct the user to start over. Offline verification never
creates an account or falls back to an unverified signup.

Limits reuse the existing bounded limiter architecture:

- Signup starts: 5 per IP per hour (same limit as the original signup route).
- Code delivery: 5 per normalized-email fingerprint per 30 minutes.
- Resend cooldown: at least 60 seconds; each new code invalidates the old code.
- Incorrect codes: at most 5 guesses per code; OTP endpoints also allow at most
  15 requests per IP in 15 minutes.
- Identity attempts: 5 per session and 15 per IP in 10 minutes. No blacklist.

The existing rate limiter and session request mutex are local to the Node process,
consistent with the current single-process local startup. A future multi-worker
deployment must coordinate OTP/attempt limits and session operations across workers.
The final email creation lock already uses the existing MySQL advisory-lock helper.

## Automated validation and limits of validation

New tests:

- Python: 12 tests covering health/internal access, mocked MATCH/NOT_MATCH and
  threshold boundary, zero/multiple faces, invalid/oversized input, sanitized
  failures, lock contention, model reuse, no upload spooling/writes, and actual
  model loading/no-face inference.
- Backend: 24 tests covering pending/email gates, validation, bcrypt/OTP state,
  expiry/resend/guess limits, file size/type/content/count, mismatch/detection/
  service failures, duplicate recheck, concurrency, temporary retry limits,
  origin/camera headers, existing login/logout, response validation, timeout,
  legacy bypass removal and a live Node-to-Flask blank-image request.
- Frontend: 9 DOM/camera simulation tests covering the existing signup validation,
  email ordering, ID preview, no microphone, permission denial, capture/retake,
  cleanup including late permissions, loading/double submissions, retries,
  success-to-login and absence of permanent browser image storage.

These tests passed. The live Flask service was started locally for the HTTP bridge
test and then stopped; the actual stopped-service connection returned the safe
unavailable result. All test photos were generated blank images or mock boundaries.
No government IDs or facial images were added to automated fixtures.

Existing regression suites passed for admin session expiry, customer identity
security, CSP, password-reset expiry/public URLs, and passkey registration.
The original login/logout/current-session/password-change source and password-reset
route bodies were compared with the pre-edit versions and remained unchanged.
Customer/staff/owner login/logout also passed HTTP tests with a mocked database.

Limitations: no browser was connected, so real camera permissions, real-device
capture and visual/mobile layout could not be observed. No live signup email was
sent and no real customer row was inserted. Match/different-person accuracy uses
mocked test decisions, not a validated real-photo dataset. The manual checks below
remain necessary before declaring real-user local end-to-end validation complete.

The full application was not started by this implementation run: existing startup
code includes schema helpers, which were left untouched rather than executed.
Legacy password-reset tests emitted a database-connection warning against their
default localhost database; their assertions passed. No schema change was needed
for this phase.

## Exact local startup (PowerShell)

Terminal 1:

```powershell
cd "C:\Users\Acer\OneDrive\ドキュメント\PartyShop\partyshop-app\face-verifier"
.\venv\Scripts\Activate.ps1
python -B service.py
```

Expected: internal verifier on `http://127.0.0.1:5001`. If activation is restricted,
the equivalent command is `.\venv\Scripts\python.exe -B service.py`.
No package installation is needed.

Optional health check:

```powershell
Invoke-RestMethod http://127.0.0.1:5001/health -Headers @{ "X-PartyShop-Verifier" = "1" }
```

Terminal 2:

```powershell
cd "C:\Users\Acer\OneDrive\ドキュメント\PartyShop\partyshop-app"
npm start
```

The existing Node startup loads the existing environment and defaults to port 5000
unless `PORT` is already configured. Use the URL printed by npm start. The existing
MySQL/session store and `SESSION_SECRET`, `EMAIL_USER`, `EMAIL_PASS` configuration
must be available. Their configuration was not changed. Use `http://localhost:5000`
for desktop camera testing, or trusted HTTPS for a phone; an ordinary LAN HTTP
address does not provide the camera secure context.

The CLI remains usable from face-verifier with the activated environment:

```powershell
python -B verify.py "path\to\image1.jpg" "path\to\image2.jpg"
```

CLI process codes remain 0 = MATCH, 2 = NOT MATCH, 1 = processing error.

Run focused tests from the PartyShop root:

```powershell
.\face-verifier\venv\Scripts\python.exe -B -m unittest discover -s face-verifier -p test_service.py
node --test tests/signup-identity.test.js tests/signup-identity-frontend.test.js
```

For the optional real HTTP bridge test, keep Terminal 1 running:

```powershell
$env:PARTYSHOP_TEST_REAL_FACE_SERVICE = "1"
node --test tests/signup-identity.test.js
Remove-Item Env:PARTYSHOP_TEST_REAL_FACE_SERVICE
```

## Manual success and failure checks

Use consenting test participants and test data. Do not commit their photos.

1. Start both services, open PartyShop, and open Sign Up.
2. Enter a new valid name/email/password and matching confirmation.
3. Continue to Email Verification; verify no customer exists for that email yet.
4. Read the email code and verify it. The identity step must now appear.
5. Verify again that no customer row exists at this stage.
6. Read the notice and choose a clear government ID JPEG/PNG with one face.
   Confirm its preview appears and no upload occurs on selection.
7. Click Open Camera and allow camera permission. No microphone permission
   should be requested. Capture a selfie; confirm the webcam indicator turns off.
8. Review the images. Retake/change ID if needed, then click Verify Identity &
   Create Account once.
9. On MATCH, expect “Identity verified successfully”, signup success, and the
   existing login screen. Confirm exactly one active customer row exists.
10. Log in using the new password. Confirm the existing customer portal loads.
11. Check existing public/uploads and staging directories: no new ID/selfie file
    should exist. This flow never calls existing disk/cloud upload utilities.

Read-only database check, substituting your test email in your MySQL client:

```sql
SELECT id, full_name, email, role, status
FROM users
WHERE LOWER(email) = LOWER('your-test-email@example.com');
```

Wrong person: start another pending signup with a new test email and verify its
OTP. Upload person A's ID test image, then have consenting person B capture the
selfie through the live camera. Submit. Expected: neutral NOT MATCH retry message,
no customer row, and available Retake Selfie/Change ID controls. This intentionally
uses live capture; no gallery-selfie option is added for testing.

No face: upload a JPEG/PNG containing no face as the ID, capture a selfie and
submit. Expected: the clear-face retry message and no customer row.

Multiple people: capture two people visibly in the selfie and submit with a valid
single-face ID. Expected: “Only one person should appear in the selfie” and no
customer row. Retake with one person.

Service offline: complete email verification, select an ID and capture a selfie.
Stop Terminal 1 with Ctrl+C, then submit identity verification. Expected:
“Identity verification is temporarily unavailable. Please try again.” Confirm no
customer row and no raw connection/model error. Restart the verifier and retry
within the pending-signup expiry. Never bypass the gate to compensate for downtime.

Also check invalid/wrong/expired OTP, resend cooldown, invalid/oversized images,
camera denial, close/navigation cleanup, temporary attempt limiting and narrow
mobile screens. Check existing customer/staff/owner login, logout, password reset,
passkeys, session behavior, public pages and the customer portal. No unrelated
booking/payment/AI regression expansion is required by these changes.

## Database and production status

Database schema changed: **NO**. No migration, schema/setup SQL or application
DDL was added or executed. Existing users and unrelated features were not
overridden. No permanent identity_verified column is required for this gate.

The Flask development server is for local validation. Production requires a
server environment that can run the persistent Python/OpenCV verifier, such as
the planned VPS, with an appropriate production process/WSGI setup and loopback
isolation. No hosting migration or production deployment was performed. Missing
verification service always fails closed in production as well as locally.

Stop here: Phase 1A only.
