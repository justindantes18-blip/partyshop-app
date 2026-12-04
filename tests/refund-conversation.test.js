const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "refund-chat-"));
process.env.REFUND_CHAT_STORAGE_DIR = tmp;

// ---- in-memory stand-in for the three tables the conversation touches ----
const store = { sql: [], messages: [], nextId: 1, tableMissing: false, notifications: [], bookings: [] };
const REFUNDS = new Map([
  [10, { id: 10, customer_id: 1, booking_id: 100, sales_order_id: null, status: "pending_review", request_kind: "voluntary_cancellation",
    amount_requested: 600, amount_approved: null, provider_refund_id: null, cancellation_status: "pending", booking_code: "BK-100", order_code: null }],
  [11, { id: 11, customer_id: 2, booking_id: 101, sales_order_id: null, status: "approved", request_kind: "voluntary_cancellation",
    amount_requested: 900, amount_approved: 900, provider_refund_id: null, cancellation_status: "approved", booking_code: "BK-101", order_code: null }]
]);
const present = m => ({ ...m, sender_name: m.sender_role === "staff" ? "Maria Staff" : "Customer One", created_at: "2026-11-12T10:00:00.000Z" });

function fakeQuery(sql, params) {
  store.sql.push(sql);
  if (/refund_messages/.test(sql) && store.tableMissing) throw Object.assign(new Error("no table"), { code: "ER_NO_SUCH_TABLE" });
  if (/FROM bookings\b/.test(sql)) return store.bookings.map(b => ({ ...b }));
  if (/FROM refund_requests r/.test(sql)) return REFUNDS.has(params[0]) ? [{ ...REFUNDS.get(params[0]) }] : [];
  if (/COUNT\(\*\) AS total/.test(sql)) {
    const mine = store.messages.filter(m => m.refund_request_id === params[1]);
    const recent = mine.filter(m => m.sender_id === params[0]).length;
    return [{ total: mine.length, recent }];
  }
  if (/INSERT INTO refund_messages/.test(sql)) {
    const [refund_request_id, sender_id, sender_role, message_text, attachment_key, attachment_mime, attachment_size, attachment_name, client_message_id] = params;
    if (store.messages.some(m => m.refund_request_id === refund_request_id && m.sender_id === sender_id && m.client_message_id === client_message_id)) {
      throw Object.assign(new Error("dup"), { code: "ER_DUP_ENTRY" });
    }
    const row = { id: store.nextId++, refund_request_id, sender_id, sender_role, message_text, attachment_key, attachment_mime, attachment_size, attachment_name, client_message_id };
    store.messages.push(row);
    return { insertId: row.id };
  }
  if (/client_message_id = \?/.test(sql)) {
    return store.messages.filter(m => m.refund_request_id === params[0] && m.sender_id === params[1] && m.client_message_id === params[2]).map(present);
  }
  if (/WHERE m\.id = \?/.test(sql)) return store.messages.filter(m => m.id === params[0]).map(present);
  if (/SELECT attachment_key/.test(sql)) {
    return store.messages.filter(m => m.id === params[0] && m.refund_request_id === params[1] && m.attachment_key)
      .map(m => ({ attachment_key: m.attachment_key, attachment_mime: m.attachment_mime }));
  }
  if (/FROM refund_messages m/.test(sql)) {
    const rows = store.messages.filter(m => m.refund_request_id === params[0] && (params[1] === undefined || m.id > params[1]));
    return rows.map(present);
  }
  if (/FROM shop_settings/.test(sql)) return [{ shop_name: "YUS Party Favors", address: "123 Main St" }];
  throw new Error(`Unexpected SQL in test: ${sql.slice(0, 80)}`);
}

