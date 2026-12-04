const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function read(relativePath) {
  return fs.readFileSync(
    path.join(__dirname, "..", relativePath),
    "utf8"
  );
}

test(
  "admin inbox query orders by actual latest message time with request-created fallback",
  () => {
    const source = read(
      "src/routes/custom-requests/custom-item-request-admin-list-routes.js"
    );

    assert.match(
      source,
      /FROM custom_request_messages m[\s\S]*?m\.created_at DESC,[\s\S]*?m\.id DESC[\s\S]*?AS last_message_at/
    );
    assert.match(
      source,
      /COALESCE\([\s\S]*?m\.created_at[\s\S]*?r\.created_at[\s\S]*?\) AS last_message_at/
    );
    assert.match(
      source,
      /ORDER BY\s+last_message_at DESC,\s+r\.id DESC/
    );
    assert.doesNotMatch(
      source,
      /ORDER BY\s+CASE\s+WHEN r\.admin_viewed_at IS NULL/
    );
  }
);

test(
  "Messenger-style order handles admin and customer messages without changing selection or status",
  () => {
    const source = read(
      "public/js/admin/features/ops-request-desk.js"
    );

    const context = vm.createContext({
      console,
      URL,
      window: {
        location: {
          origin: "https://example.test"
        }
      },
      document: {
        addEventListener() {},
        querySelector() { return null; }
      },
      globalThis: null,
      appState: {
        data: {
          requests: [],
          customers: []
        },
        currentPage: "requests"
      },
      PartyShopBusinessTime: {
        parseInstant(value) {
          return new Date(value);
        }
      },
      asArray(value) {
        return Array.isArray(value)
          ? value
          : [];
      },
      firstValue(object, keys, fallback = "") {
        for (const key of keys) {
          if (
            object?.[key] !== undefined &&
            object?.[key] !== null
          ) {
            return object[key];
          }
        }
        return fallback;
      }
    });
    context.globalThis = context;

    vm.runInContext(
      `${source}\n` +
      "globalThis.__sortRequests = sortCustomRequestsByLatestActivity;",
      context
    );

    const initial = [
      {
        id: 1,
        name: "Request A",
        last_message: "A message",
        last_message_at:
          "2026-09-14T15:41:00.000Z",
        status: "pending",
        is_admin_unread: 0
      },
      {
        id: 2,
        name: "Request B",
        last_message: "B message",
        last_message_at:
          "2026-09-14T15:40:00.000Z",
        status: "approved",
        is_admin_unread: 0
      },
      {
        id: 3,
        name: "Request C",
        last_message: "old message",
        last_message_at:
          "2026-09-14T12:10:00.000Z",
        status: "reviewed",
        is_admin_unread: 0
      }
    ];

    const selectedRequestId = "3";
    let ordered = context.__sortRequests(initial);
    assert.deepEqual(
      Array.from(
        ordered,
        request => request.id
      ),
      [1, 2, 3]
    );

    const afterAdminReply = ordered.map(request =>
      request.id === 3
        ? {
            ...request,
            last_message: "new admin reply",
            last_message_at:
              "2026-09-14T15:45:00.000Z"
          }
        : request
    );

    ordered = context.__sortRequests(
      afterAdminReply
    );

    assert.deepEqual(
      Array.from(
        ordered,
        request => request.id
      ),
      [3, 1, 2]
    );
    assert.equal(selectedRequestId, "3");
    assert.equal(
      ordered[0].last_message,
      "new admin reply"
    );
    assert.equal(ordered[0].status, "reviewed");

    const afterCustomerMessage = ordered.map(
      request => request.id === 2
        ? {
            ...request,
            last_message:
              "new customer message",
            last_message_at:
              "2026-09-14T15:46:00.000Z",
            is_admin_unread: 1
          }
        : request
    );

    ordered = context.__sortRequests(
      afterCustomerMessage
    );

    assert.deepEqual(
      Array.from(
        ordered,
        request => request.id
      ),
      [2, 3, 1]
    );
    assert.equal(
      ordered[0].last_message,
      "new customer message"
    );
    assert.equal(ordered[0].is_admin_unread, 1);
    assert.equal(ordered[0].status, "approved");
    assert.equal(
      new Set(
        ordered.map(request => request.id)
      ).size,
      ordered.length
    );
  }
);

test(
  "post-send and SSE refreshes reorder while retaining the active request ID",
  () => {
    const source = read(
      "public/js/admin/features/ops-request-desk.js"
    );

    const sendStart = source.indexOf(
      "async function sendAdminCustomRequestMessage"
    );
    const sendEnd = source.indexOf(
      "function openAdminCustomRequestImage",
      sendStart
    );
    const sendSource = source.slice(
      sendStart,
      sendEnd
    );

    assert.match(
      sendSource,
      /await loadRequests\(\);[\s\S]*?await refreshActiveAdminCustomRequest\(\s*id\s*\)/
    );
    assert.doesNotMatch(
      sendSource,
      /await viewRequestDetails\(id\)/
    );

    assert.match(
      source,
      /const activeId = String\(adminCustomRequestActiveId \|\| ""\)/
    );
    assert.match(
      source,
      /partyshop:realtime[\s\S]*?type\.startsWith\("custom_request\."\)/
    );
    assert.match(
      source,
      /if \(appState\.currentPage === "requests"\) \{\s*await loadRequests\(\)/
    );
    assert.doesNotMatch(
      source,
      /setInterval\([\s\S]{0,120}loadRequests/
    );
  }
);
