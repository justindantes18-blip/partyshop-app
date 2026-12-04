const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const dbPath = require.resolve("../db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: { query(_sql, _params, callback) { callback(null, []); } }
};

const {
  DeleteObjectCommand,
  GetBucketCorsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  PutBucketCorsCommand,
  PutObjectCommand
} = require("@aws-sdk/client-s3");

const {
  deleteCustomerMediaObject,
  permanentlyDeleteCustomerMediaKey
} = require("../src/services/media/customer-media-gallery");

const {
  cleanupMediaVersions,
  groupCustomerMediaVersions
} = require("../scripts/b2-cleanup-media-versions");

const {
  ARCHIVE_MAX_BYTES,
  MEDIA_UPLOAD_EXPIRY_SECONDS,
  PHOTO_MAX_BYTES,
  VIDEO_MAX_BYTES,
  confirmMediaUpload,
  createPresignedMediaUpload,
  sanitizeMediaFileName,
  validateConfirmationToken,
  validateMediaUploadRequest
} = require("../src/services/media/direct-media-upload");

const {
  createMediaContextAuthorizer,
  createMediaUploaderAuthorizer,
  createMediaUploadRoutes
} = require("../src/routes/media/media-upload-routes");

const {
  CUSTOMER_MEDIA_BATCH_LIMIT,
  CUSTOMER_MEDIA_PHOTO_MAX_BYTES,
  CUSTOMER_MEDIA_VIDEO_MAX_BYTES,
  addCustomerMediaFiles,
  clearCustomerMediaFiles,
  customerMediaFileIdentity,
  customerMediaState,
  isCustomerMediaServiceBooking,
  removeCustomerMediaFile,
  submitCustomerMediaUpload,
  validateCustomerMediaFile
} = require(
  "../public/js/admin/features/ops-customer-media"
);

const {
  DEVELOPMENT_CORS_RULE,
  DEVELOPMENT_ORIGIN,
  applyDevelopmentBucketCors,
  hasDevelopmentUploadRule,
  readBucketCors,
  rulesWithDevelopmentUpload
} = require("../scripts/b2-cors");

const TEST_UUID =
  "550e8400-e29b-41d4-a716-446655440000";

function responseRecorder() {
  return {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    }
  };
}

test("media validation enforces allowed types and configurable photo/video limits", () => {
  const photo = validateMediaUploadRequest({
    customerId: 27,
    bookingId: 41,
    fileName: "party.jpg",
    contentType: "image/jpeg",
    fileSize: PHOTO_MAX_BYTES
  });
  assert.equal(photo.folder, "photos");
  assert.equal(photo.fileSize, 25 * 1024 * 1024);

  const video = validateMediaUploadRequest({
    customerId: 27,
    bookingId: "41",
    fileName: "party.mp4",
    contentType: "video/mp4",
    fileSize: VIDEO_MAX_BYTES
  });
  assert.equal(video.folder, "videos");
  assert.equal(video.fileSize, 5 * 1024 * 1024 * 1024);

  assert.throws(
    () => validateMediaUploadRequest({
      customerId: 27,
      bookingId: 41,
      fileName: "party.gif",
      contentType: "image/gif",
      fileSize: 100
    }),
    error => error.statusCode === 415
  );
  assert.throws(
    () => validateMediaUploadRequest({
      customerId: 27,
      bookingId: 41,
      fileName: "party.jpg",
      contentType: "image/jpeg",
      fileSize: PHOTO_MAX_BYTES + 1
    }),
    error => error.statusCode === 413
  );
  assert.throws(
    () => validateMediaUploadRequest({
      customerId: 27,
      bookingId: 41,
      fileName: "party.exe",
      contentType: "image/jpeg",
      fileSize: 100
    }),
    error => error.code === "MEDIA_FILE_EXTENSION_INVALID"
  );
});

test("storage names remove traversal and unsafe path characters", () => {
  const safeName = sanitizeMediaFileName(
    "../../..\\My Event (Final) #1.JPG",
    new Set(["jpg", "jpeg"])
  );
  assert.equal(safeName, "My-Event-Final-1.jpg");
  assert.doesNotMatch(safeName, /\.\.|[\\/]/);
});

