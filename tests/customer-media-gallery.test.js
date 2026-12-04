const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  GetObjectCommand,
  ListObjectsV2Command
} = require("@aws-sdk/client-s3");

const {
  CUSTOMER_MEDIA_DOWNLOAD_EXPIRY_SECONDS,
  CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS,
  customerMediaPrefix,
  findCustomerMediaObject,
  listCustomerMediaObjects,
  parseCustomerMediaObject,
  signCustomerMediaDownload,
  signCustomerMediaObject
} = require("../src/services/media/customer-media-gallery");

const {
  loadEligibleCustomerMediaBookings
} = require("../src/services/media/customer-media-bookings");

const {
  createCustomerMediaRoutes
} = require("../src/routes/media/customer-media-routes");

const ROOT = path.join(__dirname, "..");
const UUID = "550e8400-e29b-41d4-a716-446655440000";

function source(file) {
  return fs.readFileSync(path.join(ROOT, file), "utf8");
}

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

function routeHandler(router, routePath) {
  const layer = router.stack.find(
    candidate => candidate.route?.path === routePath
  );
  return {
    route: layer.route,
    handler: layer.route.stack.at(-1).handle
  };
}

test("customer media parser accepts generated customer-first photo, video, and archive keys", () => {
  const valid = parseCustomerMediaObject({
    Key: `customers/162/events/1129/photos/${UUID}-FS_BB1.jpg`,
    Size: 468900,
    LastModified: new Date("2026-08-31T10:00:00Z")
  }, { customerId: 162 });

  assert.equal(valid.bookingId, 1129);
  assert.equal(valid.name, "FS_BB1.jpg");
  assert.equal(valid.type, "photo");
  assert.equal(valid.contentType, "image/jpeg");
  assert.equal(valid.size, 468900);
  assert.equal(valid.key.includes("customers/162/"), true);
  assert.equal(valid.id.length, 24);
  const archive = parseCustomerMediaObject({
    Key: `customers/162/events/1129/archives/${UUID}-event-originals.zip`,
    Size: 500,
    LastModified: new Date("2026-08-31T11:00:00Z")
  }, { customerId: 162 });
  assert.equal(archive.type, "archive");
  assert.equal(archive.contentType, "application/zip");

  const rejected = [
    `customers/163/events/1129/photos/${UUID}-other.jpg`,
    `customers/162/events/1129/private/${UUID}-other.jpg`,
    `customers/162/events/1129/photos/${UUID}-other.gif`,
    "customers/162/events/1129/photos/no-uuid.jpg",
    `customers/162/events/1129/photos/${UUID}-unsafe name.jpg`
  ];

  for (const key of rejected) {
    assert.equal(parseCustomerMediaObject({
      Key: key,
      Size: 10,
      LastModified: new Date()
    }, { customerId: 162 }), null);
  }
});

test("B2 listing stays on the authenticated customer prefix and paginates", async () => {
  const commands = [];
  const client = {
    async send(command) {
      commands.push(command);
      assert.ok(command instanceof ListObjectsV2Command);
      assert.equal(
        command.input.Prefix,
        "customers/162/events/"
      );
      assert.equal(command.input.Bucket, "private-bucket");

      if (!command.input.ContinuationToken) {
        return {
          IsTruncated: true,
          NextContinuationToken: "page-2",
          Contents: [{
            Key: `customers/162/events/1129/photos/${UUID}-first.jpg`,
            Size: 100,
            LastModified: new Date("2026-08-30T00:00:00Z")
          }]
        };
      }

      return {
        IsTruncated: false,
        Contents: [
          {
            Key: `customers/162/events/1129/videos/${UUID}-second.mp4`,
            Size: 200,
            LastModified: new Date("2026-08-31T00:00:00Z")
          },
          {
            Key: `customers/999/events/1129/photos/${UUID}-foreign.jpg`,
            Size: 300,
            LastModified: new Date()
          }
        ]
      };
    }
  };

  const media = await listCustomerMediaObjects(
    { customerId: 162 },
    { client, bucketName: "private-bucket" }
  );

  assert.equal(commands.length, 2);
  assert.equal(commands[1].input.ContinuationToken, "page-2");
  assert.deepEqual(media.map(item => item.name), [
    "second.mp4",
    "first.jpg"
  ]);
  assert.equal(
    customerMediaPrefix(162, 1129),
    "customers/162/events/1129/"
  );
});

