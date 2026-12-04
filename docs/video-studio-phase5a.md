# Phase 5A: explicit durable AI analysis

Start Auto Edit still stops at Analysis Proxy Ready / 75%. A second, authenticated
Analyze with AI action queues Gemini work in the existing worker. Successful AI
analysis stops at AI Analysis Ready / 85%; no edited video is created.

1. **Files.** Modified `src/routes/video-studio/video-processing-routes.js`,
   `src/services/video-studio/video-processing-jobs.js`, `video-processing-worker.js`,
   `video-processing-errors.js`, `video-gemini.js`, and frontend
   `public/js/admin/core/ops-client.js` and `public/js/admin/features/ops-video-studio.js`.
   Added `video-ai-analysis-storage.js` and `video-gemini-errors.js` in the same service
   directory. The latter shares existing safe messages without circular imports.
   Updated five existing Video Studio test files and added `tests/video-ai-analysis-storage.test.js`.
2. **Routes.** All use `requireBackOffice`. Under `/api/video-studio`:
   `GET /ai-status`; `POST /projects/:id/originals/:assetId/analyze-with-ai`;
   `GET /projects/:id/originals/:assetId/ai-analysis`; and
   `GET /projects/:id/processing-jobs` (latest job per original, for restoring an
   existing project). Existing job polling and Start Auto Edit routes remain.
3. **Durable jobs.** AI uses the existing `video_processing_jobs` table:
   queued / queued_ai_analysis / 75. The request checks authoritative records,
   configuration, a verified private proxy, active jobs and saved analysis.
   HTTP handlers never call Gemini.
4. **Worker.** Claim derives runtime-only `work_kind` from the queued stage.
   AI starts at preparing_ai_analysis / 76. The same worker, project lock order,
   active-job deletion guard, single-work-item guard and attempt-count safeguards
   remain. Normal Phase 4 jobs continue through the existing proxy branch.
5. **Gemini.** The existing service now has an optional awaited stage callback,
   plus result provenance (`model`, `proxy_asset_id`) checked before persistence.
   Callbacks report download 78, upload 80, waiting 82, analysis 84, and saving 84.
   The worker owns database writes. Existing streaming, validation, bounded polling,
   cancellation and local/Gemini temporary-file cleanup remain.
6. **Private JSON.** The server generates
   `ai-video-studio/projects/{projectId}/analysis/original-{originalId}.json`.
   It stores only schema version, numeric project/original/proxy IDs, model,
   creation time and validated summary/moments, with `application/json` and a
   128 KiB hard limit. A successful write must be read back and verified before
   terminal probe_completed / ai_analysis_ready / 85 with completed_at.
7. **Reuse.** Concurrent explicit starts serialize and reuse active AI jobs.
   Matching saved artifacts bypass Gemini both at enqueue and worker execution.
   A saved artifact reused at enqueue produces an already terminal job. Invalid,
   missing, old-model or old-proxy artifacts need another explicit action; genuine
   storage outages fail safely instead of silently triggering another paid call.
   Historical B2 versions remain and existing project-prefix deletion removes them.
8. **Without a key.** Configuration is fetched once on entering the studio and
   reused while navigating projects. Reopening an existing 75% project restores
   its job. The successful proxy state remains; the neutral message
   “Gemini is not configured on the server.” appears with Analyze with AI disabled.
9. **With a key.** Analyze with AI becomes the next action, replacing Start Auto
   Edit after proxy preparation. Explicit clicks enqueue and use the existing
   3-second poller. At 85%, the saved summary and up to 30 moments load once;
   moments are in expandable details. Failed AI jobs offer Try AI Analysis Again.
   Result-loading failures offer a read-only retry, without spending credits.
10. **Errors.** Existing Gemini codes survive the processing allowlist with fixed
    safe messages. A key removed after enqueue fails only the AI job. Storage or
    verification failure prevents ready status. Original, proxy and metadata
    remain intact. Unexpected API failures use the existing sanitized handler.
11. **Security.** Current database roles and existing origin protection authorize
    requests. Browser input supplies IDs only; keys, paths, credentials and Gemini
    file URIs are never returned. Videos stay streamed. Model output is validated
    against the shorter trusted original/proxy duration and escaped for display.
    No public B2 URL, schema change, migration or Customer Media code change.
12. **Tests.** Coverage includes real middleware authorization, scope isolation,
    duplicate enqueue/claim, attempt guards, no-key preservation, artifact reuse,
    storage failure and bounds, callback cleanup, AI/Phase 4 branch isolation,
    cancellation, rendering, restored projects, polling, and analysis-version
    cleanup through existing project deletion.
13. **Results.** `node --test tests/video-*.test.js`: 145 tests, 144 passed,
    zero failed, one opt-in real FFmpeg test skipped. The broader `npm.cmd test`
    run at this checkpoint: 1,453 tests, 1,411 passed, 41 failed, one skipped.
    Failures were outside Video Studio, including local MySQL connection failures
    and account, receipt, booking and rental UI/assertion failures. Live Gemini/B2
    analysis and browser visual testing were not performed; external services are
    mocked in the automated AI tests. No real key was added and no paid call made.
14. **Manual no-key test.** Leave `GEMINI_API_KEY` absent. In terminal 1 run
    `npm start`; in terminal 2 run `npm run video-worker`. Open AI Video Studio
    with an active staff/admin/owner account, then reopen an existing Phase 4
    project. Verify original playback and metadata, Analysis Proxy Ready / 75%,
    the neutral configuration message, and the disabled Analyze with AI button.
    Leave the page open through refresh/poll intervals: no AI POST, Gemini request
    or failed Phase 4 job should occur. Start Auto Edit is absent for that original.
15. **Manual live-key test.** Later set the server's `.env` to
    `GEMINI_API_KEY=<real key>`; optionally set
    `VIDEO_AI_MODEL=<supported configured model>`. Restart both commands from
    step 14 and reload the browser. Reopen the same proxy-ready project; do not
    re-upload or rerun Phase 4. Click Analyze with AI explicitly. Expect queued 75,
    preparing 76, proxy download 78, uploading 80, preparing Gemini video 82,
    analyzing/saving 84, then AI Analysis Ready / 85 with summary and moments.
    Reopen the project to verify persistence. Original and proxy stay unchanged;
    no final edited video appears. A repeated explicit request reuses matching
    saved analysis. Changing the model requires another explicit action.

On Windows PowerShell installations that block `npm.ps1`, use `npm.cmd start`
and `npm.cmd run video-worker`; no execution-policy change is needed.

Phase 5A does not add transitions, music, captions, edited assets or final FFmpeg
rendering. `npm run video-worker` remains the only video worker command. The
existing private proxy is reused; the original is not uploaded to Gemini or
re-uploaded by the browser, and the proxy is not unnecessarily regenerated.