test("presigning creates a 15-minute customer-first PUT and confirmation verifies HEAD metadata", async () => {
  const client = {
    async send(command) {
      assert.ok(command instanceof HeadObjectCommand);
      assert.equal(command.input.Bucket, "private-test-bucket");
      return {
        ContentType: "image/jpeg",
        ContentLength: 7345280
      };
    }
  };
  let signedCommand = null;
  let signedOptions = null;
  const issued = await createPresignedMediaUpload(
    {
      customerId: 27,
      bookingId: 41,
      fileName: "IMG_001.jpg",
      contentType: "image/jpeg",
      fileSize: 7345280
    },
    {
      actorId: 9,
      client,
      bucketName: "private-test-bucket",
      createId: () => TEST_UUID,
      createToken: () => TEST_UUID,
      now: 1000,
      presign: async (_client, command, options) => {
        signedCommand = command;
        signedOptions = options;
        return "https://temporary-upload.example/signed";
      }
    }
  );

  assert.ok(signedCommand instanceof PutObjectCommand);
  assert.equal(signedCommand.input.ContentType, "image/jpeg");
  assert.equal(signedOptions.expiresIn, 900);
  assert.equal(issued.expiresIn, MEDIA_UPLOAD_EXPIRY_SECONDS);
  assert.equal(issued.confirmationToken, TEST_UUID);
  assert.equal(Object.hasOwn(issued, "key"), false);
  assert.equal(signedCommand.input.Key, `customers/27/events/41/photos/${TEST_UUID}-IMG_001.jpg`);

  const confirmed = await confirmMediaUpload(
    {
      customerId: 27,
      bookingId: 41,
      confirmationToken: issued.confirmationToken
    },
    {
      actorId: 9,
      client,
      bucketName: "private-test-bucket",
      now: 2000
    }
  );
  assert.deepEqual(confirmed, {
    contentType: "image/jpeg",
    size: 7345280
  });
});

test("opaque confirmation rejects another Booking, invalid tokens, and a different actor", async () => {
  const issued = await createPresignedMediaUpload(
    {
      customerId: 27,
      bookingId: 123,
      fileName: "event.mp4",
      contentType: "video/mp4",
      fileSize: 1024
    },
    {
      actorId: 7,
      client: {},
      bucketName: "private-test-bucket",
      createId: () =>
        "7d444840-9dc0-11d1-b245-5ffdce74fad2",
      createToken: () => TEST_UUID,
      now: 5000,
      presign: async () => "https://temporary-upload.example/signed"
    }
  );

  assert.throws(
    () => validateConfirmationToken(
      27,
      123,
      "../../secret"
    ),
    error => error.code === "MEDIA_UPLOAD_INTENT_UNKNOWN"
  );
  for (const request of [
    { customerId: 27, bookingId: 124, confirmationToken: issued.confirmationToken },
    { customerId: 28, bookingId: 123, confirmationToken: issued.confirmationToken }
  ]) {
    await assert.rejects(confirmMediaUpload(request, {
      actorId: 7, client: { send: async () => ({}) }, bucketName: "private-test-bucket", now: 6000
    }), error => error.code === "MEDIA_UPLOAD_INTENT_FORBIDDEN");
  }
  await assert.rejects(
    confirmMediaUpload(
      { customerId: 27, bookingId: 123, confirmationToken: issued.confirmationToken },
      {
        actorId: 8,
        client: { send: async () => ({}) },
        bucketName: "private-test-bucket",
        now: 6000
      }
    ),
    error => error.code === "MEDIA_UPLOAD_INTENT_FORBIDDEN"
  );
});

test("server-side media deletion removes every exact VersionId and delete marker, then verifies absence", async () => {
  const key =
    `customers/27/events/41/photos/${TEST_UUID}-party.jpg`;
  const similarKey =
    `customers/27/events/41/photos/${TEST_UUID}-party-copy.jpg`;
  const sent = [];
  let versionListCount = 0;
  const result = await deleteCustomerMediaObject({
    customerId: 27,
    bookingId: 41,
    mediaId: "abcdefghijklmnopqrstuvwx"
  }, {
    bucketName: "private-test-bucket",
    listMedia: async request => {
      assert.deepEqual(request, {
        customerId: 27,
        bookingId: 41
      });
      return [{
        id: "abcdefghijklmnopqrstuvwx",
        name: "party.jpg",
        type: "photo",
        key
      }];
    },
    client: {
      async send(command) {
        sent.push(command);

        if (command instanceof ListObjectVersionsCommand) {
          versionListCount += 1;
          assert.equal(command.input.Prefix, key);
          return versionListCount === 1
            ? {
                Versions: [
                  { Key: key, VersionId: "version-2" },
                  { Key: key, VersionId: "version-1" },
                  { Key: similarKey, VersionId: "similar-version" }
                ],
                DeleteMarkers: [
                  { Key: key, VersionId: "marker-1" },
                  { Key: similarKey, VersionId: "similar-marker" }
                ]
              }
            : { Versions: [], DeleteMarkers: [] };
        }

        return {};
      }
    }
  });

  const deleteCommands = sent.filter(
    command => command instanceof DeleteObjectCommand
  );
  assert.equal(versionListCount, 2);
  assert.equal(deleteCommands.length, 3);
  assert.deepEqual(
    deleteCommands.map(command => command.input),
    [
      {
        Bucket: "private-test-bucket",
        Key: key,
        VersionId: "version-2"
      },
      {
        Bucket: "private-test-bucket",
        Key: key,
        VersionId: "version-1"
      },
      {
        Bucket: "private-test-bucket",
        Key: key,
        VersionId: "marker-1"
      }
    ]
  );
  assert.deepEqual(result, {
    deleted: true,
    alreadyMissing: false,
    deletedVersions: 2,
    deletedMarkers: 1,
    media: {
      id: "abcdefghijklmnopqrstuvwx",
      name: "party.jpg",
      type: "photo"
    }
  });
});

