# Phase 4: private analysis proxy

Phase 4 extends the existing `npm run video-worker` command. It stops at
**Analysis Proxy Ready / 75%**. AI analysis and final editing do not run.

## Files

Created:

- `src/services/video-studio/video-proxy.js`
- `src/services/video-studio/video-proxy-storage.js`
- `tests/video-proxy.test.js`
- `tests/video-proxy-storage.test.js`
- `tests/video-proxy.integration.test.js`
- This document.

Targeted changes:

- `src/config/video-worker.js`: FFmpeg path and generation timeout.
- `src/services/video-studio/video-processing-worker.js`: continue through proxy preparation.
- `src/services/video-studio/video-processing-jobs.js`: nonterminal metadata save, proxy registration, result reuse.
- `src/services/video-studio/video-processing-errors.js`: safe Phase 4 failures.
- `src/services/video-studio/video-original-download.js`: distinguish insufficient disk space.
- `src/services/video-studio/video-probe.js`: optional trusted stream indices.
- `scripts/video-worker.js`: processing-worker log wording.
- `public/js/admin/features/ops-video-studio.js`: proxy stage labels and ready message.
- Existing worker, job, probe and frontend tests.

## Worker and storage contract

The current database was inspected read-only: job `status` is VARCHAR(50),
`current_stage` is VARCHAR(100), and the existing asset-role ENUM includes `proxy`.
No schema changes are required. To retain existing active/terminal behavior:

| Stage | Status | Progress |
| --- | --- | --- |
| queued | queued | 0% |
| preparing | processing | 5% |
| downloading | processing | 15% |
| probing | processing | 30% |
| saving_metadata | processing | 40% |
| probe_completed | processing | 50% |
| generating_proxy | processing | 55–68% |
| validating_proxy | processing | 70–72% |
| uploading_proxy | processing | 73–74% |
| proxy_ready | probe_completed | 75% |

`probe_completed` is the compatible terminal status; `current_stage` distinguishes
the new ready result. `edited_asset_id` remains unset. Project deletion continues
to block queued/processing jobs throughout encoding and upload.

The worker downloads the authoritative original once into its existing random OS
temp directory. Original probing and FFmpeg use that same local file. The proxy
is written as `analysis-proxy.mp4` in the same directory. Both files and the
directory are cleaned after success or failure. A portable free-space preflight
reserves twice the original size plus 256 MiB; ENOSPC is also handled explicitly.

FFmpeg uses spawn with argument arrays, `shell: false`, no stdin and no overwrite.
Input is restricted to local MP4/MOV with external data references disabled.
The primary non-artwork video and preferred audio indices come from ffprobe.
Subtitles, attachments, data streams, chapters and container metadata are omitted.