const stub = (rel, exports) => { const p = require.resolve(rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub("../db", { query(sql, params, cb) { try { Promise.resolve(fakeQuery(sql, params)).then(r => cb(null, r), cb); } catch (e) { cb(e); } } });
stub("../src/services/notifications/notifications", {
  createNotification: async note => { store.notifications.push(note); }
});
const svc = require("../src/services/finance/refund-conversation");

const customer1 = { id: 1, role: "customer" };
const customer2 = { id: 2, role: "customer" };
const staff = { id: 50, role: "staff" };
const owner = { id: 51, role: "owner" };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(32, 3)]);
const file = (buffer, mimetype, originalname = "qr.png") => ({ buffer, mimetype, originalname });
let seq = 0;
const cid = () => `client-${++seq}-abcdefgh`;
const BASE = "/api/customer";

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
test.beforeEach(() => { store.messages.length = 0; store.sql.length = 0; store.notifications.length = 0; store.tableMissing = false; });

test("customer and staff exchange real persisted messages in order", async () => {
  const a = await svc.postMessage(10, customer1, { text: "Hello, please help", client_message_id: cid() }, null, { base: BASE });
  const b = await svc.postMessage(10, staff, { text: "Hi! Please send your QR.", client_message_id: cid() }, null, { base: "/api/admin" });
  assert.equal(a.message.is_mine, true);
  assert.equal(b.message.sender_role, "staff");
  const asCustomer = await svc.listMessages(10, customer1, { base: BASE });
  assert.deepEqual(asCustomer.messages.map(m => m.text), ["Hello, please help", "Hi! Please send your QR."]);
  assert.equal(asCustomer.messages[1].is_mine, false);
  assert.equal(asCustomer.messages[1].sender_name, "YUS Party Favors", "staff personal names are not exposed to customers");
  const asOwner = await svc.listMessages(10, owner, { base: "/api/admin" });
  assert.equal(asOwner.messages[1].sender_name, "Maria Staff");
  assert.equal(asOwner.messages[0].is_mine, false);
  const after = await svc.listMessages(10, customer1, { after: asCustomer.messages[0].id, base: BASE });
  assert.equal(after.messages.length, 1, "polling returns only newer messages (history survives reopen)");
  assert.deepEqual(store.notifications.map(n => n.user_role), ["backoffice", "customer"]);
});

test("customers cannot read or write another customer's refund conversation", async () => {
  for (const action of [
    () => svc.listMessages(10, customer2, { base: BASE }),
    () => svc.postMessage(10, customer2, { text: "intrude", client_message_id: cid() }, null, { base: BASE }),
    () => svc.claimInfo(10, customer2),
    () => svc.listMessages(999, customer1, { base: BASE }),
    () => svc.listMessages(10, { id: 7, role: "guest" }, { base: BASE }),
    () => svc.listMessages("10 OR 1=1", customer1, { base: BASE })
  ]) await assert.rejects(action, error => error.statusCode === 404);
  assert.equal(store.messages.length, 0);
});

test("retrying with the same client id is idempotent", async () => {
  const id = cid();
  const first = await svc.postMessage(10, customer1, { text: "once", client_message_id: id }, null, { base: BASE });
  const retry = await svc.postMessage(10, customer1, { text: "once", client_message_id: id }, null, { base: BASE });
  assert.equal(retry.duplicate, true);
  assert.equal(retry.message.id, first.message.id);
  assert.equal(store.messages.length, 1);
});

test("message validation: empty, oversized and bad client ids are rejected", async () => {
  await assert.rejects(svc.postMessage(10, customer1, { text: "   ", client_message_id: cid() }, null, { base: BASE }), /message or attach/i);
  await assert.rejects(svc.postMessage(10, customer1, { text: "x".repeat(svc.MAX_TEXT + 1), client_message_id: cid() }, null, { base: BASE }), /at most/);
  await assert.rejects(svc.postMessage(10, customer1, { text: "hi", client_message_id: "../x" }, null, { base: BASE }), /Invalid message reference/);
  assert.equal(store.messages.length, 0);
});