test("missing uploaded media is a safe idempotent delete without a B2 delete request", async () => {
  let deleteSent = false;
  const result = await deleteCustomerMediaObject({
    customerId: 27,
    bookingId: 41,
    mediaId: "abcdefghijklmnopqrstuvwx"
  }, {
    bucketName: "private-test-bucket",
    listMedia: async () => [],
    client: {
      async send() {
        deleteSent = true;
      }
    }
  });

  assert.deepEqual(result, {
    deleted: false,
    alreadyMissing: true,
    deletedVersions: 0,
    deletedMarkers: 0
  });
  assert.equal(deleteSent, false);
});

test("permanent deletion fails safely when B2 verification still finds a version", async () => {
  const key =
    `customers/27/events/41/videos/${TEST_UUID}-party.mp4`;
  let listCount = 0;

  await assert.rejects(
    permanentlyDeleteCustomerMediaKey({
      customerId: 27,
      bookingId: 41,
      key
    }, {
      bucketName: "private-test-bucket",
      client: {
        async send(command) {
          if (command instanceof ListObjectVersionsCommand) {
            listCount += 1;
            return {
              Versions: [{
                Key: key,
                VersionId: listCount === 1 ? "version-1" : "new-version"
              }],
              DeleteMarkers: []
            };
          }
          return {};
        }
      }
    }),
    error =>
      error.code === "B2_PERMANENT_DELETE_VERIFICATION_FAILED" &&
      error.safeClientMessage ===
        "Unable to verify permanent media deletion. Please try again."
  );
});

test("permanent deletion reports missing B2 file-deletion capability without secrets", async () => {
  const key =
    `customers/27/events/41/photos/${TEST_UUID}-party.jpg`;

  await assert.rejects(
    permanentlyDeleteCustomerMediaKey({
      customerId: 27,
      bookingId: 41,
      key
    }, {
      bucketName: "private-test-bucket",
      client: {
        async send(command) {
          if (command instanceof ListObjectVersionsCommand) {
            return {
              Versions: [{ Key: key, VersionId: "version-1" }],
              DeleteMarkers: []
            };
          }
          throw Object.assign(new Error("denied"), {
            name: "AccessDenied",
            $metadata: { httpStatusCode: 403 }
          });
        }
      }
    }),
    error => {
      assert.equal(
        error.code,
        "B2_PERMANENT_DELETE_CAPABILITY_REQUIRED"
      );
      assert.match(error.safeClientMessage, /application key/i);
      assert.doesNotMatch(
        error.safeClientMessage,
        /B2_SECRET|access key id|presigned/i
      );
      return true;
    }
  );
});

test("permanent deletion rejects wrong customer, wrong Booking, and traversal before B2", async () => {
  const validKey =
    `customers/27/events/41/photos/${TEST_UUID}-party.jpg`;
  let b2Called = false;
  const options = {
    bucketName: "private-test-bucket",
    client: {
      async send() {
        b2Called = true;
        return {};
      }
    }
  };
  const attempts = [
    {
      customerId: 28,
      bookingId: 41,
      key: validKey
    },
    {
      customerId: 27,
      bookingId: 42,
      key: validKey
    },
    {
      customerId: 27,
      bookingId: 41,
      key: `customers/27/events/41/photos/../${TEST_UUID}-party.jpg`
    }
  ];

  for (const request of attempts) {
    await assert.rejects(
      permanentlyDeleteCustomerMediaKey(request, options),
      error => error.statusCode === 404
    );
  }
  assert.equal(b2Called, false);
});

test("legacy cleanup selects only latest-delete-marker remnants and skips live objects", async () => {
  const deletedKey =
    `customers/27/events/41/photos/${TEST_UUID}-deleted.jpg`;
  const liveKey =
    `customers/27/events/41/videos/${TEST_UUID}-live.mp4`;
  const state = {
    versions: [
      { Key: deletedKey, VersionId: "old-1", IsLatest: false },
      { Key: liveKey, VersionId: "live-1", IsLatest: true },
      { Key: liveKey, VersionId: "live-old", IsLatest: false }
    ],
    deleteMarkers: [
      { Key: deletedKey, VersionId: "marker-1", IsLatest: true },
      { Key: liveKey, VersionId: "old-marker", IsLatest: false }
    ]
  };
  const grouped = groupCustomerMediaVersions(state, {
    customerId: 27,
    bookingId: 41
  });

  assert.deepEqual(
    grouped.candidates.map(group => group.media.name),
    ["deleted.jpg"]
  );
  assert.deepEqual(
    grouped.live.map(group => group.media.name),
    ["live.mp4"]
  );
  assert.equal(grouped.ambiguous.length, 0);

  let deleteCalled = false;
  const originalLog = console.log;
  console.log = () => {};
  try {
    const dryRun = await cleanupMediaVersions({
      customerId: 27,
      bookingId: 41,
      apply: false,
      listVersions: async () => state,
      permanentlyDelete: async () => {
        deleteCalled = true;
      }
    });
    assert.equal(dryRun.applied, false);
    assert.equal(dryRun.candidateCount, 1);
    assert.equal(dryRun.liveSkipped, 1);
    assert.equal(deleteCalled, false);
  } finally {
    console.log = originalLog;
  }
});

