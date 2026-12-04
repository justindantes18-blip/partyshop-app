const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const express = require("express");

// Stub only the database boundary. Exercise the real auth middleware, dbQuery,
// project services, router and centralized error handler without database writes.
let database;
const dbPath = require.resolve("../db");
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    query(sql, params, callback) {
      try {
        callback(null, database.query(sql, params));
      } catch (error) {
        callback(error);
      }
    }
  }
};

const { BACKOFFICE_ROLES } = require("../src/config/roles");
const { globalErrorHandler } = require("../src/middleware/errors");
const {
  preventAuthenticatedApiCaching,
  protectAuthenticatedApiWritesByOrigin
} = require("../src/middleware/security");
const {
  createVideoProjectRoutes
} = require("../src/routes/video-studio/video-project-routes");
const {
  videoProjectStoragePrefix
} = require("../src/services/video-studio/video-projects");

function createDatabase() {
  const state = {
    calls: [],
    projects: [],
    activities: [],
    bookings: new Set([41, 42]),
    users: new Map([
      [1, { id: 1, full_name: "Staff", role: "staff", status: "active" }],
      [2, { id: 2, full_name: "Owner", role: "owner", status: "active" }],
      [3, { id: 3, full_name: "Admin", role: "admin", status: "active" }],
      [4, { id: 4, full_name: "Customer", role: "customer", status: "active" }],
      [5, { id: 5, full_name: "Inactive", role: "staff", status: "inactive" }]
    ]),
    failure: null,
    query(sql, params) {
      this.calls.push({ sql, params });
      assert.equal((sql.match(/\?/g) || []).length, params.length);

      if (/FROM users/.test(sql)) {
        const user = this.users.get(params[0]);
        return user ? [{ ...user }] : [];
      }
      if (/INSERT INTO admin_activity_logs/.test(sql)) {
        this.activities.push(params);
        return { insertId: this.activities.length };
      }
      if (this.failure) throw this.failure;
      if (/FROM bookings/.test(sql)) {
        return this.bookings.has(params[0]) ? [{ id: params[0] }] : [];
      }
      if (/FROM video_projects/.test(sql)) {
        assert.doesNotMatch(sql, /SELECT\s+\*/);
        if (/WHERE id = \?/.test(sql)) {
          return this.projects.filter(project => project.id === params[0]);
        }
        assert.match(sql, /ORDER BY created_at DESC, id DESC/);
        return [...this.projects].sort((left, right) =>
          right.created_at.localeCompare(left.created_at) || right.id - left.id
        );
      }
      if (/FROM video_assets/.test(sql)) {
        assert.match(sql, /project_id = \? AND asset_role = 'original'/);
        return [];
      }
      if (/INSERT INTO video_projects/.test(sql)) {
        const id = this.projects.length + 1;
        const [project_name, purpose, booking_id, status, created_by] = params;
        this.projects.push({
          id, project_name, purpose, booking_id, status, created_by,
          created_at: "2026-09-06T00:00:00.000Z",
          updated_at: "2026-09-06T00:00:00.000Z",
          internal_secret: "must not be returned"
        });
        return { insertId: id };
      }
      if (/UPDATE video_projects/.test(sql)) {
        const row = this.projects.find(project => project.id === params.at(-1));
        const fields = sql.match(/SET ([\s\S]+?)\s+WHERE/)[1]
          .split(", ").map(field => field.split(" = ")[0]);
        assert.ok(fields.every(field =>
          ["project_name", "purpose", "booking_id"].includes(field)
        ));
        if (row) fields.forEach((field, index) => { row[field] = params[index]; });
        return { affectedRows: row ? 1 : 0 };
      }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
  return state;
}

async function setup(t) {
  database = createDatabase();
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const id = req.get("x-test-user");
    if (id) {
      req.session = {
        // An outdated session role must never override the current database role.
        user: { id: Number(id), role: "owner" },
        save(callback) { callback(); },
        destroy(callback) { callback(); }
      };
    }
    next();
  });
  app.use(preventAuthenticatedApiCaching);
  app.use(protectAuthenticatedApiWritesByOrigin);
  app.use("/api", createVideoProjectRoutes());
  app.use(globalErrorHandler);
  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const origin = `http://127.0.0.1:${server.address().port}`;

  return async function request(method, suffix = "", body, userId = 1, requestOrigin = origin) {
    const headers = { origin: requestOrigin };
    if (userId !== null) headers["x-test-user"] = String(userId);
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${origin}/api/video-studio/projects${suffix}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    return {
      status: response.status,
      headers: response.headers,
      body: await response.json()
    };
  };
}

const projectInput = { project_name: "  Birthday highlights  ", purpose: "customer_event" };

test("all project endpoints reject unauthenticated and non-back-office users", async t => {
  const request = await setup(t);
  for (const [method, suffix, body] of [
    ["GET", "", undefined],
    ["GET", "/1", undefined],
    ["GET", "/1/originals/1/content", undefined],
    ["POST", "", projectInput],
    ["PATCH", "/1", projectInput],
    ["DELETE", "/1", undefined]
  ]) {
    assert.equal((await request(method, suffix, body, null)).status, 401);
    assert.equal((await request(method, suffix, body, 4)).status, 403);
    assert.equal((await request(method, suffix, body, 5)).status, 403);
    assert.equal((await request(method, suffix, body, 999)).status, 401);
  }
  assert.ok(database.calls.every(call => /FROM users/.test(call.sql)));
});

