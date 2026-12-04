# Phase 3: processing worker and technical probing

The HTTP server queues durable jobs; the separate worker downloads and probes one
original at a time. Phase 1 project management and Phase 2 upload/confirmation
remain in place. No schema setup, AI, proxies, edited assets, rendering, customer
publishing or frontend changes are part of this phase.

## Endpoints

| Method | Path | Request/result |
| --- | --- | --- |
| POST | `/api/video-studio/projects/:id/start-auto-edit` | Body: `{ "original_asset_id": 21 }`. Returns 202 `{ success, job, reused: false }`, or 200 with `reused: true`. |
| GET | `/api/video-studio/projects/:id/processing-jobs/:jobId` | Returns `{ job }` for a job belonging to that project. |
| GET | `/api/video-studio/projects/:id` | Existing detail now includes the six probe metadata fields in each `original_assets` entry. |

Both new endpoints reuse `requireBackOffice`, current authenticated account
identity, API origin protection and centralized errors. A customer's role cannot
be overridden with session/body values. Start verifies the project, original
asset, relationship, role and trusted namespace before inserting a job. Creator,
storage location, processing state and metadata never come from the browser.
There is no existing target-duration UI contract, so target duration remains
NULL in this phase; supplied target-duration/internal fields are ignored.

Start only executes database operations. It never downloads a video or starts a
child process. New queues are activity-logged. Repeated starts reuse an existing
queued, processing or probe-complete job for the original, even if another
back-office user requests it. Failed jobs remain as history; a subsequent Start
creates a new queued job. There is no automatic retry endpoint in Phase 3.

## Worker command and configuration

From the repository root, run in a separate terminal:

```text
npm run video-worker
```

The equivalent command is `node scripts/video-worker.js`. This entrypoint loads
the existing repository `.env` and reuses the existing DB pool and B2 client.
It does not start the web server or its schema-initialization services.

| Environment variable | Default | Accepted configuration |
| --- | --- | --- |
| `FFPROBE_PATH` | `ffprobe` | Executable name on PATH or an absolute executable path; no command-line flags. |
| `VIDEO_WORKER_POLL_INTERVAL_MS` | `5000` | Integer 1000–60000 ms. |
| `VIDEO_WORKER_PROBE_TIMEOUT_MS` | `120000` | Integer 1000–900000 ms. |
| `VIDEO_WORKER_DOWNLOAD_TIMEOUT_MS` | `1800000` | Integer 1000–21600000 ms. |

The existing `.env` was not edited. Existing `DB_*` and `B2_*` settings are reused;
no second credential configuration exists. Modern Node with `AbortSignal.any`
is required; the workspace currently runs Node 24.

If ffprobe works in your VS Code terminal but a newly started process cannot find
it, set its path in that terminal before starting the worker:

```powershell
$env:FFPROBE_PATH = (Get-Command ffprobe).Source
npm run video-worker
```

No Windows installation directory is built into the application.

## Lifecycle and concurrency

| Status | Stage | Progress | Meaning |
| --- | --- | --- | --- |
| `queued` | `queued` | 0 | Durable job awaiting a worker. |
| `processing` | `preparing` | 5 | Claimed; attempt count incremented once. |
| `processing` | `downloading` | 15 | Streaming the private original to local temp storage. |
| `processing` | `probing` | 30 | Running ffprobe and validating its JSON output. |
| `processing` | `saving_metadata` | 45 | Persisting metadata and the probe result. |
| `probe_completed` | `probe_completed` | 50 | Phase 3 succeeded; full editing has not started. |
| `failed` | Stage of failure | Last recorded progress | Safe failure code/message available through the status API. |

The inspected existing job status column is VARCHAR, so these states are
compatible with the current table. Probe success leaves `edited_asset_id` and
`completed_at` NULL. `updated_at` records the probe-success update; full job
completion is deliberately not asserted. Failed attempts set `completed_at`.
Project status and original file identity remain unchanged.

Enqueue locks the existing project/asset rows before checking for active work.
Claim selects the oldest queued job with `FOR UPDATE` and changes it to
processing inside the same shared database transaction. Heavy work begins after
commit. This works without requiring `SKIP LOCKED`. Additional workers may
process different jobs, but cannot claim the same queued row twice.

Metadata and the probe-success state commit in one transaction, using the same
project → asset → job lock order. Status writes are guarded by processing state
and attempt count. A stale attempt cannot overwrite a later attempt's result.

## Technical metadata and resource safety

Persisted fields are `duration_seconds`, `width`, `height`, `fps`, `video_codec`
and nullable `audio_codec`. Default video/audio streams are preferred and cover
art streams are excluded. Valid format duration is preferred, with video-stream
duration as fallback. Average FPS is preferred over nominal FPS; rational values
such as `30000/1001` are converted numerically. Values are rounded to the existing
three-decimal DB precision. Unavailable/invalid frame rates remain NULL. Invalid
duration, dimensions, codec metadata, absent video and bad JSON are rejected.

B2 GetObject uses only the validated DB storage key under the original project
namespace. The SDK body passes through a byte-counting transform and
`stream.pipeline` into an exclusive local file. Content type, declared length and
actual byte count must match the registered original. No multi-GB buffers or
base64 video data are used. Allow disk capacity for the original's size per worker.