test("legacy cleanup refuses ambiguous latest-version state without deleting", async () => {
  const key =
    `customers/27/events/41/photos/${TEST_UUID}-ambiguous.jpg`;
  let deleteCalled = false;
  const originalLog = console.log;
  console.log = () => {};
  try {
    await assert.rejects(
      cleanupMediaVersions({
        customerId: 27,
        bookingId: 41,
        apply: true,
        listVersions: async () => ({
          versions: [{ Key: key, VersionId: "v1", IsLatest: false }],
          deleteMarkers: []
        }),
        permanentlyDelete: async () => {
          deleteCalled = true;
        }
      }),
      /Manual review is required/
    );
  } finally {
    console.log = originalLog;
  }
  assert.equal(deleteCalled, false);
});

test("legacy cleanup apply deletes only confirmed marker-latest candidates", async () => {
  const key =
    `customers/27/events/41/photos/${TEST_UUID}-deleted.jpg`;
  const requests = [];
  const originalLog = console.log;
  console.log = () => {};
  try {
    const result = await cleanupMediaVersions({
      customerId: 27,
      bookingId: 41,
      apply: true,
      listVersions: async () => ({
        versions: [{
          Key: key,
          VersionId: "old-version",
          IsLatest: false
        }],
        deleteMarkers: [{
          Key: key,
          VersionId: "latest-marker",
          IsLatest: true
        }]
      }),
      permanentlyDelete: async request => {
        requests.push(request);
        return {
          deletedVersions: 1,
          deletedMarkers: 1
        };
      }
    });

    assert.deepEqual(requests, [{
      customerId: 27,
      bookingId: 41,
      key
    }]);
    assert.deepEqual(result, {
      applied: true,
      candidateCount: 1,
      liveSkipped: 0,
      deletedVersions: 1,
      deletedMarkers: 1
    });
  } finally {
    console.log = originalLog;
  }
});

test("admin, staff, and owner pass media authorization while customer and logged-out access are denied", () => {
  const authorize = createMediaUploaderAuthorizer(
    (req, _res, next) => {
      req.authUser = {
        id: 5,
        role: req.testRole
      };
      next();
    }
  );

  for (const role of ["admin", "staff", "owner"]) {
    let nextCalled = false;
    authorize(
      { testRole: role },
      {},
      () => { nextCalled = true; }
    );
    assert.equal(nextCalled, true);
  }

  for (const role of ["customer"]) {
    let nextCalled = false;
    const response = { statusCode: 200, payload: null };
    authorize(
      { testRole: role },
      {
        status(code) {
          response.statusCode = code;
          return this;
        },
        json(payload) {
          response.payload = payload;
          return this;
        }
      },
      () => { nextCalled = true; }
    );
    assert.equal(nextCalled, false);
    assert.equal(response.statusCode, 403);
  }

  let loggedOutNextCalled = false;
  const loggedOutResponse = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json() { return this; }
  };
  createMediaUploaderAuthorizer(
    (_req, res) => res.status(401).json({
      message: "Authentication required."
    })
  )(
    {},
    loggedOutResponse,
    () => { loggedOutNextCalled = true; }
  );
  assert.equal(loggedOutNextCalled, false);
  assert.equal(loggedOutResponse.statusCode, 401);
});

test("B2 CORS diagnostics identify and replace an insufficient development rule", async () => {
  const insufficientRules = [{
    AllowedOrigins: [DEVELOPMENT_ORIGIN],
    AllowedMethods: ["HEAD", "GET"],
    AllowedHeaders: ["authorization", "range"],
    MaxAgeSeconds: 3600
  }];
  assert.equal(
    hasDevelopmentUploadRule(insufficientRules),
    false
  );

  const finalRules = rulesWithDevelopmentUpload([
    ...insufficientRules,
    {
      AllowedOrigins: ["https://admin.example.com"],
      AllowedMethods: ["GET"]
    },
    {
      AllowedOrigins: ["*"],
      AllowedMethods: ["GET"]
    }
  ]);
  assert.equal(hasDevelopmentUploadRule(finalRules), true);
  assert.deepEqual(finalRules.at(-1), DEVELOPMENT_CORS_RULE);
  assert.equal(
    finalRules.some(rule =>
      (rule.AllowedOrigins || []).includes("*")
    ),
    false
  );
  assert.equal(
    finalRules.some(rule =>
      (rule.AllowedOrigins || []).includes("https://admin.example.com")
    ),
    true
  );

  const sent = [];
  const client = {
    async send(command) {
      sent.push(command);
      if (command instanceof PutBucketCorsCommand) return {};
      assert.ok(command instanceof GetBucketCorsCommand);
      return { CORSRules: finalRules };
    }
  };
  const persisted = await applyDevelopmentBucketCors({
    client,
    bucketName: "private-test-bucket",
    currentRules: insufficientRules
  });
  assert.equal(sent.length, 2);
  assert.ok(sent[0] instanceof PutBucketCorsCommand);
  assert.equal(
    sent[0].input.Bucket,
    "private-test-bucket"
  );
  assert.deepEqual(persisted, finalRules);

  const missingRules = await readBucketCors({
    bucketName: "private-test-bucket",
    client: {
      async send() {
        throw Object.assign(new Error("missing"), {
          name: "NoSuchCorsConfiguration",
          $metadata: { httpStatusCode: 404 }
        });
      }
    }
  });
  assert.deepEqual(missingRules, []);
});

