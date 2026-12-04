# Phase 6A: deterministic event-highlight foundation

The new services render validated moments from one original video into a private
highlight MP4. They are internal building blocks, with no production route,
worker branch or UI connection. Production still stops at proxy_ready / 75% or
ai_analysis_ready / 85%, exactly as before.

1. **Files added/modified.** Added four services under `src/services/video-studio/`:
   `video-highlight-plan.js`, `video-highlight-renderer.js`,
   `video-edited-validation.js`, and `video-edited-storage.js`. Added four test
   files: `tests/video-highlight-plan.test.js`, `video-highlight-renderer.test.js`,
   `video-highlight.integration.test.js`, and `video-edited-storage.test.js`.
   Added this document. Existing code changes are limited to adding eight safe
   processing-error messages and one project-deletion regression test.
2. **Highlight plan.** `buildVideoHighlightPlan(verifiedAnalysis, originalDuration)`
   reuses `validateVideoAnalysis()`, requires 1–30 moments, sorts chronologically,
   strips all summary/score/reason text and returns start/end/duration per moment
   plus total target duration. Empty results have `HIGHLIGHT_PLAN_EMPTY`;
   invalid intervals, overlap, excess moments or duration use `INVALID_HIGHLIGHT_PLAN`.
   The renderer rechecks the reduced plan, including its computed durations and
   exact permitted fields. No browser or model prose becomes a filter expression.
3. **Cutting/concatenation.** `renderVideoHighlight(originalPath, outputPath,
   originalMetadata, plan, options)` requires `asset_role: original`, fixed server
   filenames and a private OS-temp workspace. It uses one original input, selected
   stream indexes from the existing ffprobe helper, split/trim/setpts and concat.
   Selected moments always play in chronological order. Encoding uses argument
   arrays with `spawn`, `shell: false`, hidden Windows processes and local MP4/MOV
   demuxing restrictions. There is no stream-copy cutting.
4. **Audio and silent footage.** Corresponding audio uses asplit/atrim/asetpts and
   video/audio concatenation. Sources containing audio use bounded per-segment
   padding if their audio stream ends early, keeping later cuts aligned. Sources
   without audio use video-only concat and `-an`; no audio is manufactured.
5. **Quality.** H.264/libx264, CRF 20, preset fast, yuv420p, AAC 192 kbps when
   applicable and MP4 faststart. Output maps only selected video/audio, strips
   metadata/chapters and excludes subtitles/data/attachments. There is no crop,
   stretch or intentional downscale. Odd dimensions receive at most one pixel of
   padding to support yuv420p. FFmpeg autorotation remains enabled.
6. **Progress.** `-progress pipe:1 -nostats` reports normalized progress, independent
   of database workflow percentages. Both out_time_us and historical out_time_ms
   represent microseconds. Malformed/nonfinite values are ignored; results stay
   within 0–100. Fragmented lines and stderr are bounded. Callback delivery is
   throttled/coalesced, starts at 0 and reaches 100 only after output validation.
   Callback failures stop processing safely. The renderer never writes MySQL.
7. **Output validation.** The existing ffprobe service supplies actual duration,
   dimensions, FPS and codecs. Files must exist, be regular/non-symlink, contain
   1 byte through 5 GiB, have H.264 video, valid dimensions, and AAC or no audio
   consistent with the source. Unknown FPS may remain null. Presentation dimensions
   must match the original, allowing autorotation and one-pixel padding. Duration
   tolerance is max(1 second, 2% of target); larger differences fail with
   `HIGHLIGHT_DURATION_MISMATCH`.
8. **Private edited storage.** `createVideoEditedStorage()` exposes prepare,
   upload, verify and remove. Prepare accepts only trusted original identity and
   validated ffprobe metadata, then allocates an immutable descriptor with a new
   UUID key: `ai-video-studio/projects/{id}/edited/{uuid}.mp4`. Upload streams
   the local highlight and checks exact content length and video/mp4 MIME via
   HeadObject before returning. It does not register any database asset or expose
   a URL. No live B2 upload was performed during this phase.
