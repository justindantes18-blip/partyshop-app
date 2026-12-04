const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const express = require("express");
const { Readable } = require("node:stream");
const {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand
} = require("@aws-sdk/client-s3");

const dbPath = require.resolve("../db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: { query(_sql, _params, callback) { callback(null, []); } }
};

const {
  ARCHIVE_MAX_BYTES,
  VIDEO_MAX_BYTES,
  confirmMediaUpload,
  createPresignedMediaUpload,
  hasSupportedZipSignature,
  validateMediaUploadRequest
} = require("../src/services/media/direct-media-upload");
const {
  deleteCustomerMediaObject,
  openCustomerMediaArchive,
  parseCustomerMediaObject,
  signCustomerMediaObject
} = require("../src/services/media/customer-media-gallery");
const { createCustomerMediaRoutes } = require("../src/routes/media/customer-media-routes");
const { applyGlobalSecurityHeaders } = require("../src/middleware/security");
const adminMedia = require("../public/js/admin/features/ops-customer-media");
const { BACKOFFICE_ROLES, VALID_ACCOUNT_ROLES } = require("../src/config/roles");

const UUID = "550e8400-e29b-41d4-a716-446655440000";
const TOKEN = "550e8400-e29b-41d4-a716-446655440001";
const KEY = `customers/27/events/41/archives/${UUID}-event-originals.zip`;

test("ZIP validation normalizes common browser MIME values and rejects other archive formats", () => {
  assert.equal(ARCHIVE_MAX_BYTES, VIDEO_MAX_BYTES);
  for (const contentType of ["application/zip", "application/x-zip-compressed", ""]) {
    const result = validateMediaUploadRequest({
      customerId: 27, bookingId: 41, fileName: "event-originals.zip",
      contentType, fileSize: ARCHIVE_MAX_BYTES
    });
    assert.equal(result.folder, "archives");
    assert.equal(result.contentType, "application/zip");
    assert.equal(result.fileSize, 5 * 1024 ** 3);
  }
  for (const [fileName, contentType] of [
    ["files.rar", "application/rar"],
    ["files.7z", "application/x-7z-compressed"],
    ["files.exe", "application/octet-stream"],
    ["fake.zip", "application/octet-stream"]
  ]) {
    assert.throws(() => validateMediaUploadRequest({
      customerId: 27, bookingId: 41, fileName, contentType, fileSize: 10
    }), error => error.statusCode === 415);
  }
});

test("photographers remain staff and no photographer role is introduced", () => {
  assert.deepEqual([...BACKOFFICE_ROLES].sort(), ["admin", "owner", "staff"]);
  assert.deepEqual([...VALID_ACCOUNT_ROLES].sort(), ["admin", "customer", "owner", "staff"]);
  assert.equal(VALID_ACCOUNT_ROLES.has("photographer"), false);
});

test("ZIP upload remains a direct private PUT with a server key and bounded signature verification", async () => {
  let putCommand;
  const commands = [];
  const client = { async send(command) {
    commands.push(command);
    if (command instanceof HeadObjectCommand) {
      return { ContentType: "application/zip", ContentLength: 100, VersionId: "version-1" };
    }
    if (command instanceof GetObjectCommand) {
      assert.equal(command.input.Range, "bytes=0-3");
      return { Body: Readable.from([Buffer.from([0x50, 0x4b, 0x03, 0x04])]) };
    }
    throw new Error("unexpected B2 command");
  } };
  const issued = await createPresignedMediaUpload({
    customerId: 27, bookingId: 41, fileName: "event-originals.zip",
    contentType: "application/x-zip-compressed", fileSize: 100
  }, {
    actorId: 9, client, bucketName: "private",
    createId: () => UUID, createToken: () => TOKEN,
    presign: async (_client, command) => { putCommand = command; return "https://private.example/signed-put"; }
  });
  assert.ok(putCommand instanceof PutObjectCommand);
  assert.deepEqual(putCommand.input, { Bucket: "private", Key: KEY, ContentType: "application/zip" });
  assert.deepEqual(issued, {
    uploadUrl: "https://private.example/signed-put",
    confirmationToken: TOKEN,
    contentType: "application/zip",
    expiresIn: 900
  });
  assert.equal(Object.hasOwn(issued, "key"), false);
  const confirmed = await confirmMediaUpload({
    customerId: 27, bookingId: 41, confirmationToken: TOKEN
  }, { actorId: 9, client, bucketName: "private" });
  assert.deepEqual(confirmed, { contentType: "application/zip", size: 100 });
  assert.equal(commands.some(command => command instanceof DeleteObjectCommand), false);
});