test("media context authorization rejects a cross-customer Booking relationship", async () => {
  const authorizeContext = createMediaContextAuthorizer(
    (req, _res, next) => {
      req.bookingAccess = {
        id: Number(req.params.id),
        customer_id: 88
      };
      return next();
    },
    async () => ({ services: [{ service_id: 1 }] })
  );
  const response = { statusCode: 200, payload: null };
  let nextCalled = false;
  await authorizeContext(
    {
      body: { customerId: 27, bookingId: 41 },
      params: {},
      authUser: { id: 9, role: "staff" }
    },
    {
      status(code) {
        response.statusCode = code;
        return this;
      },
      json(payload) {
        response.payload = payload;
        return this;
      }
    },
    () => { nextCalled = true; }
  );
  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 403);
  assert.match(response.payload.message, /does not belong/i);
});

test("media context authorization requires a persisted service selection", async () => {
  const response = { statusCode: 200, payload: null };
  let nextCalled = false;
  const authorizeContext = createMediaContextAuthorizer(
    (req, _res, next) => {
      req.bookingAccess = {
        id: Number(req.params.id),
        customer_id: 27
      };
      return next();
    },
    async () => ({ services: [] })
  );

  await authorizeContext(
    {
      body: { customerId: 27, bookingId: 41 },
      params: {},
      authUser: { id: 9, role: "staff" }
    },
    {
      status(code) {
        response.statusCode = code;
        return this;
      },
      json(payload) {
        response.payload = payload;
        return this;
      }
    },
    () => { nextCalled = true; }
  );

  assert.equal(nextCalled, false);
  assert.equal(response.statusCode, 422);
  assert.match(response.payload.message, /at least one service/i);
});

test("media context authorization accepts route parameters for listing and deletion", async () => {
  let nextCalled = false;
  const authorizeContext = createMediaContextAuthorizer(
    (req, _res, next) => {
      assert.equal(req.params.id, "41");
      req.bookingAccess = {
        id: 41,
        customer_id: 27
      };
      return next();
    },
    async () => ({ services: [{ service_id: 1 }] })
  );

  await authorizeContext({
    body: {},
    params: {
      customerId: "27",
      bookingId: "41",
      mediaId: "abcdefghijklmnopqrstuvwx"
    }
  }, responseRecorder(), () => { nextCalled = true; });

  assert.equal(nextCalled, true);
});

test("Customer Media frontend validation mirrors backend formats and per-file limits", () => {
  assert.equal(CUSTOMER_MEDIA_BATCH_LIMIT, 50);
  assert.equal(CUSTOMER_MEDIA_PHOTO_MAX_BYTES, PHOTO_MAX_BYTES);
  assert.equal(CUSTOMER_MEDIA_VIDEO_MAX_BYTES, VIDEO_MAX_BYTES);
  assert.equal(ARCHIVE_MAX_BYTES, VIDEO_MAX_BYTES);

  for (const file of [
    { name: "one.JPG", type: "image/jpeg", size: 50, lastModified: 1 },
    { name: "two.jpeg", type: "image/jpeg", size: 50, lastModified: 2 },
    { name: "three.png", type: "image/png", size: 50, lastModified: 3 },
    { name: "four.webp", type: "image/webp", size: 50, lastModified: 4 },
    { name: "five.mp4", type: "video/mp4", size: 50, lastModified: 5 },
    { name: "six.mov", type: "video/quicktime", size: 50, lastModified: 6 },
    { name: "originals.zip", type: "application/zip", size: 50, lastModified: 7 },
    { name: "browser.zip", type: "application/x-zip-compressed", size: 50, lastModified: 8 },
    { name: "empty-type.zip", type: "", size: 50, lastModified: 9 }
  ]) {
    assert.equal(validateCustomerMediaFile(file).valid, true);
  }

  for (const file of [
    { name: "notes.pdf", type: "application/pdf", size: 50 },
    { name: "archive.rar", type: "application/rar", size: 50 },
    { name: "archive.7z", type: "application/x-7z-compressed", size: 50 },
    { name: "song.mp3", type: "audio/mpeg", size: 50 },
    { name: "fake.jpg", type: "application/pdf", size: 50 },
    { name: "fake.exe", type: "image/jpeg", size: 50 }
  ]) {
    assert.equal(validateCustomerMediaFile(file).valid, false);
  }

  assert.equal(validateCustomerMediaFile({
    name: "large.png",
    type: "image/png",
    size: PHOTO_MAX_BYTES + 1
  }).valid, false);
  assert.equal(validateCustomerMediaFile({
    name: "large.zip",
    type: "application/zip",
    size: VIDEO_MAX_BYTES + 1
  }).valid, false);
  assert.equal(validateCustomerMediaFile({
    name: "large.mp4",
    type: "video/mp4",
    size: VIDEO_MAX_BYTES + 1
  }).valid, false);
  assert.equal(
    customerMediaFileIdentity({
      name: "same.jpg",
      size: 42,
      lastModified: 99
    }),
    "same.jpg::42::99"
  );
  assert.equal(isCustomerMediaServiceBooking({ booking_service_count: 1 }), true);
  assert.equal(isCustomerMediaServiceBooking({ booking_service_count: "2" }), true);
  assert.equal(isCustomerMediaServiceBooking({ booking_service_count: 0 }), false);
  assert.equal(isCustomerMediaServiceBooking({}), false);
});