test("attachments are validated by real content, not name or claimed type", () => {
  assert.equal(svc.detectImageType(JPEG), "image/jpeg");
  assert.equal(svc.detectImageType(PNG), "image/png");
  assert.equal(svc.detectImageType(WEBP), "image/webp");
  assert.equal(svc.detectImageType(Buffer.from("<svg onload=alert(1)></svg>".padEnd(40))), null);
  assert.equal(svc.detectImageType(Buffer.from("GIF89a" + "x".repeat(20))), null, "GIF is not in the approved list");
});

test("image upload: stores privately, restricts access, and rejects disguised files", async () => {
  const sent = await svc.postMessage(10, customer1, { text: "my QR", client_message_id: cid() }, file(PNG, "image/png", "../../evil.png"), { base: BASE });
  assert.match(sent.message.attachment.url, /^\/api\/customer\/refunds\/10\/attachments\/\d+$/);
  assert.equal(sent.message.attachment.name, "evil.png", "path parts are stripped from the display name");
  const stored = store.messages[0];
  assert.match(stored.attachment_key, /^[a-f0-9]{32}\.png$/);
  assert.equal(fs.existsSync(path.join(tmp, stored.attachment_key)), true);
  assert.equal(path.resolve(svc.storageDir()), path.resolve(tmp));
  assert.ok(!path.resolve(tmp).includes(`${path.sep}public${path.sep}`), "storage is outside the web root");

  const mine = await svc.resolveAttachment(10, stored.id, customer1);
  assert.equal(mine.mime, "image/png");
  assert.equal((await svc.resolveAttachment(10, stored.id, staff)).path, mine.path);
  await assert.rejects(svc.resolveAttachment(10, stored.id, customer2), error => error.statusCode === 404);
  await assert.rejects(svc.resolveAttachment(11, stored.id, customer2), error => error.statusCode === 404, "message id cannot be borrowed across refunds");

  await assert.rejects(svc.postMessage(10, customer1, { client_message_id: cid() }, file(Buffer.from("<script>alert(1)</script>".padEnd(40)), "image/png"), { base: BASE }), error => error.statusCode === 415);
  await assert.rejects(svc.postMessage(10, customer1, { client_message_id: cid() }, file(JPEG, "image/png"), { base: BASE }), error => error.statusCode === 415);
  await assert.rejects(svc.postMessage(10, customer1, { client_message_id: cid() }, file(Buffer.concat([JPEG, Buffer.alloc(svc.MAX_ATTACHMENT_BYTES)]), "image/jpeg"), { base: BASE }), error => error.statusCode === 413);
  assert.equal(store.messages.length, 1, "rejected uploads leave no message");
  assert.equal(fs.readdirSync(tmp).length, 1, "rejected uploads leave no orphan files");
});

test("image-only messages (JPG and WebP) from staff are accepted", async () => {
  const jpg = await svc.postMessage(10, staff, { client_message_id: cid() }, file(JPEG, "image/jpg", "a.jpg"), { base: "/api/admin" });
  const web = await svc.postMessage(10, owner, { client_message_id: cid() }, file(WEBP, "image/webp", "b.webp"), { base: "/api/admin" });
  assert.equal(jpg.message.attachment.mime, "image/jpeg");
  assert.equal(web.message.attachment.mime, "image/webp");
  assert.equal(jpg.message.text, "");
});

test("messaging never alters refund, payment or transaction records", async () => {
  await svc.postMessage(10, customer1, { text: "I sent my QR, please refund now", client_message_id: cid() }, file(PNG, "image/png"), { base: BASE });
  await svc.postMessage(10, staff, { text: "approved!", client_message_id: cid() }, null, { base: "/api/admin" });
  const writes = store.sql.filter(sql => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql));
  assert.ok(writes.length > 0 && writes.every(sql => /INSERT INTO refund_messages/.test(sql)), "only refund_messages is ever written");
  assert.equal(REFUNDS.get(10).status, "pending_review");
});

