const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

process.env.DB_HOST = "127.0.0.1";
process.env.DB_PORT = "1";

const {
  getNotificationScope,
  notificationVisibilityClause
} = require("../src/routes/notifications/notification-routes");

const {
  ADMINISTRATIVE_NOTIFICATION_TYPE,
  normalizeNotificationRecipient
} = require("../src/services/notifications/notifications");

const {
  buildActivityVisibility
} = require("../src/routes/admin/admin-activity-routes");

const {
  syncInventoryLowStockNotification,
  syncInventoryLowStockNotificationForItem
} = require("../src/services/notifications/inventory-alerts");

test("customer and back-office notification scopes derive only from authenticated users", () => {
  assert.deepEqual(
    getNotificationScope({
      authUser: { id: 12, role: "customer" },
      query: { role: "admin" }
    }),
    { kind: "customer", role: "customer", userId: 12 }
  );
  assert.deepEqual(
    getNotificationScope({
      authUser: { id: 2, role: "owner" }
    }),
    { kind: "backoffice", role: "owner", userId: 2 }
  );
  assert.equal(
    getNotificationScope({
      authUser: { id: 99, role: "unknown" }
    }),
    null
  );
});

test("notification visibility includes historical scopes but hides administrative records from owner and staff", () => {
  const adminParams = [];
  const adminClause = notificationVisibilityClause(
    { kind: "backoffice", role: "admin", userId: 1 },
    adminParams
  );
  assert.match(adminClause, /user_role IN \('admin', 'backoffice'\)/);
  assert.doesNotMatch(adminClause, /account_administration/);
  assert.deepEqual(adminParams, []);

  for (const role of ["owner", "staff"]) {
    const params = [];
    const clause = notificationVisibilityClause(
      { kind: "backoffice", role, userId: 4 },
      params
    );
    assert.match(clause, /user_role IN \('admin', 'backoffice'\)/);
    assert.match(clause, /COALESCE\(type, ''\) <> \?/);
    assert.deepEqual(params, [ADMINISTRATIVE_NOTIFICATION_TYPE]);
  }

  const customerParams = [];
  const customerClause = notificationVisibilityClause(
    { kind: "customer", role: "customer", userId: 18 },
    customerParams
  );
  assert.match(customerClause, /user_role = \?/);
  assert.match(customerClause, /user_id = \?/);
  assert.deepEqual(customerParams, ["customer", 18]);
});

test("new operational notification writers normalize to backoffice while administrative notices stay private", () => {
  const operational = normalizeNotificationRecipient({
    user_role: "admin",
    title: "Paid booking",
    type: "booking"
  });
  assert.equal(operational.user_role, "backoffice");
  assert.equal(operational.user_id, null);

  const administrative = normalizeNotificationRecipient({
    user_role: "backoffice",
    user_id: 55,
    title: "Account email needs attention",
    type: ADMINISTRATIVE_NOTIFICATION_TYPE
  });
  assert.equal(administrative.user_role, "admin");
  assert.equal(administrative.user_id, null);
});

test("activity query visibility keeps administrative modules admin-only", () => {
  assert.deepEqual(
    buildActivityVisibility(
      { role: "admin" },
      { scope: "administrative" }
    ),
    {
      clause: "LOWER(COALESCE(module, '')) = ?",
      params: ["account_administration"]
    }
  );

  for (const role of ["owner", "staff"]) {
    const operational = buildActivityVisibility(
      { role },
      { scope: "all" }
    );
    assert.match(operational.clause, /<> \?/);
    assert.deepEqual(operational.params, ["account_administration"]);
    assert.equal(
      buildActivityVisibility(
        { role },
        { scope: "administrative" }
      ).forbidden,
      true
    );
  }
});

test("low-stock alerts deduplicate an unresolved condition and reset after recovery", async () => {
  let existing = [];
  const notices = [];
  const query = async sql => {
    if (/SELECT id[\s\S]*FROM notifications/i.test(sql)) {
      return existing;
    }
    if (/DELETE FROM notifications/i.test(sql)) {
      const affectedRows = existing.length;
      existing = [];
      return { affectedRows };
    }
    throw new Error("Unexpected inventory alert query");
  };
  const notificationWriter = async notice => {
    notices.push(notice);
    existing = [{ id: notices.length }];
  };

  await syncInventoryLowStockNotification({
    inventoryId: 5,
    itemName: "Pink Balloons",
    quantity: 4,
    status: "low"
  }, null, { query, notificationWriter });
  await syncInventoryLowStockNotification({
    inventoryId: 5,
    itemName: "Pink Balloons",
    quantity: 3,
    status: "low"
  }, null, { query, notificationWriter });
  assert.equal(notices.length, 1);
  assert.equal(notices[0].type, "low_stock");

  await syncInventoryLowStockNotification({
    inventoryId: 5,
    itemName: "Pink Balloons",
    quantity: 20,
    status: "available"
  }, null, { query, notificationWriter });
  await syncInventoryLowStockNotification({
    inventoryId: 5,
    itemName: "Pink Balloons",
    quantity: 2,
    status: "low"
  }, null, { query, notificationWriter });
  assert.equal(notices.length, 2);
});

test("stock finalization and recovery synchronize aggregate low-stock alerts", async () => {
  const notices = [];
  const query = async sql => {
    if (/FROM inventory i[\s\S]*LEFT JOIN inventory_variants/i.test(sql)) {
      return [{
        item_name: "Balloon Set",
        quantity: 20,
        status: "available",
        variant_count: 2,
        lowest_variant_quantity: 1
      }];
    }
    if (/SELECT id[\s\S]*FROM notifications/i.test(sql)) return [];
    throw new Error("Unexpected aggregate inventory alert query");
  };

  await syncInventoryLowStockNotificationForItem(
    8,
    null,
    {
      query,
      notificationWriter: async notice => notices.push(notice)
    }
  );
  assert.equal(notices.length, 1);
  assert.equal(notices[0].ref_id, 8);
  assert.match(notices[0].message, /1 remaining/);

  for (const relativePath of [
    "../src/services/booking/booking-payments.js",
    "../src/services/sales/sales-order-payments.js",
    "../src/services/booking/booking-sale-product-restock.js"
  ]) {
    const source = fs.readFileSync(
      path.join(__dirname, relativePath),
      "utf8"
    );
    assert.match(
      source,
      /syncInventoryLowStockNotificationForItem/
    );
  }
});

test("every notification list/read/read-all/delete path applies the same visibility builder", () => {
  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../src/routes/notifications/notification-routes.js"
    ),
    "utf8"
  );
  const uses = source.match(/notificationVisibilityClause\(/g) || [];
  assert.ok(uses.length >= 5);
  assert.match(source, /publishToAdmin/);
  assert.match(source, /ADMINISTRATIVE_NOTIFICATION_TYPE/);
});

test("Account Management and administrative Activity UI are hidden and guarded for non-admin roles", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "../public/admin.html"),
    "utf8"
  );
  const session = fs.readFileSync(
    path.join(
      __dirname,
      "../public/js/admin/features/ops-session.js"
    ),
    "utf8"
  );
  const routing = fs.readFileSync(
    path.join(
      __dirname,
      "../public/js/admin/features/ops-routing.js"
    ),
    "utf8"
  );

  assert.match(html, /data-page-target="account-management" data-admin-role-only hidden/);
  assert.match(html, /id="activityScopeFilter"/);
  assert.match(html, />Performed By</);
  assert.match(session, /data-admin-role-only/);
  assert.match(routing, /pageName === "account-management"[\s\S]*?role\) !== "admin"/);
});