test("Customer Media local queue adds, deduplicates, limits, removes, and clears files", () => {
  const elements = {
    "#customerMediaFile": { value: "" },
    "#customerMediaQueueSection": { hidden: true },
    "#customerMediaFileQueue": { innerHTML: "" },
    "#customerMediaUploadButton": { disabled: false },
    "#customerMediaUploadButtonText": { textContent: "" },
    "#customerMediaBrowse": { disabled: false },
    "#customerMediaClearAll": { disabled: false },
    "#customerMediaDropZone": {
      setAttribute(name, value) { this[name] = value; }
    },
    "#customerMediaUploadStatus": {
      textContent: "",
      className: ""
    }
  };
  global.$ = selector => elements[selector] || null;
  global.setText = (id, value) => {
    const element = elements[`#${id}`];
    if (element) element.textContent = String(value);
  };
  global.formatCount = value => String(value);
  global.esc = value => String(value);

  clearCustomerMediaFiles({ announce: false });
  const first = {
    name: "event.mp4",
    type: "video/mp4",
    size: 100,
    lastModified: 10
  };
  addCustomerMediaFiles([
    first,
    { name: "notes.pdf", type: "application/pdf", size: 50 }
  ]);
  assert.equal(customerMediaState.files.length, 1);
  assert.match(elements["#customerMediaUploadStatus"].textContent, /notes\.pdf/);

  addCustomerMediaFiles([first]);
  assert.equal(customerMediaState.files.length, 1);
  assert.match(elements["#customerMediaUploadStatus"].textContent, /already selected/);

  addCustomerMediaFiles(Array.from({ length: 60 }, (_, index) => ({
    name: `event-${index}.mp4`,
    type: "video/mp4",
    size: 100 + index,
    lastModified: 100 + index
  })));
  assert.equal(
    customerMediaState.files.length,
    CUSTOMER_MEDIA_BATCH_LIMIT
  );

  const firstId = customerMediaState.files[0].id;
  removeCustomerMediaFile(firstId);
  assert.equal(customerMediaState.files.length, 49);
  clearCustomerMediaFiles({ announce: false });
  assert.equal(customerMediaState.files.length, 0);
  assert.equal(elements["#customerMediaQueueSection"].hidden, true);

  delete global.$;
  delete global.setText;
  delete global.formatCount;
  delete global.esc;
});

test("Customer Media batch continues after one direct upload fails", async () => {
  const elements = {
    "#customerMediaQueueSection": { hidden: false },
    "#customerMediaFileQueue": { innerHTML: "" },
    "#customerMediaUploadButton": { disabled: false },
    "#customerMediaUploadButtonText": { textContent: "" },
    "#customerMediaBrowse": { disabled: false },
    "#customerMediaClearAll": { disabled: false },
    "#customerMediaDropZone": {
      setAttribute(name, value) { this[name] = value; }
    },
    "#customerMediaUploadStatus": {
      textContent: "",
      className: ""
    }
  };
  global.$ = selector => elements[selector] || null;
  global.setText = (id, value) => {
    const element = elements[`#${id}`];
    if (element) element.textContent = String(value);
  };
  global.formatCount = value => String(value);
  global.esc = value => String(value);
  global.firstValue = (object, keys, fallback = "") => {
    for (const key of keys) {
      if (object?.[key] !== undefined && object?.[key] !== null) {
        return object[key];
      }
    }
    return fallback;
  };
  global.fetchJson = async url => url.endsWith("upload-url")
    ? { uploadUrl: "https://temporary-upload.example/signed", confirmationToken: TEST_UUID, contentType: "video/mp4" }
    : { success: true };
  global.XMLHttpRequest = class FakeUploadRequest {
    constructor() {
      this.status = 0;
      this.listeners = {};
      this.uploadListeners = {};
      this.upload = {
        addEventListener: (name, handler) => {
          this.uploadListeners[name] = handler;
        }
      };
    }
    open() {}
    setRequestHeader() {}
    addEventListener(name, handler) {
      this.listeners[name] = handler;
    }
    send(file) {
      this.uploadListeners.progress?.({
        lengthComputable: true,
        loaded: file.size,
        total: file.size
      });
      this.status = file.name.startsWith("fail") ? 500 : 200;
      this.listeners.load?.();
    }
  };

  customerMediaState.customer = { id: 27 };
  customerMediaState.selectedBookingId = 41;
  customerMediaState.files = [
    {
      id: "success",
      identity: "success",
      file: { name: "success.mp4", type: "video/mp4", size: 100 },
      contentType: "video/mp4",
      extension: "mp4",
      previewUrl: "",
      status: "ready",
      progress: 0,
      error: ""
    },
    {
      id: "failure",
      identity: "failure",
      file: { name: "fail.mp4", type: "video/mp4", size: 100 },
      contentType: "video/mp4",
      extension: "mp4",
      previewUrl: "",
      status: "ready",
      progress: 0,
      error: ""
    }
  ];

  await submitCustomerMediaUpload({ preventDefault() {} });
  assert.equal(customerMediaState.files[0].status, "uploaded");
  assert.equal(customerMediaState.files[1].status, "failed");
  assert.match(
    elements["#customerMediaUploadStatus"].textContent,
    /1 file was verified.*1 file failed/i
  );

  customerMediaState.files = [];
  customerMediaState.customer = null;
  customerMediaState.selectedBookingId = null;
  delete global.$;
  delete global.setText;
  delete global.formatCount;
  delete global.esc;
  delete global.firstValue;
  delete global.fetchJson;
  delete global.XMLHttpRequest;
});

