# Video Studio UI cleanup and Gemini preparation

This records the earlier preparation phase. The current explicit durable
continuation is documented in [Phase 5A](video-studio-phase5a.md).

## Current behavior

The Original Footage card now uses two columns on desktop: a compact preview
(320–420 px) and technical information with Start Auto Edit and job status.
The footage container has a 1200 px maximum width. At viewport widths of 1000 px
or less it stacks; metadata becomes one column at 600 px. Directory cards keep
their existing sizing. The ready title appears once. Private original previews,
View, metadata preload, Range streaming and automatic refresh remain in place.

Gemini support is backend preparation only. No route, Phase 4 worker, page load,
poll or automatic refresh invokes it. Phase 4 still stops at proxy_ready / 75%,
even if a key is configured. This change adds no continuation button or paid
action to the existing workflow, and makes no real Gemini API calls during tests.

## Environment configuration

The only additional secret to supply later is:

```text
GEMINI_API_KEY=<my current Google AI Studio Gemini API/Auth key>
```

The optional model override is:

```text
VIDEO_AI_MODEL=gemini-3.8-flash
```

The model defaults to `gemini-3.8-flash`, which Google's current
[model documentation](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash)
lists as supporting video and structured output. Reuse the already-installed
`@google/genai`; no additional SDK or package change is needed. No `.env` file was
modified. Do not place any API key in browser code, public configuration, logs or
API responses. A separate GOOGLE_API_KEY is not required or used by this service.

## Prepared backend boundary

`src/services/video-studio/video-gemini.js` exports `isGeminiConfigured()` and
`createVideoGeminiService()`. The service exposes:

- `configurationStatus()`: only `{ gemini_configured: true/false }`.
- `analyzeVideoProxy({ projectId, originalAssetId }, { explicitAction, signal })`:
  the future server/worker continuation boundary.

No key returns `{ gemini_configured: false, skipped: true }` without creating a
client, querying the database, downloading files, retrying, or logging. A configured
call requires `explicitAction: true`. This flag is an internal call-site guard,
not authentication: a future route must preserve requireBackOffice, validate the
project and original, and enqueue/claim AI work through the durable job workflow.
Do not forward a browser-provided explicitAction flag into this helper.

The service reuses the latest valid existing proxy through the existing database
and B2 validation service. It never uploads the original, accepts browser storage
keys, regenerates a proxy, or changes Phase 4 assets/jobs. Existing proxy_ready
projects therefore need neither a fresh original upload nor a fresh proxy when
the future continuation action is connected.

The proxy is streamed from private B2 into a random OS temporary directory with
exact byte-count/MIME checks. The installed SDK uploads the local path in bounded
chunks using `files.upload` with `mimeType: video/mp4`. It polls `files.get` for
PROCESSING → ACTIVE, rejects FAILED/unexpected states, and permits at most 30 polls
within a five-minute readiness window, with 2–10 second backoff. Individual HTTP
requests have time limits; a combined operation signal bounds the overall attempt.
Proxies exceeding 2 GB are rejected before transfer, matching the documented
[Gemini Files API per-file limit](https://ai.google.dev/gemini-api/docs/files).

The prepared `models.generateContent` request uses the uploaded file reference,
the selected model, JSON response MIME and a structured response schema. The
separate `video-gemini-validation.js` layer rejects malformed JSON, unknown fields,
non-finite numbers, invalid scores, timestamps beyond either trusted duration,
overlapping moments, excessive strings and more than 30 moments. No raw provider
response is returned. Summary/reason strings remain untrusted content and must
be escaped if a future UI displays them.

The helper returns validated analysis data only; it does not persist highlights,
alter job status or perform any FFmpeg cutting/rendering. A later phase must wire
the explicit continuation action, durable AI-stage success/failure/retry state and
result persistence before users can run it from the console. Adding the key alone
does not enable a paid action in this preparation task.

Errors are normalized to fixed safe AI-stage categories without provider details,
headers, credentials, storage keys or local paths. Local proxy copies are removed
in finally. The service also attempts removal of its own temporary Gemini upload;
cleanup failures receive a sanitized log. B2 originals/proxies, projects and
technical metadata are never deleted or updated by this service. If an upload
fails before returning a Gemini file name, the SDK/API may leave a remote file;
Google documents automatic Files API expiry after 48 hours.

## Later setup and verification

1. Add GEMINI_API_KEY to the private server `.env` using your current Google AI
   Studio Gemini API/Auth key. Do not send the key in chat or put it in frontend
   code. Optionally add VIDEO_AI_MODEL as shown above.
2. Restart the web server and video worker to load the environment.
3. Confirm Phase 4 still works without AI calls: upload/probe/proxy preparation,
   preview, seeking, View, deletion and refresh must remain available.
4. When implementing the explicit AI continuation action in the next phase, call
   the prepared helper from the authorized durable worker, passing only trusted
   project/original IDs and its shutdown signal. Reuse an existing proxy_ready
   project for the first controlled API check.
5. A successful call returns a validated summary and moments. An API failure must
   be recorded as a retryable AI-stage failure while preserving the ready proxy.
6. Final cutting, concatenation, captions, music, edited upload and publishing
   remain outside this task.

For UI verification, open an existing ready project on desktop and check the
preview-left/details-right layout and single Analysis Proxy Ready title. At tablet
and mobile widths, check stacking, visible metadata, the 75% status and no
horizontal scroll. Play/seek the original, close/reopen View and let auto-refresh
run. No browser connection was available during implementation, so visual browser
verification remains manual; rendering behavior and responsive CSS are covered
by automated tests.

Changed existing files: `public/css/video-studio.css`,
`public/js/admin/features/ops-video-studio.js`, and
`tests/video-studio-frontend.test.js`.
Created: the two backend modules, `tests/video-gemini.test.js`, and this document.
No schema/migration, package, Customer Media, Phase 4 worker, or private stream route
changes were made for this task.
