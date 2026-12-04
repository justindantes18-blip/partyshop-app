const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const publicRoot = path.join(root, "public");

function read(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function walk(directory, extensions) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(target, extensions);
    return extensions.has(path.extname(entry.name)) ? [target] : [];
  });
}

const frontendFiles = walk(publicRoot, new Set([".html", ".js"]));
const htmlFiles = walk(publicRoot, new Set([".html"]));
const cssFiles = walk(publicRoot, new Set([".css"]));

test("1. public and generated markup contain no inline style attributes", () => {
  const findings = frontendFiles.flatMap(file => {
    const source = fs.readFileSync(file, "utf8");
    return [...source.matchAll(/<[^>]*\sstyle\s*=/gis)].map(() => path.relative(root, file));
  });
  assert.deepEqual(findings, []);
});

test("2. public and generated markup contain no style blocks", () => {
  const findings = frontendFiles.filter(file => /<style\b/i.test(fs.readFileSync(file, "utf8")));
  assert.deepEqual(findings.map(file => path.relative(root, file)), []);
});

test("3. every local HTML stylesheet reference resolves to a CSS file", () => {
  for (const file of htmlFiles) {
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi)) {
      const href = match[1];
      if (/^(?:https?:)?\/\//i.test(href)) continue;
      const cleanHref = href.split(/[?#]/, 1)[0];
      const target = cleanHref.startsWith("/")
        ? path.join(publicRoot, cleanHref.slice(1))
        : path.resolve(path.dirname(file), cleanHref);
      assert.equal(path.extname(target), ".css", `${path.relative(root, file)}: ${href}`);
      assert.ok(fs.existsSync(target), `${path.relative(root, file)} references missing ${href}`);
    }
  }
});

test("4. standalone pages load their extracted stylesheets", () => {
  const expected = [
    ["public/reset-password.html", "./css/reset-password.css"],
    ["public/staff-scan.html", "./css/staff-scan.css"],
    ["public/verify-booking.html", "./css/verify-booking.css"]
  ];
  for (const [page, stylesheet] of expected) {
    assert.match(read(page), new RegExp(`href=["']${stylesheet.replaceAll(".", "\\.")}["']`));
  }
});

test("5. generated receipt and ledger documents load dedicated print CSS", () => {
  const receipts = read("public/js/customer/features/receipts.js");
  const ledger = read("public/js/admin/features/ops-ledger.js");
  assert.match(receipts, /\/css\/sales-receipt-print\.css/);
  assert.match(receipts, /\/css\/booking-receipt-print\.css/);
  assert.match(ledger, /\/css\/admin-print\.css/);
  for (const file of ["sales-receipt-print.css", "booking-receipt-print.css", "admin-print.css"]) {
    assert.ok(fs.existsSync(path.join(publicRoot, "css", file)), `Missing print stylesheet: ${file}`);
  }
});

test("6. CSP permits only self and Google Fonts styles", () => {
  const source = read("src/middleware/security.js");
  const styleDirective = source.match(/"style-src\s+([^"]+)"/)?.[1] || "";
  assert.equal(styleDirective, "'self' https://fonts.googleapis.com");
  assert.doesNotMatch(styleDirective, /'unsafe-inline'|data:|\*/);
});