test("per-minute rate limit protects the thread", async () => {
  for (let i = 0; i < 15; i += 1) await svc.postMessage(10, customer1, { text: `m${i}`, client_message_id: cid() }, null, { base: BASE });
  await assert.rejects(svc.postMessage(10, customer1, { text: "one too many", client_message_id: cid() }, null, { base: BASE }), error => error.statusCode === 429);
});

test("missing migration yields a clear 503 instead of a crash", async () => {
  store.tableMissing = true;
  await assert.rejects(svc.listMessages(10, customer1, { base: BASE }), error => error.statusCode === 503 && error.code === "REFUND_CHAT_NOT_MIGRATED");
});

test("Claim Refund is only available for an approved, claimable refund and never completes it", async () => {
  const ready = { status: "approved", request_kind: "voluntary_cancellation", booking_id: 1, cancellation_status: "approved" };
  assert.equal(svc.claimReadiness(ready).ready, true);
  assert.equal(svc.claimReadiness({ ...ready, cancellation_status: "pending" }).ready, false);
  assert.equal(svc.claimReadiness({ ...ready, status: "pending_review" }).ready, false);
  assert.equal(svc.claimReadiness({ ...ready, status: "rejected" }).ready, false);
  assert.equal(svc.claimReadiness({ ...ready, status: "completed" }).ready, false);
  assert.equal(svc.claimReadiness({ ...ready, provider_refund_id: "re_1" }).ready, false);
  assert.equal(svc.claimReadiness({ status: "approved", request_kind: "duplicate_payment", sales_order_id: 4 }).ready, true);

  const notReady = await svc.claimInfo(10, customer1);
  assert.equal(notReady.ready, false);
  assert.deepEqual(notReady.steps, []);
  const info = await svc.claimInfo(11, customer2);
  assert.equal(info.ready, true);
  assert.equal(info.reference, "REF-11");
  assert.equal(info.shop.address, "123 Main St");
  assert.match(info.steps.join(" "), /valid government-issued ID/);
  assert.match(info.steps.join(" "), /acknowledgment/);
  assert.ok(store.sql.every(sql => !/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)), "claim-info is read-only");
});

test("customer-facing states only describe reachable backend states", () => {
  const labels = row => svc.conversationState(row).label;
  assert.equal(labels({ status: "pending_review" }), "Pending Approval");
  assert.equal(labels({ status: "approved", request_kind: "other" }), "Approved — Awaiting Claim Method");
  assert.equal(labels({ status: "approved", request_kind: "other", claim_method: "in_person_cash" }), "Ready for In-Person Claim");
  assert.equal(labels({ status: "approved", request_kind: "other", claim_method: "online_manual" }), "Online Refund — Processing");
  assert.equal(labels({ status: "approved", request_kind: "other", claim_method: "online_manual", online_transfer_status: "pending_verification" }), "Online Refund — Transfer Under Verification");
  assert.equal(labels({ status: "approved", request_kind: "voluntary_cancellation", booking_id: 1, cancellation_status: "pending" }), "Refund Approved");
  assert.equal(labels({ status: "rejected" }), "Refund Rejected");
  assert.equal(labels({ status: "completed" }), "Refund Completed");
});

// ---- wiring / UI checks ----
const read = rel => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

