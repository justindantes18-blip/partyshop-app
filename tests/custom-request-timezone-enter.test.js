const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const projectRoot = path.resolve(__dirname, "..");
const publicRoot = path.join(projectRoot, "public");
const helperSource = fs.readFileSync(
  path.join(publicRoot, "js", "shared", "custom-request-helpers.js"),
  "utf8"
);

function loadHelpers(matchMedia) {
  const context = { Intl, Date };
  if (matchMedia) context.matchMedia = matchMedia;
  vm.createContext(context);
  vm.runInContext(helperSource, context);
  return context;
}

test("Custom Request timestamps are parsed as instants and displayed in Asia/Manila", () => {
  const { PartyShopBusinessTime: time } = loadHelpers();
  const legacyUtc = "2026-08-13 16:35:00";
  const explicitUtc = "2026-08-13T16:35:00.000Z";
  const explicitManila = "2026-08-14T00:35:00+08:00";

  assert.equal(time.timeZone, "Asia/Manila");
  assert.equal(time.parseInstant(legacyUtc).toISOString(), explicitUtc);
  assert.equal(time.parseInstant(explicitManila).toISOString(), explicitUtc);
  assert.equal(time.dateKey(explicitUtc), "2026-08-14");
  assert.match(time.formatShortTime(explicitUtc), /12:35\s*AM/i);
  assert.match(time.formatDate(explicitUtc), /August 14, 2026/i);
});

test("Today and Yesterday use the Manila calendar around UTC midnight", () => {
  const { PartyShopBusinessTime: time } = loadHelpers();
  const manilaNow = new Date("2026-08-13T16:40:00.000Z");

  assert.equal(
    time.formatDateSeparator("2026-08-13T16:35:00.000Z", manilaNow),
    "Today"
  );
  assert.equal(
    time.formatDateSeparator("2026-08-12T16:35:00.000Z", manilaNow),
    "Yesterday"
  );
});

test("date-only business fields are not accepted by the instant parser", () => {
  const { PartyShopBusinessTime: time } = loadHelpers();
  assert.equal(time.parseInstant("2026-08-14"), null);
});

test("composer keyboard helper sends only unmodified desktop Enter", () => {
  const desktop = loadHelpers().PartyShopMessageComposer;
  assert.equal(desktop.shouldSendOnEnter({ key: "Enter" }), true);
  assert.equal(desktop.shouldSendOnEnter({ key: "Enter", shiftKey: true }), false);
  assert.equal(desktop.shouldSendOnEnter({ key: "Enter", isComposing: true }), false);
  assert.equal(desktop.shouldSendOnEnter({ key: "a" }), false);

  const touchOnly = loadHelpers((query) => ({
    matches: query === "(pointer: coarse)"
  })).PartyShopMessageComposer;
  assert.equal(touchOnly.shouldSendOnEnter({ key: "Enter" }), false);
});

test("Custom Request routes transport UTC timestamps explicitly without changing event_date", () => {
  const routeNames = [
    "custom-item-request-create-routes.js",
    "custom-item-request-message-routes.js",
    "custom-item-request-admin-list-routes.js",
    "custom-item-request-admin-management-routes.js"
  ];

  for (const routeName of routeNames) {
    const source = fs.readFileSync(
      path.join(projectRoot, "src", "routes", "custom-requests", routeName),
      "utf8"
    );
    assert.doesNotMatch(source, /%Y-%m-%d %H:%i:%s/);
    assert.match(source, /%Y-%m-%dT%H:%i:%s\.000Z/);
  }

  const customerList = fs.readFileSync(
    path.join(projectRoot, "src", "routes", "custom-requests", "custom-item-request-create-routes.js"),
    "utf8"
  );
  assert.match(customerList, /r\.event_date,[\s\S]*?'%Y-%m-%d'[\s\S]*?AS event_date/);
});

test("both composers delegate Enter to their existing secured send function", () => {
  const customer = fs.readFileSync(path.join(publicRoot, "js", "customer", "app.js"), "utf8");
  const admin = fs.readFileSync(path.join(publicRoot, "js", "admin", "features", "ops-request-desk.js"), "utf8");

  assert.match(customer, /PartyShopMessageComposer\.shouldSendOnEnter\(event\)[\s\S]*?sendCustomChatMessage\(\)/);
  assert.match(admin, /PartyShopMessageComposer\.shouldSendOnEnter\(event\)[\s\S]*?sendAdminCustomRequestMessage\(requestId\)/);
  assert.match(customer, /if \(customRequestMessageSendPromise\) return customRequestMessageSendPromise/);
  assert.match(admin, /if \(adminCustomRequestMessagePromise\) return adminCustomRequestMessagePromise/);
});
