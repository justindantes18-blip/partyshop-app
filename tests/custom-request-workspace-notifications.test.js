const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");

const adminManagement = read("src/routes/custom-requests/custom-item-request-admin-management-routes.js");
const replyRoutes = read("src/routes/custom-requests/custom-item-request-reply-routes.js");
const messageRoutes = read("src/routes/custom-requests/custom-item-request-message-routes.js");
const createRoutes = read("src/routes/custom-requests/custom-item-request-create-routes.js");
const authSource = read("src/middleware/auth.js");
const adminRequests = read("public/js/admin/features/ops-request-desk.js");
const adminOverview = read("public/js/admin/features/ops-overview.js");
const adminCss = read("public/css/admin.css");
const adminNotices = read("public/js/admin/features/ops-notices.js");
const adminClient = read("public/js/admin/core/ops-client.js");
const adminHtml = read("public/admin.html");
const customerApp = read("public/js/customer/app.js");
const customerCss = read("public/css/style.css");
const customerNavigation = read("public/js/customer/features/navigation.js");
const customerNotifications = read("public/js/customer/features/notifications.js");
const customerBookings = read("public/js/customer/features/bookings.js");
const customerOrders = read("public/js/customer/features/sales-orders.js");

const transactionPath = require.resolve("../src/database/transaction");
const queryPath = require.resolve("../src/database/query");
const activityPath = require.resolve("../src/services/admin/admin-activity");
const notificationsPath = require.resolve("../src/services/notifications/notifications");
let persistedRequestStatus = "pending";
let statusAuditCount = 0;
let statusNotificationCount = 0;

require.cache[transactionPath] = {
  id: transactionPath,
  filename: transactionPath,
  loaded: true,
  exports: {
    withDbTransaction: async work => work({}),
    runAfterTransactionCommit(_connection, callback) {
      callback();
      return true;
    }
  }
};

require.cache[queryPath] = {
  id: queryPath,
  filename: queryPath,
  loaded: true,
  exports: {
    async transactionQuery(connection, sql, params = []) {
      if (/SELECT id, customer_id, status[\s\S]*FOR UPDATE/i.test(sql)) {
        return [{ id: Number(params[0]), customer_id: 25, status: persistedRequestStatus }];
      }
      if (/UPDATE custom_item_requests/i.test(sql)) {
        persistedRequestStatus = String(params[0]);
        return { affectedRows: 1 };
      }
      if (/SELECT status[\s\S]*FROM custom_item_requests/i.test(sql)) {
        return [{ status: persistedRequestStatus }];
      }
      if (/INSERT INTO notifications/i.test(sql)) {
        statusNotificationCount += 1;
        return { insertId: 901, affectedRows: 1 };
      }
      throw new Error(`Unexpected status query: ${sql}`);
    }
  }
};

require.cache[activityPath] = {
  id: activityPath,
  filename: activityPath,
  loaded: true,
  exports: {
    logAdminActivity() {
      statusAuditCount += 1;
    }
  }
};

require.cache[notificationsPath] = {
  id: notificationsPath,
  filename: notificationsPath,
  loaded: true,
  exports: {
    async createNotification() {
      statusNotificationCount += 1;
      return { insertId: 901, affectedRows: 1 };
    }
  }
};

const { customItemRequestAdminManagementRoutes } = require("../src/routes/custom-requests/custom-item-request-admin-management-routes");