test("invalid ZIP signatures are rejected, cleaned up, and never confirmed as media", async () => {
  let deleted;
  const client = { async send(command) {
    if (command instanceof HeadObjectCommand) {
      return { ContentType: "application/zip", ContentLength: 100, VersionId: "bad-version" };
    }
    if (command instanceof GetObjectCommand) return { Body: Readable.from([Buffer.from("NOPE")]) };
    if (command instanceof DeleteObjectCommand) { deleted = command.input; return {}; }
    throw new Error("unexpected B2 command");
  } };
  const issued = await createPresignedMediaUpload({
    customerId: 27, bookingId: 41, fileName: "fake.zip", contentType: "", fileSize: 100
  }, {
    actorId: 9, client, bucketName: "private", createId: () => UUID, createToken: () => TOKEN,
    presign: async () => "https://private.example/signed-put"
  });
  await assert.rejects(confirmMediaUpload({
    customerId: 27, bookingId: 41, confirmationToken: issued.confirmationToken
  }, { actorId: 9, client, bucketName: "private" }), error =>
    error.code === "MEDIA_ZIP_SIGNATURE_INVALID" && error.statusCode === 415);
  assert.deepEqual(deleted, {
    Bucket: "private",
    Key: `customers/27/events/41/archives/${UUID}-fake.zip`,
    VersionId: "bad-version"
  });
  await assert.rejects(confirmMediaUpload({
    customerId: 27, bookingId: 41, confirmationToken: TOKEN
  }, { actorId: 9, client, bucketName: "private" }), error => error.code === "MEDIA_UPLOAD_INTENT_UNKNOWN");
  assert.equal(hasSupportedZipSignature(Buffer.from([0x50, 0x4b, 0x05, 0x06])), true);
  assert.equal(hasSupportedZipSignature(Buffer.from([0x50, 0x4b, 0x07, 0x08])), false);
});

