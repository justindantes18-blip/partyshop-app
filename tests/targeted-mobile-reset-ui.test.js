const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

test("mobile customer action buttons reset inherited flex growth", () => {
  const css = read("public/css/style.css");
  const mobileCss = css.slice(css.indexOf("@media (max-width: 560px)"));

  assert.match(mobileCss, /#view-customer \.customer-bookings-help-actions \{[\s\S]*?display: grid;[\s\S]*?grid-template-columns: 1fr;[\s\S]*?width: 100%;/);
  assert.match(mobileCss, /#view-customer \.customer-bookings-help-actions \.btn \{[\s\S]*?flex: none;[\s\S]*?min-height: 48px;[\s\S]*?height: auto;/);
  assert.match(mobileCss, /#view-customer \.customer-package-actions \.btn \{[\s\S]*?flex: none;[\s\S]*?min-height: 48px;[\s\S]*?height: auto;/);
  assert.match(mobileCss, /\.customer-cal-labels \{\s*display: none;/);
});

test("forgot and reset password controls start clear and neutral", () => {
  const indexHtml = read("public/index.html");
  const resetHtml = read("public/reset-password.html");
  const resetCss = read("public/css/reset-password.css");
  const resetJs = read("public/js/reset-password.js");

  assert.match(indexHtml, /id="forgot-email"[^>]*placeholder="Enter your email"|placeholder="Enter your email"[^>]*id="forgot-email"/);
  assert.match(resetCss, /\.password-toggle\{[\s\S]*?top:50%;[\s\S]*?transform:translateY\(-50%\);/);
  assert.match(resetHtml, /reset-password-strength-label">Not entered</);
  assert.match(resetJs, /strength === "empty"\s*\? "Not entered"/);
  assert.match(resetJs, /const shouldValidate = force \|\| input\.dataset\.validationTouched/);
});

test("management mobile safeguards remain present", () => {
  const css = read("public/css/admin.css");

  assert.match(css, /@media \(max-width: 920px\) \{[\s\S]*?\.bookings-kpis \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /@media \(max-width: 620px\) \{[\s\S]*?\.bookings-kpis \{\s*grid-template-columns: 1fr;/);
  assert.match(css, /\.topbar \.profile-btn \.profile-copy,[\s\S]*?display: none;/);
  assert.match(css, /\.ai-insights-header-actions #aiGeneratedAt \{[\s\S]*?word-break: normal;/);
});