function routeFor(router, routePath, method) {
  return router.stack.find(layer => layer.route?.path === routePath && layer.route?.methods?.[method])?.route;
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test("Custom Request status UX uses only the four statuses supported by the current schema", () => {
  for (const source of [adminManagement, replyRoutes]) {
    assert.match(source, /pending/);
    assert.match(source, /reviewed/);
    assert.match(source, /approved/);
    assert.match(source, /declined/);
  }
  assert.doesNotMatch(adminManagement, /"completed"|"rejected"/);
  assert.doesNotMatch(replyRoutes, /"completed"|"rejected"/);
  assert.doesNotMatch(adminRequests, /data-request-action="completed"|data-request-action="rejected"/);
  assert.match(adminRequests, /CUSTOM_REQUEST_STATUSES/);
  assert.match(adminRequests, /data-request-status-update/);
});

test("status persistence is authoritative and repeated unchanged updates do not duplicate audit work", () => {
  assert.match(adminManagement, /SELECT[\s\S]*status[\s\S]*FOR UPDATE/i);
  assert.match(adminManagement, /persistedStatus/);
  assert.match(adminManagement, /unchanged/);
  assert.match(adminManagement, /if \(!result\.unchanged\)[\s\S]*logAdminActivity/);
  assert.match(adminRequests, /await updateRequestStatus[\s\S]*viewRequestDetails/);
});

test("a valid reviewed status persists across a repeat request while unsupported completed is rejected", async () => {
  const route = routeFor(customItemRequestAdminManagementRoutes, "/admin/custom-item-requests/:id/status", "patch");
  const handler = route.stack.at(-1).handle;
  persistedRequestStatus = "pending";
  statusAuditCount = 0;
  statusNotificationCount = 0;

  const first = responseRecorder();
  await handler(
    { params: { id: "18" }, body: { status: "reviewed" }, authUser: { id: 7, role: "staff", full_name: "Session Staff" } },
    first
  );
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.status, "reviewed");
  assert.equal(persistedRequestStatus, "reviewed");
  assert.equal(statusAuditCount, 1);
  assert.equal(statusNotificationCount, 1);

  const repeat = responseRecorder();
  await handler(
    { params: { id: "18" }, body: { status: "reviewed" }, authUser: { id: 7, role: "staff", full_name: "Session Staff" } },
    repeat
  );
  assert.equal(repeat.body.unchanged, true);
  assert.equal(statusAuditCount, 1);
  assert.equal(statusNotificationCount, 1);

  const unsupported = responseRecorder();
  await handler(
    { params: { id: "18" }, body: { status: "completed" }, authUser: { id: 7, role: "staff", full_name: "Session Staff" } },
    unsupported
  );
  assert.equal(unsupported.statusCode, 400);
  assert.equal(persistedRequestStatus, "reviewed");
});

test("existing message route preserves ownership and derives every sender field from the session", () => {
  assert.match(messageRoutes, /requireAuth[\s\S]*requireCustomRequestAccess/);
  assert.match(messageRoutes, /req\.authUser\.id/);
  assert.match(messageRoutes, /req\.authUser\.(?:full_name|name)/);
  assert.doesNotMatch(messageRoutes, /req\.body\.(?:sender_id|sender_name|sender_role|customer_id|role)/);
  assert.match(authSource, /function requireCustomRequestAccess[\s\S]*customRequest\.customer_id[\s\S]*Number\(user\.id\)/);
});

test("image-only messages retain the non-null message contract and failed inserts clean up safely", () => {
  assert.match(messageRoutes, /if \(!message && !image\)[\s\S]*?status\(400\)/);
  assert.match(messageRoutes, /senderName,\s*message,\s*image/);
  assert.doesNotMatch(messageRoutes, /message \|\| null/);
  assert.match(messageRoutes, /if \(insertError\)[\s\S]*?logServerError[\s\S]*?safeDeleteUploadFile[\s\S]*?Unable to send message/);
  assert.match(messageRoutes, /secureSingleImageUpload\("image"\)/);
});

