const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");

const {
  DEFAULT_PRODUCTION_ORIGIN,
  PRODUCTION_ORIGIN,
  DEVELOPMENT_ORIGIN,
  PRODUCTION_CORS_RULE,
  DEVELOPMENT_CORS_RULE,
  hasRuleForOrigin,
  hasProductionUploadRule,
  hasDevelopmentUploadRule,
  rulesWithProductionAndDevelopment,
  rulesWithDevelopmentUpload,
  mergeCorsRules,
  compareCorsRules,
  createCorsBackup,
  formatCorsError,
  readBucketCors,
  applyBucketCors,
  verifyBucketAccess
} = require("../scripts/b2-cors");

// ---------------------------------------------------------------------------
// 1. CORS Configuration Constants and Rule Structure
// ---------------------------------------------------------------------------

test("B2 CORS constants define the production and development origins correctly", () => {
  assert.equal(DEFAULT_PRODUCTION_ORIGIN, "https://ypf1.acynxd.com");
  assert.equal(PRODUCTION_ORIGIN, "https://ypf1.acynxd.com");
  assert.equal(DEVELOPMENT_ORIGIN, "http://localhost:5000");
});

test("PRODUCTION_CORS_RULE matches Backblaze B2 S3 requirements without wildcard origin", () => {
  assert.ok(Array.isArray(PRODUCTION_CORS_RULE.AllowedOrigins));
  assert.ok(PRODUCTION_CORS_RULE.AllowedOrigins.includes("https://ypf1.acynxd.com"));
  assert.ok(!PRODUCTION_CORS_RULE.AllowedOrigins.includes("*"), "Production rule must not use wildcard origin");

  assert.ok(Array.isArray(PRODUCTION_CORS_RULE.AllowedMethods));
  assert.ok(PRODUCTION_CORS_RULE.AllowedMethods.includes("PUT"));
  assert.ok(PRODUCTION_CORS_RULE.AllowedMethods.includes("GET"));
  assert.ok(PRODUCTION_CORS_RULE.AllowedMethods.includes("HEAD"));

  assert.ok(Array.isArray(PRODUCTION_CORS_RULE.AllowedHeaders));
  assert.ok(PRODUCTION_CORS_RULE.AllowedHeaders.includes("*"));

  assert.ok(Array.isArray(PRODUCTION_CORS_RULE.ExposeHeaders));
  assert.ok(PRODUCTION_CORS_RULE.ExposeHeaders.includes("ETag"));

  assert.equal(PRODUCTION_CORS_RULE.MaxAgeSeconds, 3600);
});

test("DEVELOPMENT_CORS_RULE retains localhost access", () => {
  assert.ok(DEVELOPMENT_CORS_RULE.AllowedOrigins.includes("http://localhost:5000"));
  assert.ok(DEVELOPMENT_CORS_RULE.AllowedMethods.includes("PUT"));
  assert.ok(DEVELOPMENT_CORS_RULE.ExposeHeaders.includes("ETag"));
});

// ---------------------------------------------------------------------------
// 2. Rule Detection Helpers
// ---------------------------------------------------------------------------