test("temporary customer view URLs use a private GET command for ten minutes and hide raw keys", async () => {
  let signedCommand;
  let signedOptions;
  const media = {
    id: "safe-media-id",
    name: "FS_BB1.jpg",
    type: "photo",
    contentType: "image/jpeg",
    size: 468900,
    modifiedAt: "2026-08-31T10:00:00.000Z",
    key: `customers/162/events/1129/photos/${UUID}-FS_BB1.jpg`
  };

  const result = await signCustomerMediaObject(media, {
    client: {},
    bucketName: "private-bucket",
    presign: async (_client, command, options) => {
      signedCommand = command;
      signedOptions = options;
      return "https://temporary.example/signed-get";
    }
  });

  assert.ok(signedCommand instanceof GetObjectCommand);
  assert.equal(signedCommand.input.Bucket, "private-bucket");
  assert.equal(signedCommand.input.Key, media.key);
  assert.equal(signedOptions.expiresIn, 600);
  assert.equal(
    CUSTOMER_MEDIA_VIEW_EXPIRY_SECONDS,
    600
  );
  assert.deepEqual(result, {
    id: "safe-media-id",
    name: "FS_BB1.jpg",
    type: "photo",
    size: 468900,
    modifiedAt: "2026-08-31T10:00:00.000Z",
    viewUrl: "https://temporary.example/signed-get"
  });
  assert.equal(Object.hasOwn(result, "key"), false);
});

test("customer downloads use a five-minute attachment URL with the clean filename", async () => {
  let signedCommand;
  let signedOptions;
  const media = {
    id: "safe-media-id",
    name: "FS_BB1.jpg",
    type: "photo",
    contentType: "image/jpeg",
    key: `customers/162/events/1129/photos/${UUID}-FS_BB1.jpg`
  };

  const result = await signCustomerMediaDownload(media, {
    client: {},
    bucketName: "private-bucket",
    presign: async (_client, command, options) => {
      signedCommand = command;
      signedOptions = options;
      return "https://temporary.example/signed-download";
    }
  });

  assert.ok(signedCommand instanceof GetObjectCommand);
  assert.equal(signedCommand.input.Key, media.key);
  assert.equal(
    signedCommand.input.ResponseContentDisposition,
    'attachment; filename="FS_BB1.jpg"'
  );
  assert.equal(signedOptions.expiresIn, 300);
  assert.equal(CUSTOMER_MEDIA_DOWNLOAD_EXPIRY_SECONDS, 300);
  assert.deepEqual(result, {
    id: media.id,
    name: "FS_BB1.jpg",
    type: "photo",
    downloadUrl: "https://temporary.example/signed-download",
    expiresIn: 300
  });
  assert.equal(Object.hasOwn(result, "key"), false);
});

test("opaque media IDs resolve only inside the exact customer event listing", async () => {
  const expected = {
    id: "abcdefghijklmnopqrstuvwx",
    key: `customers/162/events/1129/photos/${UUID}-FS_BB1.jpg`
  };
  let observed;
  const found = await findCustomerMediaObject({
    customerId: 162,
    bookingId: 1129,
    mediaId: expected.id
  }, {
    listMedia: async request => {
      observed = request;
      return [expected];
    }
  });

  assert.deepEqual(observed, {
    customerId: 162,
    bookingId: 1129
  });
  assert.equal(found, expected);
  await assert.rejects(
    findCustomerMediaObject({
      customerId: 162,
      bookingId: 1129,
      mediaId: "../private-key"
    }),
    error => error.statusCode === 404
  );
});

test("booking validation is read-only, customer-bound, service-bound, and newest first", async () => {
  const calls = [];
  const bookings = await loadEligibleCustomerMediaBookings(
    162,
    [1129, 1130, 1129, -1],
    async (sql, params) => {
      calls.push({ sql, params });
      return [
        {
          id: 1129,
          booking_code: "BK-2026-992",
          customer_id: 162,
          event_type: "Wedding",
          event_date: "2026-09-18"
        },
        {
          id: 1130,
          booking_code: "BK-2026-993",
          customer_id: 162,
          event_type: "Birthday",
          event_date: "2026-10-01"
        }
      ];
    }
  );

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [162, 1129, 1130]);
  assert.match(calls[0].sql, /b\.customer_id = \?/);
  assert.match(calls[0].sql, /EXISTS\s*\(/);
  assert.match(calls[0].sql, /booking_service_selections/);
  assert.doesNotMatch(calls[0].sql, /INSERT|UPDATE|DELETE/i);
  assert.deepEqual(bookings.map(item => item.bookingId), [1130, 1129]);
});