9. **Cleanup.** Render failure, validation failure, timeout or cancellation removes
   the owned incomplete output after FFmpeg closes. SIGTERM escalates to SIGKILL
   after three seconds if necessary. Existing outputs and originals are protected.
   Failed/ambiguous uploads or verification failures remove exact versions and
   delete markers for that attempt's UUID only. After a verified upload, callers
   can call remove on later pre-registration failure. Retain the same service
   instance and prepared descriptor for the entire attempt; arbitrary descriptors
   cannot authorize upload/deletion. If B2 cleanup itself fails, a safe error is
   returned and the same descriptor can be used to retry cleanup. Existing project
   deletion already handles all future edited objects under the project prefix.
10. **Security/scope.** The services have no browser entry point, arbitrary shell
    commands, public B2 URLs, AI calls, model-key dependency or database writes.
    Raw FFmpeg stderr is never exposed. Videos are streamed from disk. The renderer
    requires `original.mp4` or `original.mov` and a separate `highlight.mp4` in an
    OS-temp direct child named `partyshop-video-highlight-<random suffix>`; it checks
    the real directory and refuses preexisting outputs/symlink sources. Edited
    upload accepts only the corresponding temporary highlight path. The future
    worker must download the authoritative original into that workspace and supply
    its freshly probed metadata; renaming a proxy is not a valid caller contract.
11. **Unit coverage.** Added plan normalization/rejection, maximum moment count,
    accurate filter arguments, audio/silent mapping, progress bounds/fragmentation,
    callback failure, cancellation, timeout, executable failure, original/output
    protection, ffprobe validation, strict UUID namespace, streamed verified upload,
    duplicate-upload exclusion, storage outages and exact-version cleanup tests.
    Static boundaries ensure production worker/routes/UI do not import the new
    renderer and the new services do not call AI or database APIs.
12. **Real FFmpeg result.** Passed with installed FFmpeg 9.0.1 and ffprobe. Generated
    nine-second synthetic originals at 1920×1080 with audio and 360×640 without
    audio. Selecting 1–3 and 5–7.5 seconds produced 4.5-second H.264 highlights at
    original dimensions with AAC/silent output respectively. Fully decoded output,
    sampled pixels at three timeline positions to verify actual cuts/order, and
    compared original SHA-256 before/after. All temporary fixtures were removed.
13. **Phase 4 regression.** Passed, including the real landscape/portrait/silent
    proxy integration test, uploads, Range preview, probing, proxy validation,
    B2 mocks, cleanup, deletion and frontend cancellation. Existing tests were
    not weakened.
14. **Phase 5A/Gemini regression.** Passed unchanged, including no-key quiet skip,
    explicit authorization, durable AI jobs, artifact persistence/reuse, bounded
    Files API polling, safe errors and temporary-file cleanup. All Video Studio
    tests with both integration suites enabled: **163 passed, zero failed, zero
    skipped**. Gemini/OpenAI requests and production B2/database writes were not
    used for testing these additions.
15. **Developer test without AI.** From the project root, with FFmpeg and ffprobe
    available on PATH, run the commands below. The highlight test automatically
    skips only its real encoder test if binaries are absent or inaccessible.
    Unit tests always run. No Gemini configuration, server, database or worker is
    needed for the standalone renderer test.

```powershell
node --test tests/video-highlight-plan.test.js tests/video-highlight-renderer.test.js tests/video-edited-storage.test.js
node --test tests/video-highlight.integration.test.js
```

For this machine's installed binaries, use these session-only PowerShell values:

```powershell
$env:FFMPEG_PATH = 'C:\Users\Acer\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.1-full_build\bin\ffmpeg.exe'
$env:FFPROBE_PATH = 'C:\Users\Acer\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.1-full_build\bin\ffprobe.exe'
node --test tests/video-highlight.integration.test.js
```

To include the existing opt-in proxy integration test in all regressions:

```powershell
$env:VIDEO_PROXY_INTEGRATION = '1'
node --test tests/video-*.test.js
```

No schema changes, migrations, Customer Media changes, production fake timestamps,
new routes, final-render UI buttons, durable render branches or edited-asset
registration were added. `npm run video-worker` is unchanged. Production originals,
proxies and analysis JSON are untouched. No `GEMINI_API_KEY` is required. Phase 6B
will later connect verified real analysis to this original-footage renderer.