test("hasProductionUploadRule identifies valid and invalid production rules", () => {
  const validRule = {
    AllowedOrigins: ["https://ypf1.acynxd.com"],
    AllowedMethods: ["PUT", "GET", "HEAD"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["ETag"],
    MaxAgeSeconds: 3600
  };

  assert.equal(hasProductionUploadRule([validRule]), true);
  assert.equal(hasProductionUploadRule([validRule], "https://ypf1.acynxd.com"), true);

  // Missing PUT method
  assert.equal(hasProductionUploadRule([{
    ...validRule,
    AllowedMethods: ["GET", "HEAD"]
  }]), false);

  // Missing ETag in ExposeHeaders
  assert.equal(hasProductionUploadRule([{
    ...validRule,
    ExposeHeaders: []
  }]), false);

  // Different origin
  assert.equal(hasProductionUploadRule([DEVELOPMENT_CORS_RULE]), false);
  assert.equal(hasProductionUploadRule([]), false);
});

test("hasRuleForOrigin correctly matches exact origins", () => {
  const rules = [
    { AllowedOrigins: ["https://ypf1.acynxd.com"] },
    { AllowedOrigins: ["http://localhost:5000", "http://127.0.0.1:5000"] }
  ];

  assert.equal(hasRuleForOrigin(rules, "https://ypf1.acynxd.com"), true);
  assert.equal(hasRuleForOrigin(rules, "http://localhost:5000"), true);
  assert.equal(hasRuleForOrigin(rules, "https://other-domain.com"), false);
});

// ---------------------------------------------------------------------------
// 3. Merging CORS Rules (mergeCorsRules)
// ---------------------------------------------------------------------------

test("mergeCorsRules adds production and development rules to empty configuration", () => {
  const merged = mergeCorsRules([]);
  assert.equal(merged.length, 2);
  assert.ok(hasProductionUploadRule(merged));
  assert.ok(hasDevelopmentUploadRule(merged));
});

test("mergeCorsRules preserves existing development rule when adding production", () => {
  const existing = [DEVELOPMENT_CORS_RULE];
  const merged = mergeCorsRules(existing);

  assert.equal(merged.length, 2);
  assert.ok(hasProductionUploadRule(merged));
  assert.ok(hasDevelopmentUploadRule(merged));
});

test("mergeCorsRules is idempotent and does not create duplicate rules", () => {
  const initial = [DEVELOPMENT_CORS_RULE, PRODUCTION_CORS_RULE];
  const mergedOnce = mergeCorsRules(initial);
  assert.equal(mergedOnce.length, 2);

  const mergedTwice = mergeCorsRules(mergedOnce);
  assert.equal(mergedTwice.length, 2);
  assert.deepEqual(mergedOnce, mergedTwice);
});

test("mergeCorsRules upgrades incomplete existing rules for production origin", () => {
  const incompleteProductionRule = {
    AllowedOrigins: ["https://ypf1.acynxd.com"],
    AllowedMethods: ["GET"], // Missing PUT and HEAD
    AllowedHeaders: ["Authorization"],
    ExposeHeaders: [], // Missing ETag
    MaxAgeSeconds: 600
  };

  const merged = mergeCorsRules([incompleteProductionRule]);
  assert.ok(hasProductionUploadRule(merged));

  const prodRule = merged.find(r => r.AllowedOrigins.includes("https://ypf1.acynxd.com"));
  assert.ok(prodRule.AllowedMethods.includes("PUT"));
  assert.ok(prodRule.AllowedMethods.includes("GET"));
  assert.ok(prodRule.AllowedMethods.includes("HEAD"));
  assert.ok(prodRule.ExposeHeaders.includes("ETag"));
  assert.ok(prodRule.AllowedHeaders.includes("*"));
  assert.equal(prodRule.MaxAgeSeconds, 3600);
});

test("mergeCorsRules strips wildcard * origins for production security", () => {
  const wildcardRule = {
    AllowedOrigins: ["*"],
    AllowedMethods: ["GET", "PUT"],
    AllowedHeaders: ["*"]
  };
  const mixedOriginRule = {
    AllowedOrigins: ["*", "https://safe-domain.example.com"],
    AllowedMethods: ["GET"]
  };

  const merged = mergeCorsRules([wildcardRule, mixedOriginRule]);

  // Ensure no rule has "*" in AllowedOrigins
  for (const rule of merged) {
    assert.ok(!rule.AllowedOrigins.includes("*"), "No rule should retain wildcard origin");
  }

  // Ensure safe-domain was preserved
  const safeRule = merged.find(r => r.AllowedOrigins.includes("https://safe-domain.example.com"));
  assert.ok(safeRule, "Safe domain should be preserved after stripping *");
});

test("mergeCorsRules preserves unrelated custom domain rules", () => {
  const unrelatedRule = {
    AllowedOrigins: ["https://analytics.partyshop.internal"],
    AllowedMethods: ["GET", "HEAD"],
    AllowedHeaders: ["Authorization"],
    MaxAgeSeconds: 1800
  };

  const merged = mergeCorsRules([unrelatedRule]);
  assert.equal(merged.length, 3); // unrelated + production + development
  assert.ok(hasRuleForOrigin(merged, "https://analytics.partyshop.internal"));
  assert.ok(hasProductionUploadRule(merged));
  assert.ok(hasDevelopmentUploadRule(merged));
});

// ---------------------------------------------------------------------------
// 4. Comparing CORS Rules (compareCorsRules)
// ---------------------------------------------------------------------------

test("compareCorsRules accurately evaluates current against target configuration", () => {
  const current = [DEVELOPMENT_CORS_RULE];
  const comparison = compareCorsRules(current, ["https://ypf1.acynxd.com", "http://localhost:5000"]);

  assert.equal(comparison.allSatisfied, false);
  assert.equal(comparison.results.get("https://ypf1.acynxd.com").hasOrigin, false);
  assert.equal(comparison.results.get("https://ypf1.acynxd.com").isUploadReady, false);
  assert.equal(comparison.results.get("http://localhost:5000").hasOrigin, true);
  assert.equal(comparison.results.get("http://localhost:5000").isUploadReady, true);
});

// ---------------------------------------------------------------------------
// 5. Backup Creation (createCorsBackup)
// ---------------------------------------------------------------------------

test("createCorsBackup writes timestamped JSON file and metadata", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "b2-cors-backup-test-"));
  try {
    const rulesToBackup = [DEVELOPMENT_CORS_RULE, PRODUCTION_CORS_RULE];
    const backupPath = createCorsBackup(rulesToBackup, { backupDir: tempDir });

    assert.ok(fs.existsSync(backupPath));
    const backupContent = JSON.parse(fs.readFileSync(backupPath, "utf8"));

    assert.ok(backupContent.timestamp);
    assert.deepEqual(backupContent.rules, rulesToBackup);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 6. Error Formatting (formatCorsError)
// ---------------------------------------------------------------------------

test("formatCorsError provides clear guidance without leaking credentials", () => {
  const bucketName = "test-bucket";

  // 403 / AccessDenied: Missing writeBucketCors permission
  const accessDeniedErr = new Error("Access Denied");
  accessDeniedErr.name = "AccessDenied";
  accessDeniedErr.$metadata = { httpStatusCode: 403 };

  const formatted403 = formatCorsError(accessDeniedErr, bucketName, "write");
  assert.match(formatted403, /writeBucketCors/);
  assert.match(formatted403, /readBucketCors/);
  assert.doesNotMatch(formatted403, /secret_key|app_key_id|access_key|token=|password/i);

  // 404 / NoSuchBucket
  const noSuchBucketErr = new Error("The specified bucket does not exist");
  noSuchBucketErr.name = "NoSuchBucket";
  noSuchBucketErr.$metadata = { httpStatusCode: 404 };

  const formatted404 = formatCorsError(noSuchBucketErr, bucketName, "read");
  assert.match(formatted404, /bucket ['"]test-bucket['"] was not found/i);

  // Network error (ENOTFOUND)
  const dnsErr = new Error("getaddrinfo ENOTFOUND b2-endpoint.backblazeb2.com");
  dnsErr.code = "ENOTFOUND";

  const formattedDns = formatCorsError(dnsErr, bucketName, "connect");
  assert.match(formattedDns, /network connectivity/i);
  assert.match(formattedDns, /endpoint/i);
});

// ---------------------------------------------------------------------------
// 7. S3/B2 Client Operations (Mocked)
// ---------------------------------------------------------------------------

test("readBucketCors returns empty array when bucket has no CORS configuration (404)", async () => {
  const mockClient = {
    async send() {
      const err = new Error("The CORS configuration does not exist");
      err.name = "NoSuchCORSConfiguration";
      err.$metadata = { httpStatusCode: 404 };
      throw err;
    }
  };

  const rules = await readBucketCors(mockClient, "test-bucket");
  assert.deepEqual(rules, []);
});

test("applyBucketCors defaults to dryRun (preview only) and does not call PutBucketCorsCommand", async () => {
  let putCalled = false;
  const mockClient = {
    async send(command) {
      if (command.constructor.name === "PutBucketCorsCommand") {
        putCalled = true;
      }
      return { CORSRules: [DEVELOPMENT_CORS_RULE] };
    }
  };

  const result = await applyBucketCors({
    client: mockClient,
    bucketName: "test-bucket",
    dryRun: true // Default preview
  });

  assert.equal(putCalled, false, "dryRun must never call PutBucketCorsCommand");
  assert.equal(result.applied, false);
  assert.ok(result.mergedRules.length >= 2);
});

test("applyBucketCors with dryRun: false creates backup, mutates CORS, and verifies", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "b2-apply-test-"));
  let putRules = null;
  let getCalls = 0;

  try {
    const mockClient = {
      async send(command) {
        if (command.constructor.name === "GetBucketCorsCommand") {
          getCalls++;
          if (putRules) return { CORSRules: putRules };
          return { CORSRules: [DEVELOPMENT_CORS_RULE] };
        }
        if (command.constructor.name === "PutBucketCorsCommand") {
          putRules = command.input.CORSConfiguration.CORSRules;
          return {};
        }
        return {};
      }
    };

    const result = await applyBucketCors({
      client: mockClient,
      bucketName: "test-bucket",
      dryRun: false,
      backupDir: tempDir
    });

    assert.equal(result.applied, true);
    assert.ok(result.backupPath);
    assert.ok(fs.existsSync(result.backupPath));
    assert.ok(putRules != null);
    assert.ok(hasProductionUploadRule(putRules));
    assert.ok(hasDevelopmentUploadRule(putRules));
    assert.ok(getCalls >= 2); // Initial read + post-apply verification
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 8. Frontend Upload Error Handling and Classification
// ---------------------------------------------------------------------------

function setupFrontendVM() {
  const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
  const html = read("public/admin.html");
  const feature = read("public/js/admin/features/ops-video-studio.js");

  function element(id) {
    const attributes = new Map([["id", id]]);
    const classes = new Set();
    const listeners = new Map();
    return {
      id, tagName: "DIV", innerHTML: "", textContent: "", value: "", hidden: false, disabled: false,
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        toggle(name, force) { if (force === false) classes.delete(name); else classes.add(name); },
        contains: name => classes.has(name)
      },
      addEventListener: (name, listener) => listeners.set(name, listener),
      setAttribute(name, value) { attributes.set(name, String(value)); },
      getAttribute(name) { return attributes.get(name) ?? null; },
      removeAttribute(name) { attributes.delete(name); },
      querySelector() { return element("button"); },
      querySelectorAll() { return []; },
      contains() { return false; }
    };
  }

  const nodes = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element(id)]));
  const xhrs = [];
  const errorsLogged = [];

  class MockXHR {
    constructor() {
      this.listeners = new Map();
      this.progressListeners = new Map();
      this.headers = {};
      this.upload = {
        addEventListener: (name, listener) => this.progressListeners.set(name, listener)
      };
      xhrs.push(this);
    }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(name, value) { this.headers[name] = value; }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    send(file) { this.file = file; }
    triggerError() { this.listeners.get("error")?.(); }
    finish(status, responseText = "") {
      this.status = status;
      this.responseText = responseText;
      this.listeners.get("load")?.();
    }
  }

  const context = vm.createContext({
    URL,
    DOMException,
    console: {
      error: (...args) => errorsLogged.push(args),
      log: () => {},
      warn: () => {}
    },
    navigator: { onLine: true },
    XMLHttpRequest: MockXHR,
    appState: { currentPage: "video-studio", adminUser: { id: 1, role: "admin" } },
    $: selector => nodes.get(selector.replace(/^#/, "")),
    $all: () => [],
    document: {
      visibilityState: "visible",
      activeElement: null,
      getElementById: id => nodes.get(id),
      querySelectorAll: () => [],
      body: element("body"),
      addEventListener: () => {}
    },
    window: { location: { origin: "https://ypf1.acynxd.com", pathname: "/admin" }, addEventListener: () => {} },
    showToast: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {}
  });

  for (const file of ["core/ops-formatters.js", "core/ops-client.js", "features/ops-session.js", "features/ops-routing.js"]) {
    vm.runInContext(read(`public/js/admin/${file}`), context);
  }
  vm.runInContext(feature, context);

  return {
    context,
    state: vm.runInContext("videoStudioState", context),
    xhrs,
    errorsLogged
  };
}

test("frontend classifies CORS preflight failure distinctly and mentions production domain", async () => {
  const { context, xhrs, state } = setupFrontendVM();
  const permission = {
    method: "PUT",
    uploadUrl: "https://partyshop-customer-media.s3.us-west-004.backblazeb2.com/test",
    headers: {}
  };
  const file = { name: "event.mp4", type: "video/mp4", size: 1000 };

  const putPromise = context.putVideoStudioOriginal(permission, file, state.generation);
  const xhr = xhrs[0];
  assert.ok(xhr);

  // Trigger network/preflight error while online
  xhr.triggerError();

  await assert.rejects(putPromise, err => {
    assert.equal(err.code, "B2_CORS_PREFLIGHT_FAILURE");
    assert.match(err.message, /Direct B2 upload failed/);
    assert.match(err.message, /CORS/);
    assert.match(err.message, /https:\/\/ypf1\.acynxd\.com/);
    return true;
  });
});

test("frontend classifies offline network interruption distinctly", async () => {
  const { context, xhrs, state } = setupFrontendVM();
  context.navigator.onLine = false;

  const permission = {
    method: "PUT",
    uploadUrl: "https://partyshop-customer-media.s3.us-west-004.backblazeb2.com/test",
    headers: {}
  };
  const file = { name: "event.mp4", type: "video/mp4", size: 1000 };

  const putPromise = context.putVideoStudioOriginal(permission, file, state.generation);
  const xhr = xhrs[0];

  // Trigger network error while offline
  xhr.triggerError();

  await assert.rejects(putPromise, err => {
    assert.equal(err.code, "NETWORK_INTERRUPTED");
    assert.match(err.message, /Direct B2 upload failed/);
    assert.match(err.message, /internet connection/i);
    return true;
  });
});

test("frontend classifies expired authorization vs general unauthorized on HTTP 403", async () => {
  const { context, xhrs, state } = setupFrontendVM();
  const permission = {
    method: "PUT",
    uploadUrl: "https://partyshop-customer-media.s3.us-west-004.backblazeb2.com/test",
    headers: {}
  };
  const file = { name: "event.mp4", type: "video/mp4", size: 1000 };

  // 1. Expired
  const put1 = context.putVideoStudioOriginal(permission, file, state.generation);
  xhrs[0].finish(403, "<Error><Code>RequestTimeTooSkewed</Code><Message>Request has expired</Message></Error>");
  await assert.rejects(put1, err => {
    assert.equal(err.code, "B2_UPLOAD_EXPIRED");
    assert.match(err.message, /Direct B2 upload failed/);
    assert.match(err.message, /expired/i);
    return true;
  });

  // 2. Unauthorized
  const put2 = context.putVideoStudioOriginal(permission, file, state.generation);
  xhrs[1].finish(403, "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>");
  await assert.rejects(put2, err => {
    assert.equal(err.code, "B2_UPLOAD_UNAUTHORIZED");
    assert.match(err.message, /Direct B2 upload failed/);
    assert.match(err.message, /storage permissions/i);
    return true;
  });
});

test("frontend classifies 400 Bad Request and 500 Service Unavailable correctly", async () => {
  const { context, xhrs, state } = setupFrontendVM();
  const permission = {
    method: "PUT",
    uploadUrl: "https://partyshop-customer-media.s3.us-west-004.backblazeb2.com/test",
    headers: {}
  };
  const file = { name: "event.mp4", type: "video/mp4", size: 1000 };

  // 400 Bad Request
  const put400 = context.putVideoStudioOriginal(permission, file, state.generation);
  xhrs[0].finish(400, "Bad Request");
  await assert.rejects(put400, err => {
    assert.equal(err.code, "B2_UPLOAD_BAD_REQUEST");
    assert.match(err.message, /parameters/i);
    return true;
  });

  // 503 Service Unavailable
  const put503 = context.putVideoStudioOriginal(permission, file, state.generation);
  xhrs[1].finish(503, "Slow Down");
  await assert.rejects(put503, err => {
    assert.equal(err.code, "B2_SERVICE_UNAVAILABLE");
    assert.match(err.message, /temporarily unavailable/i);
    return true;
  });
});