test("customer media routes derive identity from auth and do not accept a frontend customer ID", async () => {
  const observed = [];
  const authorize = (_req, _res, next) => next();
  const router = createCustomerMediaRoutes({
    authorize,
    listMedia: async request => {
      observed.push(request);
      return [
        { bookingId: 1129, type: "photo" },
        { bookingId: 1129, type: "photo" },
        { bookingId: 1129, type: "video" }
      ];
    },
    loadBookings: async (customerId, bookingIds) => {
      assert.equal(customerId, 162);
      assert.deepEqual(bookingIds, [1129]);
      return [{
        bookingId: 1129,
        bookingCode: "BK-2026-992",
        eventType: "Wedding",
        eventDate: "2026-09-18"
      }];
    }
  });
  const { route, handler } = routeHandler(
    router,
    "/customer/media"
  );
  const response = responseRecorder();

  assert.equal(route.stack[0].handle, authorize);
  await handler({
    authUser: { id: 162, role: "customer" },
    query: { customerId: 999 }
  }, response);

  assert.deepEqual(observed, [{ customerId: 162 }]);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload.events[0], {
    bookingId: 1129,
    bookingCode: "BK-2026-992",
    eventType: "Wedding",
    eventDate: "2026-09-18",
    photoCount: 2,
    videoCount: 1,
    archiveCount: 0
  });
});

test("another customer's manipulated Booking ID receives a non-enumerating 404 before B2 listing", async () => {
  let listed = false;
  const router = createCustomerMediaRoutes({
    authorize: (_req, _res, next) => next(),
    loadBookings: async customerId => {
      assert.equal(customerId, 999);
      return [];
    },
    listMedia: async () => {
      listed = true;
      return [];
    }
  });
  const { handler } = routeHandler(
    router,
    "/customer/media/:bookingId"
  );
  const response = responseRecorder();

  await handler({
    authUser: { id: 999, role: "customer" },
    params: { bookingId: "1129" }
  }, response);

  assert.equal(response.statusCode, 404);
  assert.equal(response.payload.message, "Media gallery not found.");
  assert.equal(listed, false);
});

test("customer download route verifies booking ownership before resolving or signing media", async () => {
  let resolved = false;
  let signed = false;
  const router = createCustomerMediaRoutes({
    authorize: (_req, _res, next) => next(),
    loadBookings: async customerId => {
      assert.equal(customerId, 999);
      return [];
    },
    findMedia: async () => {
      resolved = true;
      return {};
    },
    signDownload: async () => {
      signed = true;
      return {};
    }
  });
  const { handler } = routeHandler(
    router,
    "/customer/media/:bookingId/:mediaId/download"
  );
  const response = responseRecorder();

  await handler({
    authUser: { id: 999, role: "customer" },
    params: {
      bookingId: "1129",
      mediaId: "abcdefghijklmnopqrstuvwx"
    }
  }, response);

  assert.equal(response.statusCode, 404);
  assert.equal(resolved, false);
  assert.equal(signed, false);
  assert.equal(response.payload.message, "Media file not found.");
});

test("customer download route returns only a fresh signed URL and clean filename", async () => {
  const router = createCustomerMediaRoutes({
    authorize: (_req, _res, next) => next(),
    loadBookings: async () => [{ bookingId: 1129 }],
    findMedia: async request => ({
      ...request,
      name: "party.mp4",
      type: "video",
      key: "internal-key"
    }),
    signDownload: async media => ({
      name: media.name,
      downloadUrl: "https://temporary.example/download"
    })
  });
  const { handler } = routeHandler(
    router,
    "/customer/media/:bookingId/:mediaId/download"
  );
  const response = responseRecorder();

  await handler({
    authUser: { id: 162, role: "customer" },
    params: {
      bookingId: "1129",
      mediaId: "abcdefghijklmnopqrstuvwx"
    }
  }, response);

  assert.deepEqual(response.payload, {
    success: true,
    downloadUrl: "https://temporary.example/download",
    name: "party.mp4",
    expiresIn: 300
  });
  assert.equal(Object.hasOwn(response.payload, "key"), false);
});

test("customer media UI is customer-only, read-only, responsive, and routed at /my-media", () => {
  const html = source("public/index.html");
  const client = source("public/js/customer/features/media-gallery.js");
  const css = source("public/css/customer-media-gallery.css");
  const pages = source("src/routes/system/pages.js");
  const security = source("src/middleware/security.js");

  assert.match(html, /id="cnav-media"/);
  assert.match(html, /My Media/);
  assert.doesNotMatch(source("public/admin.html"), /id="cnav-media"/);
  assert.match(client, /\/api\/customer\/media/);
  assert.match(client, /<video controls preload="metadata"/);
  assert.match(client, /downloadCurrentCustomerMediaPhoto/);
  assert.match(client, /downloadCustomerMediaItem/);
  assert.match(client, /Preparing\.\.\./);
  assert.match(client, /No event media yet/);
  assert.match(client, /customer-media-archives-title">Archives/);
  assert.match(client, /\/archive`/);
  assert.match(client, /Refresh Gallery/);
  assert.doesNotMatch(client, /DeleteObjectCommand|upload-url|delete media/i);
  assert.match(css, /@media \(max-width: 680px\)/);
  assert.match(pages, /"\/my-media",\s*requireCustomer/);
  assert.match(security, /media-src 'self' blob:/);
  assert.match(security, /img-src 'self'.*b2ResourceSources/);
});