test("7. retained CSSOM writes are restricted to computed layout values", () => {
  const writes = frontendFiles.flatMap(file => {
    const relative = path.relative(root, file).replaceAll("\\", "/");
    const source = fs.readFileSync(file, "utf8");
    return [...source.matchAll(/\.style\.(?:[A-Za-z_$][\w$]*)/g)].map(match => `${relative}:${match[0]}`);
  }).sort();
  assert.deepEqual(writes, [
    "public/js/admin/features/ops-intelligence.js:.style.removeProperty",
    "public/js/admin/features/ops-intelligence.js:.style.setProperty",
    "public/js/admin/features/ops-intelligence.js:.style.setProperty",
    "public/js/customer/app.js:.style.height",
    "public/js/customer/features/checkout.js:.style.setProperty",
    "public/js/customer/features/checkout.js:.style.setProperty",
    "public/js/customer/features/dashboard-tour.js:.style.height",
    "public/js/customer/features/dashboard-tour.js:.style.left",
    "public/js/customer/features/dashboard-tour.js:.style.left",
    "public/js/customer/features/dashboard-tour.js:.style.top",
    "public/js/customer/features/dashboard-tour.js:.style.top",
    "public/js/customer/features/dashboard-tour.js:.style.width",
    "public/js/customer/features/package-builder.js:.style.width",
    "public/js/customer/features/package-builder.js:.style.width",
    "public/js/shared/refund-chat.js:.style.height",
    "public/js/shared/refund-chat.js:.style.height",
    "public/js/shared/refund-chat.js:.style.height"
  ].sort());
  const source = frontendFiles.map(file => fs.readFileSync(file, "utf8")).join("\n");
  assert.doesNotMatch(source, /\.style\.cssText\b/);
  assert.doesNotMatch(source, /\.setAttribute\s*\(\s*["']style["']/i);
});

test("8. finite UI states use hidden, data attributes, or classes", () => {
  assert.match(read("public/js/customer/app.js"), /\.hidden\s*=/);
  assert.match(read("public/js/customer/features/auth.js"), /dataset\.strength\s*=/);
  assert.match(read("public/js/customer/app.js"), /classList\.add\(["']is-paused["']\)/);
  assert.match(read("public/js/customer/app.js"), /classList\.add\(["']field-attention["']\)/);
  const css = read("public/css/style.css");
  assert.match(css, /\.pwd-strength\[data-strength=["']strong["']\]/);
  assert.match(css, /\.toast-progress\.is-paused/);
  assert.match(css, /\.field-attention/);
});

test("9. theme, responsive, checkout, and modal rule families remain present", () => {
  const customer = read("public/css/style.css");
  const admin = read("public/css/admin.css");
  assert.match(customer, /html\[data-theme=["']dark["']\]/);
  assert.match(admin, /\.theme-option\.is-active/);
  assert.match(customer, /@media\s*\(max-width:/);
  assert.match(admin, /@media\s*\(max-width:/);
  assert.match(customer, /#cart-sidebar/);
  assert.match(customer, /\.checkout-/);
  assert.match(customer, /\.modal-overlay/);
});

test("10. fulfillment presentation stays external for management only", () => {
  const fulfillment = read("public/css/booking-fulfillment.css");
  assert.match(fulfillment, /\.booking-fulfillment-progress/);
  assert.match(fulfillment, /\.booking-fulfillment-item\.is-complete/);
  assert.match(fulfillment, /@media\s*\(max-width:/);
  assert.match(read("public/admin.html"), /\.\/css\/booking-fulfillment\.css/);
  assert.doesNotMatch(read("public/verify-booking.html"), /\/css\/booking-fulfillment\.css/);
});

test("11. important declarations are limited to the documented compatibility exceptions", () => {
  const findings = cssFiles.flatMap(file => {
    const count = (fs.readFileSync(file, "utf8").match(/!important\b/g) || []).length;
    return count ? [[path.relative(root, file).replaceAll("\\", "/"), count]] : [];
  });
  assert.deepEqual(findings, [
    ["public/css/admin-print.css", 2],
    ["public/css/admin.css", 8],
    ["public/css/style.css", 1],
    ["public/css/verify-booking.css", 1]
  ]);
});

test("12. every stylesheet has balanced rule braces", () => {
  for (const file of cssFiles) {
    const source = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    let depth = 0;
    for (const char of source) {
      if (char === "{") depth += 1;
      if (char === "}") depth -= 1;
      assert.ok(depth >= 0, `${path.relative(root, file)} closes a rule before it opens one`);
    }
    assert.equal(depth, 0, `${path.relative(root, file)} has unbalanced braces`);
  }
});
