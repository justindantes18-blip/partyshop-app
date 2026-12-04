const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath => fs.readFileSync(path.join(root, relativePath), "utf8");
const markup = read("public/index.html");
const dashboard = read("public/js/customer/features/dashboard.js");
const navigation = read("public/js/customer/features/navigation.js");
const tour = read("public/js/customer/features/dashboard-tour.js");
const css = read("public/css/style.css");

test("customer dashboard tour uses the nine requested real targets in order", () => {
  const keys = [...tour.matchAll(/key: "([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(keys, [
    "packages",
    "services",
    "rentals-shop",
    "ai-chatbot",
    "ai-budget-estimator",
    "ai-custom-package-builder",
    "service-calendar",
    "bookings-orders",
    "requests-media"
  ]);

  for (const key of keys.filter(key => !["ai-budget-estimator", "ai-custom-package-builder", "service-calendar"].includes(key))) {
    assert.match(markup, new RegExp(`data-tour=["']${key}["']`));
  }
  assert.match(dashboard, /data-tour=["']ai-helper["']/);
  assert.match(dashboard, /customer-calendar-card["'] data-tour=["']service-calendar["']/);
});

test("welcome, nine accurate tooltip messages and completion copy are present", () => {
  assert.match(markup, /Welcome to YUS Party Favors/);
  assert.match(markup, /Take a quick tour of the tools that can help you plan and manage your celebration/);
  assert.match(markup, /You&apos;re ready to plan your celebration/);
  assert.match(markup, /Start Planning/);

  for (const title of [
    "Explore event packages",
    "Browse professional services",
    "Browse rentals and shop items",
    "Ask the AI chatbot",
    "Estimate your event budget",
    "Build a custom package with AI",
    "Check the service schedule",
    "Review bookings and orders",
    "Follow custom requests and media"
  ]) {
    assert.match(tour, new RegExp(title));
  }
});

test("tour persistence is customer-specific and replay remains available", () => {
  assert.match(tour, /yus_customer_dashboard_tour_/);
  assert.match(tour, /loggedInCustomer\(\)\?\.id/);
  assert.match(tour, /localStorage\.setItem\(key, status\)/);
  assert.match(tour, /sessionStorage\.setItem\(key, status\)/);
  assert.match(tour, /memoryStatuses\.set\(key, status\)/);
  assert.match(tour, /VALID_STATUSES/);
  assert.doesNotMatch(tour, /removeItem\(/);
  assert.match(markup, /id=["']customer-take-tour["'][^>]*>[\s\S]*?Take a Tour/);
  assert.match(tour, /custNav\(["']dashboard["']\)/);
});

test("tour navigation controls only change the configured spotlight step", () => {
  const nextBody = tour.match(/function nextStep\(\) \{([\s\S]*?)\n  \}/)?.[1] || "";
  const previousBody = tour.match(/function previousStep\(\) \{([\s\S]*?)\n  \}/)?.[1] || "";
  assert.match(nextBody, /showStep\(state\.index \+ 1\)/);
  assert.match(previousBody, /showStep\(state\.index - 1\)/);
  assert.doesNotMatch(nextBody, /custNav|\.click\(/);
  assert.doesNotMatch(previousBody, /custNav|\.click\(/);
  assert.match(tour, /handleProtectedTargetClick/);
  assert.match(tour, /event\.stopImmediatePropagation\(\)/);
  assert.match(tour, /availableSteps/);
});

test("mobile sidebar, focus handling, viewport positioning and reduced motion are supported", () => {
  assert.match(tour, /toggleCustomerSidebar\(true/);
  assert.match(tour, /scrollSidebarTargetIntoView/);
  assert.match(tour, /getBoundingClientRect\(\)/);
  assert.match(tour, /prefers-reduced-motion: reduce/);
  assert.match(tour, /trapTooltipFocus/);
  assert.match(tour, /event\.key === "Escape"/);
  assert.match(css, /\.customer-tour-focus-ring/);
  assert.match(css, /html\[data-theme="dark"\] \.customer-tour-tooltip/);
  assert.match(navigation, /CustomerDashboardTour\?\.onDashboardRendered\(\)/);
});