Output uses MP4, libx264, CRF 28, veryfast, yuv420p, optional AAC at 128 kbps and
faststart. Scaling fits inside 1280×720, keeps display aspect ratio, uses even
dimensions, and avoids upscaling small footage. Depending on FFmpeg rounding,
1080×1920 footage may produce 404×720 or 406×720. See the
[FFmpeg scale documentation](https://ffmpeg.org/ffmpeg-filters.html#scale-1).

Machine-readable `out_time_us`/`out_time_ms` values map trusted duration to 55–68%.
Updates require a higher integer percentage and at least three seconds elapsed.
Malformed values are ignored. Output parsing and stderr retention are bounded;
stderr alone does not mean failure. Shutdown or timeout terminates FFmpeg and
waits for child closure before temp cleanup, with forced termination after three
seconds if necessary.

The generated file must exist, be nonempty and at most 5 GiB. A fresh ffprobe
validates positive duration, even dimensions within bounds, H.264, usable FPS
(up to 240), and AAC when the original has audio. Duration tolerance is 1% of the
original, with a 0.25-second floor and one-second ceiling. Invalid output is never
uploaded or registered.

Proxy bytes stream from disk to the existing private B2 client under a new UUID:
`ai-video-studio/projects/{projectId}/proxies/{uuid}.mp4`. No browser upload URL,
proxy view URL, storage key, or local path is returned. HEAD must confirm exact
size and MP4 MIME before the asset is registered.

Registration uses existing project → original → job locks and the claimed attempt
number. It inserts the proxy and marks the job ready in one transaction. The row
uses trusted metadata, `source_asset_id`, creator and `MAX(version_number) + 1`.
Existing keys and original bytes are never overwritten. Failed upload or
registration attempts clean only versions of the newly allocated proxy key;
cleanup errors are sanitized and logged. Project-prefix deletion already covers
the proxies directory.

Before work, existing proxy rows are checked newest first against metadata and
B2 HEAD. A valid row is reused without download/encoding. Missing or corrupt
objects permit a new UUID/version; storage outages remain failures. A legacy
50% result without a proxy can enqueue Phase 4. Queued and processing jobs retain
duplicate protection. A ready result is reused by Start Auto Edit only after B2
verification. No separate Generate Proxy button is added.

## Configuration

Use the existing environment configuration; no `.env` changes were made:

```text
FFMPEG_PATH=ffmpeg
FFPROBE_PATH=ffprobe
VIDEO_WORKER_PROXY_TIMEOUT_MS=21600000
```

FFmpeg and ffprobe must be available to the worker's process, with libx264 and AAC
support. The defaults are portable Windows/Linux executable names. No npm package
or extra worker command was added. Existing B2 read/write/list/delete permissions
are used. B2 must remain a private bucket.

## Manual test

1. In terminal 1 run `npm start`. On PowerShell use `npm.cmd start` if its npm.ps1
   execution policy blocks the shim. Leave terminal 2 off initially.
2. Open Management Console → AI Video Studio, create/open a project, and upload
   a small MP4 or MOV. Confirm the compact original preview and View modal work.
3. Click Start Auto Edit. With the worker off, expect Queued, 0%, and Waiting for
   processing worker.
4. In terminal 2 run `npm run video-worker` (or `npm.cmd run video-worker`).
5. Observe Preparing → Downloading original → Technical Video Analysis →
   Generating Analysis Proxy → Validating Analysis Proxy → Uploading Analysis
   Proxy → Analysis Proxy Ready, 75%. Short clips may finish intermediate stages
   between browser polling intervals.
6. Confirm the message: “Video is prepared for AI analysis. AI analysis has not
   started yet.” Metadata and the original preview should remain available.
7. Seek repeatedly, close/reopen View and navigate back while the preview loads.
   Normal browser cancellation should not create stream error spam.
8. Click Start Auto Edit again. Expect reuse and no additional proxy version.
9. Repeat with a legacy Phase 3 original at 50% with no proxy. It must proceed
   through generation to 75%. Also test a silent clip and a portrait clip.
10. During encoding/upload, project deletion must be blocked. Once ready, deletion
    is available. Use a disposable project to verify existing project deletion
    cleans both originals and proxies.
11. In the B2 console inspect the project's originals/ and proxies/ directories.
    The original must retain its prior object/version. The new proxy must be MP4,
    nonempty, and private; do not enable public access.
12. Use a read-only database table viewer to inspect the original and proxy rows.
    Confirm proxy role, source_asset_id matching the original, trusted metadata,
    and incrementing version_number. Inspect the job: current_stage=proxy_ready,
    progress_percent=75, status=probe_completed, edited_asset_id unset. Do not
    manually insert/update records.
13. In a disposable development run, use an invalid FFMPEG_PATH to confirm a safe
    FFMPEG_NOT_FOUND failure. Restore the executable setting and retry. Ctrl+C
    during a longer encode should stop FFmpeg, fail the attempt safely and clean
    temporary files. Automated tests exercise upload, validation and DB failures
    without modifying live B2 data.

## Real integration test and limits

With FFmpeg and ffprobe available, PowerShell can run:

```powershell
$env:VIDEO_PROXY_INTEGRATION = '1'
node --test tests/video-proxy.integration.test.js
```

The opt-in test generates three small temporary clips, uses production generation
and validation, decodes each output and compares original hashes. No media fixture
is retained. It was run successfully with installed FFmpeg 9.0.1: 1920×1080 →
1280×720 H.264/AAC; 1080×1920 → 406×720 H.264 silent; 320×240 remained 320×240 silent.

Live B2 upload and the complete browser workflow still need the manual check above;
automated B2/DB behavior uses injected test doubles. A proxy is usually smaller,
but CRF encoding cannot guarantee a smaller file for every already-compressed
source. Abrupt machine/process termination retains the existing durable-worker
recovery limitations; this phase adds no automatic lease stealing. An unavailable
cleanup permission or storage outage may leave an orphan, with a safe log for
later project-prefix cleanup.

No database/schema migration, Customer Media change, Gemini/Google GenAI package,
AI key, AI analysis, highlight detection, or final edited video is part of Phase 4.
