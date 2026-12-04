# AI Video Studio frontend foundation

The current automatic-refresh, original-video preview, deletion, and Customer Media archive behavior is documented in [video-studio-refinement.md](video-studio-refinement.md).

This console page exercises the existing project, original-upload and technical-probe APIs. It stops at technical analysis; a successful probe represents 50% of the planned pipeline, with editing still pending.

## Files and integration

Created:

- `public/js/admin/features/ops-video-studio.js`: independent feature state, project directory/workspace, uploads, job cards, polling and cleanup.
- `public/css/video-studio.css`: scoped styles using existing theme tokens, responsive grids, focus indicators and native progress bars.
- `tests/video-studio-frontend.test.js`: mocked browser/HTTP/XHR regression tests without real B2 or database access.
- This manual testing guide.

Small additions to existing files:

- `public/admin.html`: external script/CSS, sidebar item and one page panel. AI TOOLS order is AI Agent, AI Video Studio, AI Business Insights.
- `public/js/admin/core/ops-client.js`: six endpoint helpers with encoded path IDs; existing session-aware request helpers are reused.
- `public/js/admin/features/ops-routing.js`: page loader and cleanup when leaving Video Studio.
- `public/js/admin/ops-app.js`: setup, render and reset hooks.
- `public/js/admin/features/ops-session.js`: cleanup on logout/session expiry.
- `tests/admin-sidebar-groups.test.js`: expected new navigation item.

## Workflows

The directory provides New Project, project cards and Open Project. Creation sends only project name, one of the three existing purposes, and a booking ID or null. Success refreshes the directory and opens the new project.

The workspace includes project details, Back to Projects, Original Footage and Originals & Processing Status. The picker and drop area accept one MP4 or MOV at a time with matching MIME type and a positive size up to 5 × 1024³ bytes. More originals can be uploaded sequentially.

Uploads request authorization from PartyShop, send raw bytes directly to the returned HTTPS B2 URL using its method and headers, and confirm with the confirmation token only. Progress comes from XHR upload events. The original list refreshes after confirmation. No File, signed URL or token is written to browser storage, and no storage key or credentials are displayed. PartyShop requests use the existing authenticated API helper; B2 requests do not include credentials.

Start Auto Edit sends the selected original's ID. Both new (202) and reused (200) jobs display normally. Active jobs are polled every three seconds, with the next request scheduled after the previous one completes. Queued means waiting for the separate worker. Terminal jobs stop polling. Completion refreshes metadata once per job during the current project visit. Failed jobs offer Try Again. Transient status failures retry; access/not-found failures stop and offer Check Status Again.

Changing projects, returning to the directory, leaving the page, session cleanup or pagehide cancels timers, aborts requests/uploads and invalidates stale responses. Job IDs remain temporary: after returning to a project or reloading the browser, use Start Auto Edit again to retrieve the backend's reusable job. Leaving the UI does not cancel a durable server job.

Metadata displays duration, resolution, FPS, video codec and audio codec. Missing values show Not analyzed; a probed silent video shows No audio. User/server display values are escaped. Errors use safe API validation/job messages or generic fallbacks, without raw exception details. Loading, empty, permission, not-found, upload and processing failures have visible states.

## Exact manual test

Use the existing configured local backend and private B2 bucket. Initially keep the worker stopped.

1. In Terminal 1, from the PartyShop app directory, run `npm start`.
2. Open the local Management Console at the server's `/admin` URL and sign in as admin, staff or owner.
3. Under AI TOOLS, select AI Video Studio, then New Project.
4. Enter a project name, choose Customer Event, Advertisement or Other, and leave Booking ID blank or use an existing valid booking ID. Select Create Project. The project opens automatically. Back to Projects and Open Project can also be used to test directory navigation.
5. Select a small MP4 using Browse Video, or drop it into Original Footage. Select Upload Original. Observe actual transfer progress and the verification message. Confirm that the original appears with Not analyzed metadata.
6. Select Start Auto Edit. With the worker off, expect Queued and Waiting for processing worker. The browser remains usable.
7. In Terminal 2, from the same app directory, run `npm run video-worker`.
8. Keep the workspace open. Observe processing updates and eventually Technical Analysis Complete, 50% of full AI Video Studio pipeline, and Editing has not started yet. Fast worker stages may occur between polls and therefore may not all appear on a small clip.
9. Verify duration, width × height, FPS and codecs appear automatically. A silent clip should show No audio. There should be no finished-result, proxy, download, publishing or export controls, and no `edited_asset_id` presented as a result.
10. Repeat with a MOV and a second original. Try an empty file, unsupported format and mismatched extension/type; each should fail locally. Check both console themes and a narrow viewport.
11. Leave the project or switch to Customer Media while a job is active. Status polling should stop, and Customer Media should retain its usual behavior. Return to Video Studio, open the project and select Start Auto Edit to retrieve/resume the existing job. Verify this reports reuse as success.
12. Check a failed job's safe message and Try Again action. Verify logout/session expiry stops polling and any active browser upload. In browser Network tools, video bytes should go directly to B2; PartyShop receives only the small authorization/confirmation requests. Do not copy signed URLs into screenshots or logs.

No database schema was changed. Customer Media now stores opaque ZIP archives through its direct private-B2 flow. The Video Studio worker uses ffprobe only in this phase. No Gemini, AI video analysis, proxy generation, final FFmpeg editing/rendering, publishing or export was added.

## Automated validation

Run the frontend/security group:

```text
node --test tests/video-studio-frontend.test.js tests/admin-sidebar-groups.test.js tests/admin-session-expiry-ui.test.js tests/csp-inline-script-security.test.js tests/frontend-identity-security.test.js tests/css-consolidation-security.test.js
```

Run the backend and Customer Media groups separately:

```text
node --test tests/video-studio-original-content.test.js tests/video-studio-frontend.test.js tests/video-processing-jobs.test.js tests/video-processing-worker.test.js tests/video-probe.test.js tests/video-studio-projects.test.js tests/video-studio-original-upload.test.js tests/video-project-deletion.test.js
node --test tests/customer-media-archives.test.js tests/media-direct-upload.test.js tests/customer-media-gallery.test.js
```

All 17 changed JavaScript files pass `node --check`. The focused Video Studio group passes 87 tests, the Customer Media group passes 43 tests, and the CSP/CSS/session security group passes 44 tests.

Live browser/B2 end-to-end verification still requires the configured local services. Use the manual steps above to verify the rendered layout and real private bucket behavior.
