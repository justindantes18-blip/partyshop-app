# AI Video Studio original previews and Customer Media archives

This refinement keeps Video Studio technical processing at `probe_completed`, 50%, while replacing generated JPEG thumbnails with playback of the private original. It also adds opaque ZIP storage to Customer Media without adding a database table, schema value, migration, or role.

## Video Studio original playback

Project cards use the newest original asset ID returned as `preview_original_asset_id`. Open-project cards use each original asset ID directly. Both render a same-origin `<video controls preload="metadata" playsinline>` source. Projects with no original display **No original footage yet**.

`GET /api/video-studio/projects/:projectId/originals/:assetId/content` requires current back-office authorization. It reloads the project and original from the database, requires `asset_role = original`, validates MP4/MOV MIME, size, UUID filename, and the exact `ai-video-studio/projects/{projectId}/originals/` namespace, then streams from private B2. A valid single `Range` request receives `206`, `Accept-Ranges`, `Content-Range`, the partial `Content-Length`, and the trusted video MIME. Invalid, multiple, or out-of-bounds ranges receive `416`.

The 10-second background refresh retains existing `<video>` nodes when their project/original identity and URL are unchanged. This preserves playback while metadata and job regions update. The worker now returns to download, ffprobe, save metadata, and `probe_completed` at 50%. It does not run FFmpeg, generate JPEGs, upload thumbnails, or register thumbnail assets. Existing thumbnail objects and rows are left untouched and unused.

Project directory actions now emphasize **Open Project** with the existing primary button. **Delete Project** uses the secondary danger outline; the final confirmation remains strongly destructive.

## Customer Media ZIP archives

Back-office `admin`, `staff`, and `owner` users may select `.zip` files up to the existing 5 GB media limit. `application/zip`, `application/x-zip-compressed`, and an empty browser MIME are accepted only with a `.zip` extension and are normalized to `application/zip`. Other archive formats are rejected.

The server generates `customers/{customerId}/events/{bookingId}/archives/{uuid}-{safeName}.zip` and returns a direct private-B2 PUT URL plus an opaque confirmation token. After upload, confirmation verifies trusted B2 MIME and length, then reads only `bytes=0-3`. Ordinary ZIP `PK 03 04` and empty ZIP `PK 05 06` signatures are accepted. Invalid files are rejected, their uploaded version is deleted when possible, and their confirmation token is discarded. PartyShop never extracts, executes, scans, recompresses, or modifies archive contents.

Back-office archive cards show filename, size, upload time, and Delete only. Customer gallery cards show metadata and Download only. Customer download uses `GET /api/customer/media/:bookingId/:mediaId/archive`, rechecks authenticated booking ownership, resolves the B2 key server-side, and streams `application/zip` with a sanitized attachment filename. No archive preview or signed B2 download URL is returned.

The existing permanent Customer Media deletion path handles archive versions and delete markers under the exact authoritative key. Images and videos keep their existing preview and download behavior.

## CSP

The Management Console already loads approved Chart.js from `cdn.jsdelivr.net`. Its source-map connection was blocked by `connect-src`; the policy now permits only `https://cdn.jsdelivr.net` in that directive in addition to existing self/B2 origins. No wildcard or unsafe script/style source was added.

## Manual verification

1. Run `npm start`, open Management Console → AI Video Studio, and confirm Open Project is primary while Delete Project is a danger outline.
2. Confirm project and original cards play uploaded MP4/MOV originals before the worker runs. Check that no **Thumbnail pending** text appears.
3. Start Auto Edit, run `npm run video-worker`, and confirm metadata appears while processing remains at 50% with no generated thumbnail asset.
4. Keep a video playing through a 10-second refresh and confirm playback does not restart.
5. In Customer Media, choose a customer/event and upload a small ZIP. Confirm it appears under Archives with Delete and no View/Download action for back office.
6. Sign in as the authorized customer, open the event gallery, and download the archive. Confirm the ZIP bytes and contents remain intact and that the customer has no delete/upload action.
7. Rename a non-ZIP file to `.zip`, upload it, and confirm server-side signature verification rejects it.
8. Delete a valid archive from back office and confirm it disappears for the customer without affecting other media.

No Gemini, video understanding, proxy generation, highlight selection, final rendering/editing, or Photographer role is part of this refinement.