test("archives are opaque catalog items with no preview URL and stream privately as attachments", async () => {
  const archiveImplementation = [
    "src/services/media/direct-media-upload.js",
    "src/services/media/customer-media-gallery.js",
    "src/routes/media/customer-media-routes.js"
  ].map(file => fs.readFileSync(path.join(__dirname, "..", file), "utf8")).join("\n");
  assert.doesNotMatch(archiveImplementation, /\b(?:unzip|adm-zip|extract-zip|jszip|decompress)\b/i);
  assert.doesNotMatch(archiveImplementation, /node:child_process|require\(["']child_process["']\)/);

  const media = parseCustomerMediaObject({
    Key: KEY, Size: 100, LastModified: new Date("2026-09-07T06:30:00Z")
  }, { customerId: 27, bookingId: 41 });
  assert.equal(media.type, "archive");
  assert.notEqual(media.type, "photo");
  assert.notEqual(media.type, "video");
  let presigned = false;
  const listed = await signCustomerMediaObject(media, {
    presign: async () => { presigned = true; }
  });
  assert.equal(presigned, false);
  assert.equal(Object.hasOwn(listed, "viewUrl"), false);
  assert.equal(Object.hasOwn(listed, "key"), false);

  const archive = await openCustomerMediaArchive(media, {
    bucketName: "private",
    client: { async send(command) {
      assert.ok(command instanceof GetObjectCommand);
      assert.equal(command.input.Key, KEY);
      return { Body: Readable.from([Buffer.alloc(100)]), ContentType: "application/zip", ContentLength: 100 };
    } }
  });
  assert.equal(archive.name, "event-originals.zip");
  assert.equal(typeof archive.body.pipe, "function");
});

test("authorized customer archive route streams ZIP while unauthorized ownership stops before B2", async t => {
  let opened = 0;
  const app = express();
  app.use(applyGlobalSecurityHeaders);
  app.use("/api", createCustomerMediaRoutes({
    authorize(req, res, next) {
      const customerId = Number(req.get("x-customer"));
      if (![27, 28].includes(customerId)) return res.status(401).json({ message: "Authentication required." });
      req.authUser = { id: customerId, role: "customer" };
      next();
    },
    loadBookings: async (customerId, bookingIds) =>
      customerId === 27 && bookingIds.includes(41) ? [{ bookingId: 41 }] : [],
    findMedia: async ({ mediaId }) => mediaId === "abcdefghijklmnopqrstuvwx"
      ? { id: mediaId, type: "archive", name: "event-originals.zip", key: KEY, contentType: "application/zip", size: 4 }
      : null,
    openArchive: async () => {
      opened += 1;
      return { body: Readable.from([Buffer.from("PK!!")]), name: "event-originals.zip", size: 4 };
    }
  }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const url = `http://127.0.0.1:${server.address().port}/api/customer/media/41/abcdefghijklmnopqrstuvwx/archive`;
  assert.equal((await fetch(url)).status, 401);
  assert.equal(opened, 0);
  assert.equal((await fetch(url, { headers: { "x-customer": "28" } })).status, 404);
  assert.equal(opened, 0);
  const response = await fetch(url, { headers: { "x-customer": "27" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/zip");
  assert.equal(response.headers.get("content-disposition"), 'attachment; filename="event-originals.zip"');
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("cache-control"), /private/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from("PK!!"));
  assert.equal(opened, 1);
});

test("archive deletion permanently removes only the authoritative archive key", async () => {
  const otherKey = `customers/27/events/41/archives/${UUID}-other.zip`;
  const deleted = [];
  let lists = 0;
  const result = await deleteCustomerMediaObject({
    customerId: 27, bookingId: 41, mediaId: "abcdefghijklmnopqrstuvwx"
  }, {
    listMedia: async () => [{
      id: "abcdefghijklmnopqrstuvwx", type: "archive", name: "event-originals.zip", key: KEY
    }],
    bucketName: "private",
    client: { async send(command) {
      if (command instanceof ListObjectVersionsCommand) {
        lists += 1;
        return lists === 1
          ? { Versions: [{ Key: KEY, VersionId: "v1" }, { Key: otherKey, VersionId: "other" }], DeleteMarkers: [] }
          : { Versions: [], DeleteMarkers: [] };
      }
      if (command instanceof DeleteObjectCommand) { deleted.push(command.input); return {}; }
      throw new Error("unexpected B2 command");
    } }
  });
  assert.equal(result.media.type, "archive");
  assert.deepEqual(deleted, [{ Bucket: "private", Key: KEY, VersionId: "v1" }]);
});

test("back-office archive cards expose Delete without View or Download; customer cards expose Download", () => {
  const elements = {
    "#customerMediaUploaded": { innerHTML: "" },
    "#customerMediaUploadedCounts": { textContent: "" }
  };
  global.$ = selector => elements[selector] || null;
  global.formatCount = value => String(value);
  global.esc = value => String(value);
  global.formatDateTime = value => String(value);
  adminMedia.customerMediaState.selectedBookingId = 41;
  adminMedia.customerMediaState.uploadedMedia = [{
    id: "abcdefghijklmnopqrstuvwx", type: "archive", name: "event-originals.zip",
    size: 100, modifiedAt: "2026-09-07T06:30:00Z"
  }];
  adminMedia.renderCustomerMediaUploaded();
  const markup = elements["#customerMediaUploaded"].innerHTML;
  assert.match(markup, />Archives</);
  assert.match(markup, /data-customer-media-delete/);
  assert.doesNotMatch(markup, /data-customer-media-view|>View<|>Download</);
  const customerSource = fs.readFileSync(path.join(__dirname, "..", "public/js/customer/features/media-gallery.js"), "utf8");
  const archiveTemplate = customerSource.match(/\$\{archives\.length \? `[\s\S]*?` : ""\}/)?.[0] || "";
  assert.match(archiveTemplate, />Archives</);
  assert.match(archiveTemplate, />Download</);
  assert.doesNotMatch(archiveTemplate, />Delete</);
  delete global.$;
  delete global.formatCount;
  delete global.esc;
  delete global.formatDateTime;
});