The temporary file resides in a unique `partyshop-video-probe-*` directory under
Node's OS temp directory. Filenames do not use user text. Files are removed in
`finally`, including failed downloads, probes, metadata validation and DB writes.
Cleanup validates the directory boundary; cleanup failures are logged safely and
do not mask the primary failure. Normal completion logs both the probe result
and temporary-file removal without exposing the local path.

ffprobe uses `execFile` with an argument array, `shell: false`, a hidden Windows
window, timeout, and a 1 MiB JSON-output bound. It permits only the MOV/MP4 demuxer
and local-file protocol, disables external tracks/absolute track references, and
limits stream count. See the [ffprobe documentation](https://ffmpeg.org/ffprobe.html)
and [MOV demuxer options](https://ffmpeg.org/ffmpeg-formats.html#mov_002fmp4_002f3gp).
It does not decode every frame or guarantee the absence of corruption later in
an otherwise probeable file; full rendering validation is outside Phase 3.

Job errors use a fixed safe message catalog rather than raw SDK, SQL, ffprobe or
filesystem exception text. No private storage keys, signed URLs or temp paths
are returned by the new APIs. Status polling reads MySQL; SSE is unchanged.

## Manual local test

1. In terminal 1 run `npm start`, sign in as staff/owner/admin, then upload a
   small MP4 or MOV to an existing project using the
   [Phase 2 upload flow](video-studio-original-upload.md#api-flow). Retain the
   project's ID and the confirmed original asset ID. The worker may remain off
   while testing the queued response.

2. In the browser console on the signed-in PartyShop page, replace the sample
   IDs and start the job:

   ```javascript
   var projectId = 15;
   var originalAssetId = 21;
   var started = await (await fetch(`/api/video-studio/projects/${projectId}/start-auto-edit`, {
     method: "POST",
     headers: { "Content-Type": "application/json" },
     body: JSON.stringify({ original_asset_id: originalAssetId })
   })).json();
   console.log(started);
   var jobId = started.job.id;
   ```

   Expect `queued`, stage `queued`, progress 0, attempt count 0 and no edited
   asset. Repeating this POST returns the same job with `reused: true`.

3. In terminal 2, from the repository root, run:

   ```powershell
   ffprobe -version
   npm run video-worker
   ```

   If required, set `FFPROBE_PATH` as shown above. Within the default five-second
   polling interval the worker should claim the job.

4. Refresh status from the browser console:

   ```javascript
   console.log(await (await fetch(
     `/api/video-studio/projects/${projectId}/processing-jobs/${jobId}`
   )).json());
   ```

   Expect preparing/downloading/probing/saving_metadata, then
   `status: "probe_completed"`, `current_stage: "probe_completed"`, progress 50
   and attempt count 1. Short jobs may pass through intermediate stages between
   polls. Worker logs confirm probe completion and temporary-file removal.

5. Retrieve the persisted asset metadata:

   ```javascript
   var detail = await (await fetch(`/api/video-studio/projects/${projectId}`)).json();
   console.table(detail.original_assets.filter(asset => asset.id === originalAssetId));
   ```

   Check duration, dimensions, FPS and codecs; a silent clip has null audio codec.
   The original remains role `original`, with the same version/source relationship.
   Job `edited_asset_id` remains null and no derived asset is created.

6. For a failure test, upload a small text file renamed `.mp4` through Phase 2
   with the matching MIME and correct size, then start its job. Expect a safe
   `FFPROBE_FAILED` or invalid-video category, stage `probing`, no technical
   metadata update, and a temporary-files-removed log. A later valid job should
   still run normally.

7. Press Ctrl+C in the worker terminal. It stops claiming new jobs, aborts active
   download/probe work, records `WORKER_STOPPED` when possible, cleans temp files
   and closes its DB pool. The HTTP server continues running separately.

## Automated tests and operational limits

```text
node --test tests/video-processing-jobs.test.js tests/video-probe.test.js tests/video-processing-worker.test.js tests/video-studio-projects.test.js tests/video-studio-original-upload.test.js
node --test --test-force-exit tests/media-direct-upload.test.js tests/customer-media-gallery.test.js
```

These separate runs pass 49 and 35 tests respectively. The media-only run uses
Node's exit-after-tests option because existing media tests can retain a live DB
pool; no assertions or existing tests were changed. Avoid applying that option
to the HTTP test group on this Windows Node build, where forced shutdown can
trigger a runtime handle assertion after its tests finish.

Tests stub the database/B2 boundary and ffprobe execution where appropriate, use
real HTTP auth middleware, stream small fixtures through real temporary files,
and verify concurrency contracts, atomic persistence, guarded attempts, cleanup,
safe errors, polling and cancellation. They do not require large videos.

Forced process termination, machine failure or loss of DB connectivity during
failure recording can leave a job in `processing` and possibly a temp directory.
This phase intentionally does not auto-requeue such jobs: doing so without a
lease/recovery protocol could run an original twice. An operator must first
establish that the old worker is stopped before reconciling abandoned state.
Automatic retry/recovery and stale-temp scavenging remain future work. The worker
handles ordinary job errors and SIGINT/SIGTERM cleanup without stopping future work.