test("media routes return the presign and verified-object response contracts", async () => {
  const router = createMediaUploadRoutes({
    authorize: (req, _res, next) => {
      req.authUser = { id: 9, role: "staff" };
      next();
    },
    createUpload: async () => ({
      uploadUrl: "https://temporary-upload.example/signed",
      confirmationToken: TEST_UUID,
      contentType: "image/jpeg",
      expiresIn: 900
    }),
    confirmUpload: async () => ({
      contentType: "image/jpeg",
      size: 1234
    })
  });

  const invoke = async (routePath, body) => {
    const layer = router.stack.find(
      item => item.route?.path === routePath
    );
    const handler = layer.route.stack.at(-1).handle;
    const response = { statusCode: 200, payload: null };
    await handler(
      { body, authUser: { id: 9, role: "staff" } },
      {
        status(code) {
          response.statusCode = code;
          return this;
        },
        json(payload) {
          response.payload = payload;
          return this;
        }
      }
    );
    return response;
  };

  const permission = await invoke(
    "/media/upload-url",
    { customerId: 27, bookingId: 41 }
  );
  assert.equal(permission.payload.success, true);
  assert.equal(permission.payload.expiresIn, 900);
  assert.equal(permission.payload.confirmationToken, TEST_UUID);
  assert.equal(Object.hasOwn(permission.payload, "key"), false);

  const confirmation = await invoke(
    "/media/confirm-upload",
    { customerId: 27, bookingId: 41, confirmationToken: permission.payload.confirmationToken }
  );
  assert.deepEqual(confirmation.payload, {
    success: true,
    message: "Upload verified",
    contentType: "image/jpeg",
    size: 1234
  });
});

test("back-office media routes list signed previews and audit trusted server-side deletes", async () => {
  const activity = [];
  const router = createMediaUploadRoutes({
    authorize: (_req, _res, next) => next(),
    authorizeContext: (_req, _res, next) => next(),
    listMedia: async request => [{
      ...request,
      id: "abcdefghijklmnopqrstuvwx",
      name: "party.jpg",
      type: "photo",
      size: 321,
      key: "server-only-key"
    }],
    signMedia: async media => media.map(item => ({
      id: item.id,
      name: item.name,
      type: item.type,
      size: item.size,
      viewUrl: "https://temporary.example/view"
    })),
    deleteMedia: async request => {
      assert.deepEqual(request, {
        customerId: 27,
        bookingId: 41,
        mediaId: "abcdefghijklmnopqrstuvwx"
      });
      return {
        deleted: true,
        alreadyMissing: false,
        deletedVersions: 2,
        deletedMarkers: 1,
        media: {
          id: request.mediaId,
          name: "party.jpg",
          type: "photo"
        }
      };
    },
    getActor: () => ({
      id: 9,
      name: "Staff User",
      role: "staff"
    }),
    recordActivity: entry => activity.push(entry)
  });
  const invoke = async (routePath, params) => {
    const layer = router.stack.find(
      item => item.route?.path === routePath
    );
    const response = responseRecorder();
    await layer.route.stack.at(-1).handle({
      params,
      mediaCustomerContext: {
        customerId: 27,
        bookingId: 41
      }
    }, response);
    return response;
  };

  const listed = await invoke(
    "/media/:customerId/:bookingId",
    { customerId: "27", bookingId: "41" }
  );
  assert.equal(listed.payload.photoCount, 1);
  assert.equal(listed.payload.videoCount, 0);
  assert.equal(listed.payload.totalCount, 1);
  assert.equal(Object.hasOwn(listed.payload.photos[0], "key"), false);

  const deleted = await invoke(
    "/media/:customerId/:bookingId/:mediaId",
    {
      customerId: "27",
      bookingId: "41",
      mediaId: "abcdefghijklmnopqrstuvwx"
    }
  );
  assert.equal(deleted.payload.deleted, true);
  assert.equal(deleted.payload.deletedVersions, 2);
  assert.equal(deleted.payload.deletedMarkers, 1);
  assert.equal(activity.length, 1);
  assert.equal(activity[0].module, "customer_media");
  assert.match(
    activity[0].details,
    /2 file version\(s\).*1 delete marker\(s\)/
  );
  assert.match(activity[0].details, /Customer 27, Booking 41 by staff/);
  assert.doesNotMatch(activity[0].details, /server-only-key|https:/);
});

