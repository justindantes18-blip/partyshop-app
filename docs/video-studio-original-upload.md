# Private Video Studio originals

This phase adds original upload and registration only. It reuses the existing
back-office authentication, B2 client/configuration, filename sanitizer, 5 GiB
(`VIDEO_MAX_BYTES = 5368709120`) limit, 15-minute upload URL expiry, database query
and transaction helpers, central error handler, activity logging and API security.
No tables, columns, bucket permissions, Customer Media behavior or realtime
behavior are changed. Upload does not create processing jobs, previews, downloads
or UI. The separate [Phase 3 worker](video-studio-probe-worker.md) can now probe a
confirmed original when a back-office user explicitly starts a job.

## API flow

1. POST `/api/video-studio/projects/:id/originals/upload-url` with:

   ```json
   { "fileName": "Birthday.mp4", "contentType": "video/mp4", "fileSize": 1048576 }
   ```

   MP4 requires `video/mp4`; MOV requires `video/quicktime`. Filenames are validated
   and sanitized with the existing media helper. Size must be a positive safe
   integer within the existing video limit. A project need not have a booking.

   The response is `{ success, uploadUrl, method: "PUT", headers,
   confirmationToken, expiresIn: 900, confirmationExpiresIn: 86400 }`.

2. PUT the file's raw bytes directly to `uploadUrl`, using the returned headers.
   Do not use form-data or the application's API credentials on the B2 request.
   The browser supplies Content-Length from the file body; it is signed into the
   URL and must match the requested size. Keep `confirmationToken` for retries.
   No B2 response ETag needs to be read by the browser.

3. POST `/api/video-studio/projects/:id/originals/confirm-upload` with:

   ```json
   { "confirmationToken": "the-server-issued-token" }
   ```

   The server verifies uploaded part metadata using B2, completes the upload, then
   independently performs HeadObject verification. Browser success flags, ETags,
   bucket names, paths and asset metadata are not trusted. The response is
   `{ success: true, asset, alreadyConfirmed }`: 201 for a new registration and
   200 when already registered. Asset metadata contains no storage key or URL.

4. GET `/api/video-studio/projects/:id` returns `{ project, original_assets }`.
   Only confirmed original records for that project are listed. Each original
   starts at version 1 with `source_asset_id = null`; separate clips are separate
   root assets, not new versions of one another. Multiple originals are supported.

All these endpoints use current `requireBackOffice` authorization; they cannot
be accessed by customers. The authenticated actor is used for both the signed
intent and `created_by`. Project metadata/status is unchanged by upload.

## Original immutability

Each destination is server-generated using `crypto.randomUUID()`:
`ai-video-studio/projects/{projectId}/originals/{uuid}.mp4` (or `.mov`).

A normal presigned PutObject URL remains reusable until expiry, which would let
a client replace a registered original. This implementation instead uses one
part of a server-initiated multipart upload. It is still one direct browser PUT.
Only the server can complete it. The signed URL authorizes part 1 of one upload
ID, and cannot initiate a new upload or write the completed object. Once B2
completes that upload, the part URL no longer permits changes to the original.
See Backblaze's [Upload Part](https://www.backblaze.com/apidocs/s3-upload-part)
and [Complete Multipart Upload](https://www.backblaze.com/apidocs/s3-complete-multipart-upload)
API contracts.

The server reads the part ETag and size using ListParts and selects that exact
ETag during completion. It then verifies the final MIME type, integer-safe length
and server-assigned intent metadata with [HeadObject](https://www.backblaze.com/apidocs/s3-head-object).
This is metadata verification, not video decoding or content analysis.

The installed SDK automatically generates checksums for its empty presigning
body. A command-local middleware removes those automatic checksum headers before
signing the browser upload, while preserving signed Content-Length. Shared B2
configuration and existing media commands are unchanged.

## Confirmation and failure recovery

The confirmation intent is HMAC-signed with the existing `SESSION_SECRET`, scoped
to Video Studio and the configured bucket, and bound to the actor, project,
random identity, B2 upload ID, sanitized name, MIME, size and expiry. It contains
no secret. It requires authenticated back-office access in addition to its MAC.
It survives server restarts and can be confirmed on another process with the
same configuration. Rotating SESSION_SECRET invalidates outstanding tickets.

Confirmation locks the existing project row in the shared transaction helper.
Concurrent retries serialize before B2 completion and registration. The existing
unique `video_assets.storage_key` constraint also protects against duplicate rows.
No retry updates an existing asset or starts another upload at its key.

If B2 completion succeeded but its response or the database operation failed,
retry the same confirmation token within 24 hours. The server verifies the
completed object and registers it without uploading or overwriting it again.
If a database commit succeeded but its response was lost, retry returns the
existing asset. Unexpected errors use the centralized generic 500 response and
safe server logging; failed verification creates no asset record.

Invalid metadata/IDs or tickets return 400, unsupported types 415, oversize 413,
wrong actor/project 403, missing projects/uploads/objects 404, verification or
unfinished-upload conflicts 409, and expired tickets 410. Session failures retain
the existing middleware's 401/403 behavior.

A presigning failure attempts to abort its unissued multipart upload. Abandoned
uploads and objects left after an expired confirmation window are retained for
operator reconciliation; no automatic deletion or bucket lifecycle policy is
introduced. Existing private-bucket access and CORS must permit direct PUT; this
feature does not change bucket policy or expose public object access.

## Verification

```text
node --test tests/video-studio-original-upload.test.js tests/video-studio-projects.test.js tests/media-direct-upload.test.js tests/customer-media-gallery.test.js
```

Tests cover real HTTP routes/auth/security, forged metadata/tickets, B2 verification,
concurrent confirmation, recovery, multiple originals, safe responses, and the
actual SDK presigner. Database and B2 operations are stubbed; no live files or
database records are created by these tests.
