const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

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

const htmlFiles = walk(publicRoot, new Set([".html"]));
const frontendFiles = walk(publicRoot, new Set([".html", ".js"]));

test("1. public markup contains no executable inline event attributes", () => {
  const inlineEvent = /\s(on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*')/gi;
  const findings = frontendFiles.flatMap(file => {
    const matches = [...fs.readFileSync(file, "utf8").matchAll(inlineEvent)];
    return matches.map(match => `${path.relative(root, file)}:${match[1]}`);
  });
  assert.deepEqual(findings, []);
});

test("2. application pages and generated markup contain no executable inline scripts", () => {
  const inlineScript = /<script(?![^>]*\bsrc=)(?![^>]*\btype=["']application\/(?:json|ld\+json)["'])[^>]*>/gi;
  const findings = frontendFiles.flatMap(file => {
    const matches = [...fs.readFileSync(file, "utf8").matchAll(inlineScript)];
    return matches.map(() => path.relative(root, file));
  });
  assert.deepEqual(findings, []);
});

test("3. application frontend contains no dynamic-code escape hatches", () => {
  const source = frontendFiles.map(file => fs.readFileSync(file, "utf8")).join("\n");
  assert.doesNotMatch(source, /javascript:/i);
  assert.doesNotMatch(source, /\beval\s*\(/);
  assert.doesNotMatch(source, /\bnew\s+Function\b/);
  assert.doesNotMatch(source, /setTimeout\s*\(\s*["']/);
  assert.doesNotMatch(source, /setInterval\s*\(\s*["']/);
  assert.doesNotMatch(source, /\.setAttribute\s*\(\s*["']on[a-z]+/i);
  assert.doesNotMatch(source, /\.on(?:click|change|submit|input|load|error|keyup|keydown|keypress|mouseover|mouseout|focus|blur)\s*=/i);
});

test("4. every HTML script tag is external or inert data", () => {
  for (const file of htmlFiles) {
    const source = fs.readFileSync(file, "utf8");
    const tags = [...source.matchAll(/<script\b([^>]*)>/gi)];
    for (const [, attributes] of tags) {
      assert.ok(
        /\bsrc\s*=/.test(attributes) || /\btype\s*=\s*["']application\/(?:json|ld\+json)["']/.test(attributes),
        `${path.relative(root, file)} contains an executable inline script tag`
      );
    }
  }
});

test("5. CSP enforces external scripts without unsafe inline or eval", () => {
  const source = read("src/middleware/security.js");
  const policyEntries = [...source.matchAll(/^\s*"([a-z-]+)\s+([^"]+)"[,]?$/gm)];
  const directives = new Map(policyEntries.map(([, name, value]) => [name, value]));

  assert.equal(directives.get("default-src"), "'self'");
  assert.equal(directives.get("object-src"), "'none'");
  assert.equal(directives.get("base-uri"), "'self'");
  assert.equal(directives.get("frame-ancestors"), "'none'");
  assert.equal(directives.get("frame-src"), "'none'");
  assert.ok(directives.has("script-src"));
  assert.doesNotMatch(directives.get("script-src"), /'unsafe-inline'|'unsafe-eval'|\*/);
  assert.match(directives.get("script-src"), /'self'/);
  assert.equal((source.match(/Content-Security-Policy/g) || []).length, 1);
});

test("6. CSP external origins match resources actually used by public pages", () => {
  const source = read("src/middleware/security.js");
  assert.match(source, /script-src[^\n]+https:\/\/cdnjs\.cloudflare\.com[^\n]+https:\/\/cdn\.jsdelivr\.net/);
  assert.match(source, /style-src[^\n]+https:\/\/fonts\.googleapis\.com/);
  assert.match(source, /font-src[^\n]+https:\/\/fonts\.gstatic\.com/);
  assert.match(source, /img-src[^\n]+https:\/\/images\.unsplash\.com/);
  assert.match(source, /connect-src 'self' https:\/\/cdn\.jsdelivr\.net/);
  assert.doesNotMatch(source, /connect-src[^\n]+\*/);
  assert.equal((source.match(/connect-src[^\n]+https:\/\/cdn\.jsdelivr\.net/g) || []).length, 1);
});

test("7. declarative action layer handles navigation, auth, quantity, and input actions", () => {
  const listeners = new Map();
  const calls = [];
  const document = {
    addEventListener(name, handler) {
      listeners.set(name, handler);
    },
    getElementById() {
      return null;
    }
  };
  const context = vm.createContext({
    document,
    setTimeout,
    showSection: (...args) => calls.push(["showSection", ...args]),
    doLogin: (...args) => calls.push(["doLogin", ...args]),
    changeQty: (...args) => calls.push(["changeQty", ...args])
  });
  vm.runInContext(read("public/js/customer/core/actions.js"), context);

  function actionElement(action, args = []) {
    const attributes = new Map([["data-csp-click", action]]);
    args.forEach(({ value, kind }, index) => {
      attributes.set(`data-csp-arg-${index}`, String(value));
      attributes.set(`data-csp-arg-${index}-kind`, kind);
    });
    return {
      dataset: {},
      value: "",
      closest() {
        return this;
      },
      hasAttribute(name) {
        return attributes.has(name);
      },
      getAttribute(name) {
        return attributes.get(name) ?? null;
      }
    };
  }

  listeners.get("click")({ type: "click", target: actionElement("showSection", [
    { value: "guest", kind: "string" },
    { value: "packages", kind: "string" }
  ]) });
  listeners.get("click")({ type: "click", target: actionElement("doLogin") });
  listeners.get("click")({ type: "click", target: actionElement("changeQty", [
    { value: "item-7", kind: "string" },
    { value: "-1", kind: "number" }
  ]) });

  assert.deepEqual(calls, [
    ["showSection", "guest", "packages"],
    ["doLogin"],
    ["changeQty", "item-7", -1]
  ]);
});

test("8. every declarative Customer action is explicitly supported", () => {
  const actionSource = read("public/js/customer/core/actions.js");
  const direct = new Set([...actionSource.matchAll(/^\s{4}([A-Za-z_$][\w$]*):\s*\(/gm)].map(match => match[1]));
  const special = new Set([
    "applyCustomPackageCompositionChange",
    "clickElement",
    "focusElement",
    "navigateCustomerAndCloseDrops",
    "sanitizeCustomerPhone",
    "scrollElement",
    "showGuestHomeAndScroll",
    "syncHostChoice"
  ]);
  const values = frontendFiles.flatMap(file => {
    const source = fs.readFileSync(file, "utf8");
    return [...source.matchAll(/data-csp-(?:click|change|input|keydown|keyup|keypress|submit)="([^"]+)"/g)]
      .map(match => match[1]);
  });

  for (const action of values) {
    const normalized = action.startsWith("closeAlertThen:")
      ? action.slice("closeAlertThen:".length)
      : action;
    assert.ok(direct.has(normalized) || special.has(action), `Unsupported declarative action: ${action}`);
  }
});

test("9. standalone pages use external scripts and direct event wiring", () => {
  const pages = [
    ["public/reset-password.html", "./js/reset-password.js"],
    ["public/staff-scan.html", "./js/staff-scan.js"],
    ["public/verify-booking.html", "./js/verify-booking.js"]
  ];
  for (const [file, script] of pages) {
    assert.match(read(file), new RegExp(`<script src=["']${script.replaceAll(".", "\\.")}["']><\\/script>`));
  }
  const verify = read("public/js/verify-booking.js");
  assert.match(verify, /deliver-btn["']\)\?\.addEventListener\(["']click["'], markReleased\)/);
  assert.match(verify, /return-btn["']\)\?\.addEventListener\(["']click["'], markReturned\)/);
  assert.match(verify, /manual-payment-btn["']\)\?\.addEventListener\(["']click["'], recordManualPayment\)/);
});

test("10. print views no longer inject executable script blocks", () => {
  const receipts = read("public/js/customer/features/receipts.js");
  const ledger = read("public/js/admin/features/ops-ledger.js");
  assert.doesNotMatch(receipts, /<script|window\.onload|window\.onafterprint/i);
  assert.doesNotMatch(ledger, /<script|window\.print\(\)\s*<\/script/i);
  assert.match(receipts, /addEventListener\("afterprint"/);
  assert.match(ledger, /addEventListener\("load"[\s\S]*?win\.print\(\)/);
  assert.match(ledger, /addEventListener\("afterprint"/);
});

test("11. Customer action layer loads after its authoritative feature functions", () => {
  const index = read("public/index.html");
  assert.ok(index.indexOf("./js/customer/app.js") < index.indexOf("./js/customer/core/actions.js"));
  assert.ok(index.indexOf("./js/customer/core/preload.js") < index.indexOf("./css/style.css"));
});

test("12. global security middleware emits one hardened CSP header", () => {
  const { applyGlobalSecurityHeaders } = require("../src/middleware/security");
  const headers = new Map();
  let nextCalled = false;
  applyGlobalSecurityHeaders(
    { secure: false },
    { setHeader(name, value) { headers.set(name, value); } },
    () => { nextCalled = true; }
  );

  const policy = headers.get("Content-Security-Policy");
  assert.equal(nextCalled, true);
  assert.equal([...headers.keys()].filter(name => name === "Content-Security-Policy").length, 1);
  assert.match(policy, /(?:^|; )script-src 'self'/);
  assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'|script-src[^;]*'unsafe-eval'/);
  assert.match(policy, /(?:^|; )object-src 'none'(?:;|$)/);
  assert.match(policy, /(?:^|; )base-uri 'self'(?:;|$)/);
});
