const { createHash } = require("node:crypto");
const { CopyObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { dbQuery } = require("../../database/query");
const { getB2BucketName, getB2Client } = require("../../config/b2");
const { customerMediaPrefix } = require("../media/customer-media-gallery");
const { createVideoEditedStorage, validateEditedKey } = require("./video-edited-storage");
const { validateEditedMetadata } = require("./video-edited-validation");
const { openPrivateVideoObject } = require("./video-original-content");
const { getVideoProject } = require("./video-projects");
const { validateVideoProjectId } = require("./video-project-validation");

const FINAL_ASSET_COLUMNS = `id, project_id, source_asset_id, asset_role, storage_key, mime_type,
  file_size, duration_seconds, width, height, fps, video_codec, audio_codec,
  version_number, created_at`;
const FINAL_JOIN_COLUMNS = `a.id, a.project_id, a.source_asset_id, a.asset_role, a.storage_key, a.mime_type,
  a.file_size, a.duration_seconds, a.width, a.height, a.fps, a.video_codec, a.audio_codec,
  a.version_number, a.created_at`;
const FINAL_UNAVAILABLE_MESSAGE = "The final highlight file is unavailable.";
const APPROVAL_UNAVAILABLE_MESSAGE = "Customer Media approval is temporarily unavailable.";

function validateFinalEditedAsset(row, projectId, originalAssetId) {
  const project = Number(projectId);
  const original = Number(originalAssetId);
  const candidate = row && {
    ...row,
    id: Number(row.id),
    project_id: Number(row.project_id),
    source_asset_id: Number(row.source_asset_id),
    file_size: Number(row.file_size),
    duration_seconds: Number(row.duration_seconds),
    width: Number(row.width),
    height: Number(row.height),
    fps: row.fps === null ? null : Number(row.fps),
    version_number: Number(row.version_number)
  };
  try {
    if (!candidate || !Number.isSafeInteger(candidate.id) || candidate.id <= 0 ||
      candidate.project_id !== project || candidate.source_asset_id !== original ||
      candidate.asset_role !== "edited" || candidate.mime_type !== "video/mp4" ||
      !Number.isSafeInteger(candidate.version_number) || candidate.version_number <= 0) throw new Error("invalid");
    validateEditedKey(candidate.storage_key, project);
    validateEditedMetadata(candidate);
  } catch {
    throw Object.assign(new Error("Final highlight not found."), { statusCode: 404 });
  }
  return candidate;
}

function safeFinalAsset(asset) {
  return {
    id: asset.id,
    version_number: asset.version_number,
    file_size: asset.file_size,
    duration_seconds: asset.duration_seconds,
    width: asset.width,
    height: asset.height,
    fps: asset.fps,
    video_codec: asset.video_codec,
    audio_codec: asset.audio_codec,
    created_at: asset.created_at
  };
}

function finalHighlightDownloadName(projectId, versionNumber) {
  const project = validateVideoProjectId(projectId);
  const version = validateVideoProjectId(versionNumber, "highlight version");
  return `partyshop-highlight-project-${project}-v${version}.mp4`;
}

function approvalObjectId(projectId, editedAssetId, bookingId, customerId) {
  const digest = createHash("sha256")
    .update(`${projectId}:${editedAssetId}:${bookingId}:${customerId}`, "utf8")
    .digest()
    .subarray(0, 16);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = digest.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function finalHighlightCustomerMediaKey(asset, booking) {
  const id = approvalObjectId(asset.project_id, asset.id, booking.id, booking.customer_id);
  const name = finalHighlightDownloadName(asset.project_id, asset.version_number);
  return `${customerMediaPrefix(booking.customer_id, booking.id)}videos/${id}-${name}`;
}

function encodedCopySource(bucketName, storageKey) {
  return [bucketName, ...String(storageKey).split("/")]
    .map(value => encodeURIComponent(value))
    .join("/");
}

function safeApprovalBooking(booking) {
  if (!booking) return null;
  return {
    id: booking.id,
    booking_code: booking.booking_code,
    event_type: booking.event_type,
    event_date: booking.event_date
  };
}

function approvalMetadata(asset, booking) {
  return {
    partyshopprojectid: String(asset.project_id),
    partyshopeditedassetid: String(asset.id),
    partyshopversion: String(asset.version_number),
    partyshopbookingid: String(booking.id)
  };
}

function isMissingObject(error) {
  return Number(error?.$metadata?.httpStatusCode) === 404 ||
    ["NotFound", "NoSuchKey"].includes(error?.name) ||
    ["NotFound", "NoSuchKey"].includes(error?.Code);
}

function createVideoFinalHighlightService({
  query = dbQuery,
  getClient = getB2Client,
  getBucket = getB2BucketName,
  edited
} = {}) {
  const verifier = edited || createVideoEditedStorage({ getClient, getBucket });

  async function loadApprovalBooking(bookingId) {
    if (bookingId === null || bookingId === undefined) return null;
    const rows = await query(`SELECT b.id, b.booking_code, b.customer_id, b.event_type,
        DATE_FORMAT(b.event_date, '%Y-%m-%d') AS event_date
      FROM bookings b
      WHERE b.id = ? AND b.customer_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM booking_service_selections bss WHERE bss.booking_id = b.id)
      LIMIT 1`, [bookingId]);
    const row = rows[0];
    const id = Number(row?.id);
    const customerId = Number(row?.customer_id);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(customerId) || customerId <= 0) return null;
    return {
      id,
      customer_id: customerId,
      booking_code: String(row.booking_code || "").trim() || `Booking #${id}`,
      event_type: String(row.event_type || "").trim() || "Event",
      event_date: String(row.event_date || "").slice(0, 10)
    };
  }

  async function loadCompletedAsset(project, assetId) {
    const rows = await query(`SELECT ${FINAL_JOIN_COLUMNS}, j.original_asset_id AS completed_original_asset_id
      FROM video_assets a INNER JOIN video_processing_jobs j ON j.edited_asset_id = a.id
      WHERE a.id = ? AND a.project_id = ? AND a.asset_role = 'edited'
        AND j.project_id = a.project_id AND j.original_asset_id = a.source_asset_id
        AND j.status = 'probe_completed' AND j.current_stage = 'edited_video_ready'
      ORDER BY j.id DESC LIMIT 1`, [assetId, project]);
    return validateFinalEditedAsset(rows[0], project, rows[0]?.completed_original_asset_id);
  }

  async function inspectApproval(asset, booking, { signal } = {}) {
    const client = getClient();
    const bucketName = getBucket();
    const key = finalHighlightCustomerMediaKey(asset, booking);
    try {
      const head = await client.send(new HeadObjectCommand({ Bucket: bucketName, Key: key }), { abortSignal: signal });
      const metadata = Object.fromEntries(Object.entries(head.Metadata || {})
        .map(([name, value]) => [String(name).toLowerCase(), String(value)]));
      const expected = approvalMetadata(asset, booking);
      const matches = Number(head.ContentLength) === Number(asset.file_size) &&
        String(head.ContentType || "").split(";")[0].trim().toLowerCase() === "video/mp4" &&
        Object.entries(expected).every(([name, value]) => metadata[name] === value);
      return { state: matches ? "approved" : "conflict", key };
    } catch (error) {
      if (isMissingObject(error)) return { state: "missing", key };
      throw error;
    }
  }

  async function current(projectId, originalAssetId, { signal } = {}) {
    const project = validateVideoProjectId(projectId);
    const original = validateVideoProjectId(originalAssetId, "original asset ID");
    const projectRecord = await getVideoProject(project, { query });
    const originals = await query(`SELECT id FROM video_assets
      WHERE id = ? AND project_id = ? AND asset_role = 'original' LIMIT 1`, [original, project]);
    if (!originals.length) throw Object.assign(new Error("Original video asset not found for this project."), { statusCode: 404 });
    const jobs = await query(`SELECT id, edited_asset_id FROM video_processing_jobs
      WHERE project_id = ? AND original_asset_id = ? AND status = 'probe_completed'
        AND current_stage = 'edited_video_ready' AND edited_asset_id IS NOT NULL
      ORDER BY id DESC LIMIT 1`, [project, original]);
    if (!jobs.length) return { ready: false };
    const rows = await query(`SELECT ${FINAL_ASSET_COLUMNS} FROM video_assets
      WHERE id = ? AND project_id = ? AND asset_role = 'edited' LIMIT 1`, [jobs[0].edited_asset_id, project]);
    let asset;
    try { asset = validateFinalEditedAsset(rows[0], project, original); }
    catch { return { ready: false, unavailable: true, message: FINAL_UNAVAILABLE_MESSAGE }; }
    let available;
    try { available = await verifier.verify(asset, { signal }); }
    catch { throw Object.assign(new Error(FINAL_UNAVAILABLE_MESSAGE), { statusCode: 502 }); }
    if (!available) return { ready: false, unavailable: true, message: FINAL_UNAVAILABLE_MESSAGE };
    const booking = await loadApprovalBooking(projectRecord.booking_id);
    let approval = { available: false, approved: false, customer_media_available: false };
    if (booking) {
      try {
        const inspected = await inspectApproval(asset, booking, { signal });
        approval = {
          available: true,
          approved: inspected.state === "approved",
          customer_media_available: inspected.state === "approved",
          ...(inspected.state === "conflict" ? { conflict: true } : {})
        };
      } catch {
        approval = { available: true, approved: false, customer_media_available: false, status_unavailable: true };
      }
    }
    return { ready: true, asset: safeFinalAsset(asset), booking: safeApprovalBooking(booking), approval };
  }

  async function open(projectId, editedAssetId, rangeHeader) {
    const project = validateVideoProjectId(projectId);
    const assetId = validateVideoProjectId(editedAssetId, "edited asset ID");
    await getVideoProject(project, { query });
    const asset = await loadCompletedAsset(project, assetId);
    const content = await openPrivateVideoObject(asset, rangeHeader, {
      getClient, getBucket,
      missingMessage: FINAL_UNAVAILABLE_MESSAGE,
      unavailableMessage: FINAL_UNAVAILABLE_MESSAGE
    });
    return { ...content, asset: safeFinalAsset(asset) };
  }

  async function approve(projectId, editedAssetId, { signal } = {}) {
    const project = validateVideoProjectId(projectId);
    const assetId = validateVideoProjectId(editedAssetId, "edited asset ID");
    const projectRecord = await getVideoProject(project, { query });
    if (projectRecord.booking_id === null || projectRecord.booking_id === undefined) {
      throw Object.assign(new Error("Only a valid Booking-linked project can be approved for Customer Media."), { statusCode: 422 });
    }
    const booking = await loadApprovalBooking(projectRecord.booking_id);
    if (!booking) {
      throw Object.assign(new Error("The linked Booking is no longer eligible for Customer Media."), { statusCode: 409 });
    }
    const asset = await loadCompletedAsset(project, assetId);
    let available;
    try { available = await verifier.verify(asset, { signal }); }
    catch { throw Object.assign(new Error(FINAL_UNAVAILABLE_MESSAGE), { statusCode: 502 }); }
    if (!available) throw Object.assign(new Error(FINAL_UNAVAILABLE_MESSAGE), { statusCode: 404 });

    let existing;
    try { existing = await inspectApproval(asset, booking, { signal }); }
    catch { throw Object.assign(new Error(APPROVAL_UNAVAILABLE_MESSAGE), { statusCode: 502 }); }
    if (existing.state === "approved") {
      return { asset: safeFinalAsset(asset), booking: safeApprovalBooking(booking), already_approved: true };
    }
    if (existing.state === "conflict") {
      throw Object.assign(new Error("Customer Media contains a conflicting file for this highlight version."), { statusCode: 409 });
    }

    const client = getClient();
    const bucketName = getBucket();
    try {
      await client.send(new CopyObjectCommand({
        Bucket: bucketName,
        Key: existing.key,
        CopySource: encodedCopySource(bucketName, asset.storage_key),
        ContentType: "video/mp4",
        MetadataDirective: "REPLACE",
        Metadata: approvalMetadata(asset, booking)
      }), { abortSignal: signal });
      const verified = await inspectApproval(asset, booking, { signal });
      if (verified.state !== "approved") throw new Error("approval verification failed");
    } catch (error) {
      if (error?.statusCode === 409) throw error;
      throw Object.assign(new Error(APPROVAL_UNAVAILABLE_MESSAGE), { statusCode: 502 });
    }
    return { asset: safeFinalAsset(asset), booking: safeApprovalBooking(booking), already_approved: false };
  }

  return { approve, current, open };
}

module.exports = {
  FINAL_UNAVAILABLE_MESSAGE,
  APPROVAL_UNAVAILABLE_MESSAGE,
  approvalObjectId,
  createVideoFinalHighlightService,
  encodedCopySource,
  finalHighlightCustomerMediaKey,
  finalHighlightDownloadName,
  safeFinalAsset,
  validateFinalEditedAsset
};
