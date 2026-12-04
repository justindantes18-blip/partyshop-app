# AI Video Studio project foundation

Management uses the existing `requireBackOffice` middleware (current staff,
owner and admin accounts), session validation, API origin protection, cache
protection and centralized error handler. All authorized back-office users can
manage all Video Studio projects. Create and edit actions use `logAdminActivity`.

| Method | Endpoint | Result |
| --- | --- | --- |
| POST | `/api/video-studio/projects` | 201, `{ message, project }` |
| GET | `/api/video-studio/projects` | 200, `{ projects: [...] }`, newest first |
| GET | `/api/video-studio/projects/:id` | 200, `{ project, original_assets: [...] }` |
| PATCH | `/api/video-studio/projects/:id` | 200, `{ message, project }` |

Create example:

```json
{
  "project_name": "Birthday highlights",
  "purpose": "customer_event",
  "booking_id": 41
}
```

`project_name` is required on creation, trimmed, and limited to 255 characters;
control characters are rejected. `purpose` accepts `customer_event`,
`advertisement`, or `other` and defaults to `other` when omitted on creation.
`booking_id` may be omitted or null on creation. Supplied IDs must be positive
decimal integers within the existing signed INT column range, and bookings
must exist. PATCH accepts any subset of these three fields; explicit null
unlinks a booking and omitted fields retain their values.

Other request fields are ignored. A PATCH with no editable fields returns 400.
The server assigns `created_by` from `req.authUser.id` and starts projects at
`draft`; neither can be edited through these endpoints. Project responses contain
only `id`, `project_name`, `purpose`, `booking_id`, `status`, `created_by`,
`created_at`, `updated_at`, and the safe `preview_original_asset_id`. The preview
ID is selected only from the newest original asset; no storage key is returned.

Invalid metadata or IDs return 400, missing projects return 404, and authentication
and authorization failures use the existing 401/403 responses. Unexpected errors
are logged by the central handler and return its generic 500 response.

The existing database schema was inspected using read-only `SHOW CREATE TABLE`.
No schema setup or migrations are added. The service writes only `video_projects`
and relies on its existing timestamps and foreign keys.

The detail envelope now includes confirmed `original_assets`, without raw storage
keys or signed/public URLs. The [original upload workflow](video-studio-original-upload.md)
registers verified originals in `video_assets`. The separate
[Phase 3 worker](video-studio-probe-worker.md) now queues technical probe jobs
explicitly and adds technical metadata to those originals. Proxies, edited files
remain future work; upload itself does not create a processing job. The console previews the private original through its authenticated range-stream route.
The server-only `videoProjectStoragePrefix(projectId)` builds
`ai-video-studio/projects/{projectId}/`. Generated files must never overwrite
originals. Existing Customer Media paths and bucket permissions are unchanged.

Focused verification: `node --test tests/video-studio-projects.test.js`.
Tests exercise real middleware, routes, services and query helpers with a stubbed
database boundary; they do not write to the configured database or call B2.