test("routes guard every endpoint and serve attachments privately", () => {
  const routes = read("src/routes/checkout/refund-conversation-routes.js");
  assert.match(routes, /requireCustomer/);
  assert.match(routes, /requireBackOffice/);
  assert.match(routes, /memoryStorage/);
  assert.match(routes, /nosniff/);
  assert.match(routes, /private, no-store/);
  assert.match(routes, /files: 1/);
  assert.match(read("server.js"), /refund-conversation-routes/);
  assert.doesNotMatch(read("src/services/finance/refund-conversation.js"), /\/uploads\//, "attachments never use the public uploads path");
  assert.match(read(".gitignore"), /private-uploads/);
});

test("approval and cash release remain explicit management actions that are audit logged", () => {
  const routes = read("src/routes/checkout/refund-routes.js");
  assert.match(routes, /claim-method/);
  assert.match(routes, /online-transfer/);
  assert.match(routes, /online-finalize/);
  assert.match(read("src/services/finance/refund-requests.js"), /refund_approved/);
  assert.match(read("src/services/finance/refund-requests.js"), /refund_cash_released/);
  assert.doesNotMatch(read("src/services/finance/refund-conversation.js"), /(?:INSERT|UPDATE|DELETE)\b[\s\S]*?(?:refund_requests|refund_cash_claims|refund_online_transfers)|createRefund/);
});

test("migration is additive and documented", () => {
  const sql = read("database/migrations/20261112_001_refund_conversation.sql");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS refund_messages/);
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\bALTER\b|\bDELETE\b|\bUPDATE\b|DROP TABLE/i);
});

