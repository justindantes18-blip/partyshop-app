const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Management Console exposes a stateless editable caption workflow", () => {
  const html = read("public/admin.html");
  const script = read("public/js/admin/features/ops-media-caption.js");
  const routes = read("src/routes/ai/media-caption/admin-media-caption-routes.js");

  assert.match(html, /data-page-target="ai-caption"/);
  assert.match(html, /id="page-ai-caption"/);
  assert.match(html, /id="mediaCaptionResult"[^>]*>/);
  assert.doesNotMatch(html, /id="mediaCaptionResult"[^>]*(?:readonly|disabled)/);
  assert.match(script, /Regenerate Caption/);
  assert.doesNotMatch(html, /Copy Caption|Save Caption|Caption History|Publish to/);
  assert.match(script, /new FormData\(\)/);
  assert.match(script, /result\.value = String\(response\?\.caption/);
  assert.doesNotMatch(script, /clipboard|contextmenu/);
  assert.doesNotMatch(routes, /INSERT\s+INTO|UPDATE\s+[^\n]+SET|DELETE\s+FROM/i);
  assert.match(html, /What kind of caption do you need\?/);
  assert.match(html, /Event Highlights/);
  assert.match(html, /Thank You \/ Event Recap/);
  assert.doesNotMatch(html, /id="mediaCaptionProvider"/);
  assert.doesNotMatch(script, /#mediaCaptionProvider|response\?\.provider|response\?\.model/);
});

test("customer drawer surfaces follow existing live theme variables", () => {
  const css = read("public/css/admin.css");
  const panel = css.match(/\.customer-drawer-panel\s*\{([\s\S]*?)\}/)?.[1] || "";
  const history = css.match(/\.drawer-history article\s*\{([\s\S]*?)\}/)?.[1] || "";
  const footer = css.match(/\.customer-drawer-footer\s*\{([\s\S]*?)\}/)?.[1] || "";
  const app = read("public/js/admin/ops-app.js");

  assert.match(panel, /background:\s*var\(--card-bg-strong\)/);
  assert.match(history, /background:\s*var\(--table-row-bg\)/);
  assert.match(footer, /background:\s*var\(--surface-2\)/);
  assert.doesNotMatch(panel, /rgba\(10,\s*18,\s*33/);
  assert.doesNotMatch(history, /rgba\(5,\s*12,\s*26/);
  assert.doesNotMatch(footer, /rgba\(7,\s*15,\s*31/);
  assert.match(app, /document\.documentElement\?\.setAttribute\("data-theme", nextTheme\)/);
  assert.match(app, /document\.body\?\.setAttribute\("data-theme", nextTheme\)/);
});
