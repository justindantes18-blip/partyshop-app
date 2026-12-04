const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "public/admin.html"), "utf8");
const css = fs.readFileSync(path.join(root, "public/css/admin.css"), "utf8");
const routing = fs.readFileSync(
  path.join(root, "public/js/admin/features/ops-routing.js"),
  "utf8"
);

const nav = html.match(/<nav class="sidebar-nav"[\s\S]*?<\/nav>/)?.[0] || "";

const expectedItems = [
  ["dashboard", "dashboard", "Dashboard"],
  ["bookings", "event_note", "Bookings & Rentals"],
  ["transactions", "receipt_long", "Transactions"],
  ["customers", "groups", "Customers"],
  ["requests", "assignment_add", "Custom Requests"],
  ["packages", "inventory_2", "Packages"],
  ["services", "design_services", "Services"],
  ["inventory", "inventory", "Rental Assets"],
  ["shop-items", "storefront", "Shop Products"],
  ["ai-workspace", "smart_toy", "AI Agent"],
  ["ai-caption", "auto_awesome", "AI Caption Generator"],
  ["video-studio", "movie_edit", "AI Video Studio"],
  ["ai", "query_stats", "AI Business Insights"],
  ["activity", "history", "Activity Logs"],
  ["settings", "store", "Shop Settings"]
];

test("admin sidebar has the requested semantic group labels in visual order", () => {
  const labels = [...nav.matchAll(
    /<h2 class="sidebar-nav-label"[^>]*>([^<]+)<\/h2>/g
  )].map(match => match[1].trim().toUpperCase());

  assert.deepEqual(labels, [
    "OVERVIEW",
    "BOOKING OPERATIONS",
    "OFFERINGS",
    "AI TOOLS",
    "ADMINISTRATION"
  ]);
  assert.doesNotMatch(nav, /<(?:a|button)[^>]*class="sidebar-nav-label"/);
});

test("all existing navigation targets and icons remain unique and correctly associated", () => {
  const items = [...nav.matchAll(
    /<button type="button" class="nav-item(?: is-active)?" data-page-target="([^"]+)"><span class="material-symbols-rounded">([^<]+)<\/span><span>([^<]+)<\/span><\/button>/g
  )].map(match => [match[1], match[2], match[3]]);

  assert.deepEqual(items, expectedItems);
  assert.equal(new Set(items.map(item => item[0])).size, expectedItems.length);
});

test("active-state routing still targets only navigation buttons", () => {
  assert.match(
    routing,
    /\$all\("\.nav-item"\)[\s\S]*?item\.dataset\.pageTarget === pageName/
  );
  assert.match(css, /\.nav-item\.is-active\s*\{/);
  assert.doesNotMatch(css, /\.sidebar-nav-label(?::hover|\.is-active|\.active)/);
});

test("sidebar labels stay compact while desktop and mobile scrolling remain enabled", () => {
  assert.match(css, /\.sidebar-nav-label\s*\{[\s\S]*?font-size:\s*11px;[\s\S]*?letter-spacing:\s*0\.14em;/);
  assert.match(css, /\.admin-sidebar\s*\{[\s\S]*?overflow:\s*hidden auto;/);
  assert.match(css, /@media \(max-width: 768px\)[\s\S]*?\.admin-sidebar\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?height:\s*100vh;/);
});