test("chat UI is CSP-safe, theme-variable driven and responsive", () => {
  const js = read("public/js/shared/refund-chat.js");
  const css = read("public/css/refund-chat.css");
  assert.doesNotMatch(js, /<[^>]+\s(?:on\w+|style)\s*=/i, "no inline handlers or style attributes");
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b(?![^{]*\{)/, "no stray hex selectors");
  const colorDeclarations = css.split("\n").filter(line => /(?:^|[\s;{])(color|background|border(?:-color)?)\s*:/.test(line) && !/var\(|transparent|inherit|none/.test(line));
  assert.deepEqual(colorDeclarations, [], "all themed colors go through theme variables");
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*100dvh/);
  assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.rc-claim-btn\s*\{[^}]*flex:\s*1 1 100%/);
  assert.match(css, /\.rc-card-actions\s+\.btn-outline\s*\{/);
  assert.match(read("src/routes/booking/booking-routes.js"), /refund_claim_ready:\s*claimReadiness\(/);
  assert.match(read("public/js/customer/features/bookings.js"), /booking\.refund_claim_ready/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /\.rc-thread\s*\{[^}]*overflow-y: auto/);
  assert.match(js, /accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(js, /data-rc-retry/);
  assert.match(js, /openLightbox/);
  assert.match(js, /does not approve, send, or complete a refund/);
  for (const page of ["public/index.html", "public/admin.html"]) {
    const html = read(page);
    assert.match(html, /refund-chat\.css/);
    assert.match(html, /shared\/refund-chat\.js/);
  }
  assert.match(read("public/js/customer/core/actions.js"), /openCustomerRefundConversation[\s\S]*openCustomerRefundClaim/);
  assert.match(read("public/js/admin/features/ops-refunds.js"), /data-refund-chat/);
  assert.doesNotMatch(read("public/css/style.css").match(/\.customer-booking-refund-alert\.is-ready-claim \{[^}]*\}/)[0], /#065f46/, "alert text no longer hardcodes a dark color");
});

test("chat client validates images and refuses invalid refund ids", () => {
  const chat = require("../public/js/shared/refund-chat.js");
  assert.equal(chat.validateImage({ type: "image/png", size: 100 }), "");
  assert.match(chat.validateImage({ type: "image/gif", size: 100 }), /JPG, PNG, or WebP/);
  assert.match(chat.validateImage({ type: "image/jpeg", size: 6 * 1024 * 1024 }), /5 MB/);
  assert.equal(typeof chat.open, "function");
  assert.equal(chat.open({ role: "customer", refundId: "abc" }), null, "invalid ids never open a dialog");
});

test("booking routes and Claim Refund UI enforce cancellation and refund eligibility consistently", async () => {
  const authPath = require.resolve("../src/middleware/auth");
  const prevAuth = require.cache[authPath];
  const bookingsRoutePath = require.resolve("../src/routes/booking/booking-routes");
  const prevRoute = require.cache[bookingsRoutePath];
  try {
    require.cache[authPath] = {
      id: authPath,
      filename: authPath,
      loaded: true,
      exports: {
        requireAuth(req, res, next) {
          if (!req.authUser) return res.status(401).json({ message: "Authentication required." });
          return next();
        }
      }
    };
    delete require.cache[bookingsRoutePath];
    const { createBookingRoutes } = require("../src/routes/booking/booking-routes");
    const router = createBookingRoutes();
    const layer = router.stack.find(item => item.route?.path === "/bookings" && item.route?.methods?.get);
    assert.ok(layer, "GET /bookings route handler registered");

    const invoke = (authUser = customer1) => new Promise((resolve, reject) => {
      const req = { authUser, query: {}, headers: {} };
      const res = {
        statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(payload) { resolve({ status: this.statusCode, body: payload }); }
      };
      const [authMw, handler] = layer.route.stack.map(s => s.handle);
      authMw(req, res, err => (err ? reject(err) : Promise.resolve(handler(req, res, reject)).catch(reject)));
    });

    const baseRow = (id, overrides = {}) => ({
      id,
      booking_code: `BK-2026-${id}`,
      customer_id: 1,
      customer_name: "Customer One",
      status: "confirmed",
      payment_status: "paid",
      amount_paid: 1500,
      subtotal: 1500,
      cancellation_status: "pending",
      refund_request_id: id,
      refund_status: "approved",
      refund_request_kind: "voluntary_cancellation",
      refund_amount_requested: 1500,
      refund_amount_approved: 1500,
      refund_decision_reason: "",
      refund_provider_refund_id: null,
      ...overrides
    });

    store.bookings = [
      baseRow(201, { refund_status: "approved", cancellation_status: "pending" }),
      baseRow(202, { refund_status: "approved", cancellation_status: "approved", status: "cancelled" }),
      baseRow(203, { refund_status: "pending_review", cancellation_status: "pending" }),
      baseRow(204, { refund_status: "rejected", cancellation_status: "pending" }),
      baseRow(205, { refund_status: "completed", cancellation_status: "approved", status: "cancelled" })
    ];

    const unauth = await invoke(null);
    assert.equal(unauth.status, 401, "unauthenticated caller denied");

    const forbidden = await invoke({ id: 9, role: "guest" });
    assert.equal(forbidden.status, 403, "unauthorized role denied");

    const ok = await invoke(customer1);
    assert.equal(ok.status, 200);
    const byId = new Map(ok.body.map(row => [row.id, row]));
    assert.equal(byId.get(201).refund_claim_ready, false, "approved refund with pending cancellation is not claim-ready");
    assert.equal(byId.get(202).refund_claim_ready, true, "approved refund with approved cancellation is claim-ready");
    assert.equal(byId.get(203).refund_claim_ready, false, "pending refund is not claim-ready");
    assert.equal(byId.get(204).refund_claim_ready, false, "rejected refund is not claim-ready");
    assert.equal(byId.get(205).refund_claim_ready, false, "completed refund cannot be claimed again");

    const refundsSrc = read("public/js/customer/features/refunds.js");
    const uiCtx = vm.createContext({ window: {}, Number, String, Boolean });
    vm.runInContext(refundsSrc.slice(0, refundsSrc.indexOf("async function openCustomerRefundRequests")), uiCtx);
    const pendingCancelButtons = uiCtx.customerRefundActionButtons({ id: 201, claim_ready: byId.get(201).refund_claim_ready });
    const readyButtons = uiCtx.customerRefundActionButtons({ id: 202, claim_ready: byId.get(202).refund_claim_ready });
    assert.doesNotMatch(pendingCancelButtons, /Claim Refund/);
    assert.match(pendingCancelButtons, /Message Shop/);
    assert.match(readyButtons, /Claim Refund/);
  } finally {
    store.bookings = [];
    if (prevAuth) require.cache[authPath] = prevAuth;
    else delete require.cache[authPath];
    if (prevRoute) require.cache[bookingsRoutePath] = prevRoute;
    else delete require.cache[bookingsRoutePath];
  }
});