test("existing back-office roles create drafts with the trusted creator and audit actor", async t => {
  const request = await setup(t);
  for (const user of database.users.values()) {
    if (!BACKOFFICE_ROLES.has(user.role) || user.status !== "active") continue;
    const result = await request("POST", "", {
      ...projectInput,
      created_by: 999,
      status: "completed",
      original_asset_id: 123,
      edited_asset_id: 456
    }, user.id);
    assert.equal(result.status, 201);
    assert.equal(result.body.project.created_by, user.id);
    assert.equal(result.body.project.status, "draft");
    assert.equal(result.body.project.project_name, "Birthday highlights");
    assert.equal(result.body.project.booking_id, null);
    assert.equal(result.body.project.original_asset_id, undefined);
    assert.equal(result.body.project.internal_secret, undefined);
    assert.equal(database.activities.at(-1)[0], user.id);
    assert.equal(database.activities.at(-1)[2], "add");
    assert.equal(database.activities.at(-1)[3], "video_studio");
  }
});

test("all purposes work, omitted purpose defaults to other, and bookings are optional", async t => {
  const request = await setup(t);
  for (const purpose of ["customer_event", "advertisement", "other"]) {
    const result = await request("POST", "", { ...projectInput, purpose, booking_id: null });
    assert.equal(result.status, 201);
    assert.equal(result.body.project.purpose, purpose);
    assert.equal(result.body.project.booking_id, null);
  }
  const defaults = await request("POST", "", { project_name: "Advertisement" });
  assert.equal(defaults.status, 201);
  assert.equal(defaults.body.project.purpose, "other");
  const linked = await request("POST", "", { ...projectInput, booking_id: "41" });
  assert.equal(linked.status, 201);
  assert.equal(linked.body.project.booking_id, 41);
});

test("invalid names, purposes and request bodies fail before writing", async t => {
  const request = await setup(t);
  for (const project_name of ["", "   ", "x".repeat(256), "bad\nname", 123, {}, null]) {
    assert.equal((await request("POST", "", { ...projectInput, project_name })).status, 400);
  }
  for (const purpose of ["invalid", "ADVERTISEMENT", "", null, [], {}, 3]) {
    assert.equal((await request("POST", "", { ...projectInput, purpose })).status, 400);
  }
  for (const body of [undefined, [], {}]) {
    assert.equal((await request("POST", "", body)).status, 400);
  }
  assert.equal(database.projects.length, 0);
  assert.equal(database.activities.length, 0);
  assert.equal((await request("POST", "", {
    project_name: "x".repeat(255), purpose: " other "
  })).status, 201);
});

test("invalid or nonexistent booking IDs are rejected on creation and update", async t => {
  const request = await setup(t);
  await request("POST", "", projectInput);
  for (const booking_id of [999, 0, -1, 1.2, true, [], [41], {}, { toString: null, valueOf: null }, "", "1e2", "0x29", "41 OR 1=1", 2147483648]) {
    assert.equal((await request("POST", "", { ...projectInput, booking_id })).status, 400);
    assert.equal((await request("PATCH", "/1", { booking_id })).status, 400);
  }
  assert.equal(database.projects.length, 1);
  assert.equal(database.projects[0].booking_id, null);
  assert.equal(database.activities.length, 1);
});

test("listing and detail return only project fields in a stable envelope", async t => {
  const request = await setup(t);
  assert.deepEqual((await request("GET")).body, { projects: [] });
  await request("POST", "", projectInput);
  await request("POST", "", { project_name: "Second project" });
  const listed = await request("GET");
  assert.equal(listed.status, 200);
  assert.equal(listed.headers.get("cache-control"), "no-store");
  assert.deepEqual(listed.body.projects.map(project => project.id), [2, 1]);
  const detail = await request("GET", "/1");
  assert.equal(detail.status, 200);
  assert.deepEqual(detail.body.original_assets, []);
  assert.deepEqual(detail.body.project, listed.body.projects[1]);
  assert.deepEqual(Object.keys(detail.body.project).sort(), [
    "id", "project_name", "purpose", "booking_id", "status", "created_by", "created_at", "updated_at", "preview_original_asset_id", "has_active_processing"
  ].sort());
  assert.equal(detail.body.project.has_active_processing, false);
  assert.equal(JSON.stringify(listed.body).includes("internal_secret"), false);
});