test("the Customer Media module replaces the public test uploader without exposing B2 credentials", () => {
  const root = path.resolve(__dirname, "..");
  const frontend = [
    "public/admin.html",
    "public/js/admin/features/ops-customer-media.js"
  ].map(file => fs.readFileSync(path.join(root, file), "utf8"))
    .join("\n");
  const mediaCss = fs.readFileSync(
    path.join(root, "public/css/customer-media.css"),
    "utf8"
  );

  assert.doesNotMatch(
    frontend,
    /B2_ACCESS_KEY_ID|B2_SECRET_ACCESS_KEY/
  );
  assert.match(frontend, /XMLHttpRequest/);
  assert.match(frontend, /request\.open\("PUT", uploadUrl\)/);
  assert.match(frontend, /\/api\/media\/confirm-upload/);
  assert.equal(
    fs.existsSync(path.join(root, "public/media-upload-test.html")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(root, "public/js/admin/media-upload-test.js")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(root, "public/css/media-upload-test.css")),
    false
  );
  assert.match(frontend, /data-page-target="customer-media"/);
  assert.match(
    frontend,
    /CUSTOMER_MEDIA_ROLES[\s\S]*"staff"[\s\S]*"owner"[\s\S]*"admin"/
  );
  assert.match(frontend, /customerId/);
  assert.match(frontend, /booking_service_count/);
  assert.match(frontend, /customerMediaDropZone/);
  assert.match(frontend, /customerMediaFileQueue/);
  assert.match(frontend, /customerMediaClearAll/);
  assert.match(frontend, /Uploaded Media/);
  assert.match(frontend, /data-customer-media-delete/);
  assert.doesNotMatch(frontend, /customerMediaRefreshUploaded/);
  assert.match(
    frontend,
    /if \(uploaded\) await loadCustomerMediaUploaded\(\)/
  );
  assert.match(
    frontend,
    /await loadCustomerMediaUploaded\(\);[\s\S]*showToast/
  );
  assert.match(
    frontend,
    /uploadedMedia\.filter\([\s\S]*item\.id !== media\.id/
  );
  assert.doesNotMatch(frontend, /DeleteObjectCommand/);
  assert.match(
    fs.readFileSync(
      path.join(root, "src/services/media/customer-media-gallery.js"),
      "utf8"
    ),
    /ListObjectVersionsCommand[\s\S]*DeleteObjectCommand/
  );
  assert.equal(
    fs.existsSync(
      path.join(root, "scripts/b2-cleanup-media-versions.js")
    ),
    true
  );
  assert.equal(
    fs.existsSync(
      path.join(root, "scripts/b2-browser-upload-check.js")
    ),
    false
  );
  assert.equal(
    fs.existsSync(path.join(root, "scripts/b2-cors.js")),
    true
  );
  assert.match(frontend, /type="file"[^>]*multiple/);
  assert.match(frontend, /JPG, JPEG, PNG, WEBP/);
  assert.doesNotMatch(frontend, /Media Collections:/);
  assert.doesNotMatch(frontend, /mediaBookingId/);
  assert.match(
    mediaCss,
    /#page-customer-media\s+\[hidden\]\s*\{[^}]*display:\s*none/s
  );
  assert.doesNotMatch(
    mediaCss,
    /customer-media-drop-zone:focus-visible|customer-media-detail-heading p/
  );
  assert.equal(
    (mediaCss.match(/!important\b/g) || []).length,
    0
  );
  for (const dynamicClass of [
    "is-uploaded",
    "is-failed",
    "is-success",
    "is-error",
    "is-dragging",
    "is-selected"
  ]) {
    assert.match(mediaCss, new RegExp(`\\.${dynamicClass}\\b`));
  }
});

test("the Customer Media page route is server-protected before serving the admin console", () => {
  const {
    pageRoutes
  } = require("../src/routes/system/pages");
  const {
    requireMediaUploader
  } = require("../src/routes/media/media-upload-routes");
  const route = pageRoutes.stack.find(
    layer => layer.route?.path === "/admin/customer-media"
  )?.route;

  assert.ok(route);
  assert.equal(route.methods.get, true);
  assert.equal(route.stack.length, 2);
  assert.equal(route.stack[0].handle, requireMediaUploader);
});