test("Custom Request messages use dedicated unread state without duplicating the general bell", () => {
  assert.match(messageRoutes, /createNotification/);
  assert.match(messageRoutes, /type:\s*"custom_request"/);
  assert.match(messageRoutes, /ref_id:\s*requestId/);
  assert.match(messageRoutes, /senderRole === "staff"[\s\S]*user_role:\s*"customer"/);
  assert.match(messageRoutes, /SET admin_viewed_at = NULL/);
  assert.doesNotMatch(messageRoutes, /user_role:\s*"admin"/);
  assert.doesNotMatch(createRoutes, /createNotification[\s\S]*type:\s*"custom_request"/);
  assert.match(createRoutes, /is_customer_unread/);
  assert.match(messageRoutes, /DATE_SUB\(NOW\(\), INTERVAL 8 SECOND\)/);
  assert.match(messageRoutes, /duplicate:\s*true/);
  assert.match(customerApp, /customRequestMessageSendPromise/);
  assert.match(adminRequests, /adminCustomRequestMessagePromise/);
  assert.match(adminRequests, /setText\("requestBadge", formatCount\(unseenRequests\(\)\.length\)\)/);
  assert.doesNotMatch(adminOverview, /setText\("requestBadge"/);
  assert.match(adminOverview, /setText\("dashPendingRequests", formatCount\(pendingRequests\)\)/);
});

test("message timestamps grow naturally while attachment containers keep image clipping", () => {
  assert.match(adminCss, /\.custom-request-message \{[\s\S]*?height: auto;[\s\S]*?overflow: visible;/);
  assert.match(adminCss, /\.custom-request-message time \{[\s\S]*?display: block;[\s\S]*?line-height: 1\.35;/);
  assert.match(adminCss, /\.custom-request-message-image \{[\s\S]*?overflow: hidden;/);
  assert.match(customerCss, /#view-customer \.custom-message-bubble \{[\s\S]*?height: auto;[\s\S]*?overflow: visible;/);
  assert.match(customerCss, /#view-customer \.custom-message-bubble small \{[\s\S]*?display: block;[\s\S]*?line-height: 1\.35;/);
  assert.match(customerCss, /#view-customer \.custom-message-image-link,[\s\S]*?overflow: hidden;/);
});

test("back-office request inbox opens one exact request workspace", () => {
  assert.match(adminHtml, /custom-request-desk[\s\S]*custom-request-inbox[\s\S]*customRequestActivePane/);
  assert.match(adminRequests, /data-request-open-exact/);
  assert.match(adminRequests, /function renderCustomRequestWorkspace/);
  assert.match(adminRequests, /custom-request-workspace__header/);
  assert.match(adminRequests, /custom-request-conversation__messages[\s\S]*custom-request-composer/);
  assert.match(adminClient, /requestMessages/);
});

test("customer owned-request page renders exact details, chronological messages, and an independent composer", () => {
  assert.match(customerNavigation, /requests:\s*\{[\s\S]*My Custom Requests/);
  assert.match(customerApp, /function custRequests/);
  assert.match(customerApp, /fetch\("\/api\/custom-item-requests\/mine"/);
  assert.match(customerApp, /customer-custom-request-workspace/);
  assert.match(customerApp, /Customer[\s\S]*PartyShop Team/);
  assert.match(customerApp, /ORDER BY created_at ASC|loadCustomChatMessages/);
  assert.doesNotMatch(customerApp.slice(customerApp.indexOf("async function sendCustomChatMessage"), customerApp.indexOf("function normalizeTimeValue")), /status\s*:/);
});

test("notification deep links retain exact record IDs without becoming authorization grants", () => {
  assert.match(customerNotifications, /type === "custom_request"[\s\S]*openCustomRequestPanel\(refId\)/);
  assert.match(customerNotifications, /type === "booking"[\s\S]*openCustomerBookingNotification/);
  assert.match(customerNotifications, /type === "sales_order"[\s\S]*openCustomerSalesOrderNotification/);
  assert.match(customerBookings, /customerBookingNotificationTargetId/);
  assert.match(customerOrders, /customerSalesOrderNotificationTargetId/);
  assert.match(adminNotices, /data-notif-ref-id/);
  assert.match(adminNotices, /viewRequestDetails\(refId\)/);
  assert.match(messageRoutes, /requireCustomRequestAccess/);
});

test("Custom Request workspace and deep links remain CSP safe", () => {
  for (const source of [adminRequests, adminNotices, customerApp, customerNotifications]) {
    assert.doesNotMatch(source, /\son(?:click|change|submit)=/i);
    assert.doesNotMatch(source, /\sstyle=/i);
    assert.doesNotMatch(source, /eval\s*\(|new Function/);
  }
});