test("project responses expose only an authoritative active-processing boolean", async t => {
  const request = await setup(t);
  await request("POST", "", projectInput);
  database.projects[0].has_active_processing = 1;
  const detail = await request("GET", "/1");
  assert.equal(detail.body.project.has_active_processing, true);
  const select = database.calls.find(call => /EXISTS \(SELECT 1 FROM video_processing_jobs/.test(call.sql));
  assert.ok(select);
  assert.match(select.sql, /status IN \('queued', 'processing'\)/);
  assert.equal(JSON.stringify(detail.body).includes("video_processing_jobs"), false);
});

test("missing projects return 404 and malformed project IDs return 400", async t => {
  const request = await setup(t);
  for (const method of ["GET", "PATCH"]) {
    const body = method === "PATCH" ? projectInput : undefined;
    assert.equal((await request(method, "/999", body)).status, 404);
    for (const id of ["0", "-1", "1.2", "1e2", "2147483648", "1%20OR%201=1"]) {
      assert.equal((await request(method, `/${id}`, body)).status, 400);
    }
  }
  assert.equal(database.activities.length, 0);
});

test("partial metadata updates preserve omitted and protected fields and support unlinking", async t => {
  const request = await setup(t);
  await request("POST", "", { ...projectInput, booking_id: 41 });
  const changed = await request("PATCH", "/1", {
    project_name: "  Ad edit  ", purpose: "advertisement", booking_id: 42,
    id: 99, created_by: 3, status: "processing", original_asset_id: 3,
    edited_asset_id: 4, processing_job_id: 5, storage_key: "customers/secret",
    created_at: "2000-01-01", updated_at: "2000-01-01"
  }, 2);
  assert.equal(changed.status, 200);
  assert.equal(changed.body.project.project_name, "Ad edit");
  assert.equal(changed.body.project.purpose, "advertisement");
  assert.equal(changed.body.project.booking_id, 42);
  assert.equal(changed.body.project.created_by, 1);
  assert.equal(changed.body.project.status, "draft");
  assert.equal(changed.body.project.id, 1);
  assert.equal(changed.body.project.created_at, "2026-09-06T00:00:00.000Z");
  assert.equal(database.activities.at(-1)[0], 2);
  assert.equal(database.activities.at(-1)[2], "edit");
  const unlinked = await request("PATCH", "/1", { booking_id: null });
  assert.equal(unlinked.status, 200);
  assert.equal(unlinked.body.project.booking_id, null);
  assert.equal(unlinked.body.project.project_name, "Ad edit");
  assert.equal(unlinked.body.project.purpose, "advertisement");
  for (const body of [{}, { status: "completed", created_by: 3 }, { purpose: "bad" }, { project_name: "" }]) {
    assert.equal((await request("PATCH", "/1", body)).status, 400);
  }
  assert.equal(database.activities.length, 3);
});

test("SQL binds hostile text as values and never uses client keys as columns", async t => {
  const request = await setup(t);
  const hostileName = "x'); DROP TABLE video_projects; --";
  const created = await request("POST", "", { ...projectInput, project_name: hostileName });
  assert.equal(created.status, 201);
  const updated = await request("PATCH", "/1", {
    project_name: hostileName,
    "status = 'completed' --": "attack"
  });
  assert.equal(updated.status, 200);
  const writes = database.calls.filter(call => /^(INSERT INTO|UPDATE) video_projects/.test(call.sql));
  assert.equal(writes.length, 2);
  for (const call of writes) {
    assert.equal(call.sql.includes(hostileName), false);
    assert.equal(call.sql.includes("completed"), false);
    assert.equal(call.params[0], hostileName);
  }
  assert.match(writes[1].sql, /SET project_name = \?\s+WHERE id = \?/);
  assert.deepEqual(writes[1].params, [hostileName, 1]);
});

test("unexpected SQL errors are centrally logged and never exposed", async t => {
  const request = await setup(t);
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args));
  database.failure = Object.assign(new Error("SQL password=secret stack detail"), {
    code: "ER_BAD_FIELD_ERROR"
  });
  for (const [method, suffix, body] of [
    ["GET", "", undefined], ["GET", "/1", undefined],
    ["POST", "", projectInput], ["PATCH", "/1", projectInput]
  ]) {
    const result = await request(method, suffix, body);
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, { message: "An unexpected server error occurred." });
  }
  assert.equal(logged.length, 4);
  assert.equal(database.activities.length, 0);
});

test("existing origin protection rejects cross-origin writes", async t => {
  const request = await setup(t);
  for (const method of ["POST", "PATCH"]) {
    assert.equal((await request(
      method, method === "PATCH" ? "/1" : "", projectInput, 1, "https://untrusted.example"
    )).status, 403);
  }
  assert.equal(database.calls.length, 0);
});

test("storage prefix is isolated and server registration inherits existing security", () => {
  assert.equal(videoProjectStoragePrefix("41"), "ai-video-studio/projects/41/");
  for (const id of ["../41", "41/original", true, 0, 2147483648]) {
    assert.throws(() => videoProjectStoragePrefix(id), error => error.statusCode === 400);
  }
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  const registration = server.indexOf("createVideoProjectRoutes()");
  assert.ok(registration > server.indexOf("app.use(protectAuthenticatedApiWritesByOrigin)"));
  assert.ok(registration > server.indexOf("app.use(sessionMiddleware)"));
  assert.ok(registration < server.indexOf("app.use(globalErrorHandler)"));
});
