const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectVersionsCommand
} = require("@aws-sdk/client-s3");

const dbPath = require.resolve("../db");
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
const {
  createVideoProjectDeletionService,
  permanentlyDeleteVideoProjectStorage
} = require("../src/services/video-studio/video-project-deletion");
const { createVideoProjectRoutes } = require("../src/routes/video-studio/video-project-routes");
const { globalErrorHandler } = require("../src/middleware/errors");

function storageFixture() {
  const prefix = "ai-video-studio/projects/15/";
  const state = {
    uploads: [{ Key: `${prefix}originals/upload.mp4`, UploadId: "upload-1" }],
    entries: [
      { Key: `${prefix}originals/a.mp4`, VersionId: "v1" },
      { Key: `${prefix}thumbnails/a.jpg`, VersionId: "v2" },
      { Key: `${prefix}thumbnails/a.jpg`, VersionId: "marker-1" }
    ],
    commands: []
  };
  state.client = { async send(command) {
    state.commands.push(command);
    if (command instanceof ListMultipartUploadsCommand) return { Uploads: [...state.uploads], IsTruncated: false };
    if (command instanceof ListObjectVersionsCommand) return {
      Versions: state.entries.filter(entry => entry.VersionId !== "marker-1"),
      DeleteMarkers: state.entries.filter(entry => entry.VersionId === "marker-1"), IsTruncated: false
    };
    if (command instanceof AbortMultipartUploadCommand) {
      state.uploads = state.uploads.filter(upload => upload.UploadId !== command.input.UploadId); return {};
    }
    if (command instanceof DeleteObjectCommand) {
      state.entries = state.entries.filter(entry => entry.Key !== command.input.Key || entry.VersionId !== command.input.VersionId); return {};
    }
    throw new Error("unexpected B2 command");
  } };
  return state;
}

test("project cleanup aborts multipart uploads, permanently deletes versions and markers, then verifies the prefix", async () => {
  const state = storageFixture();
  const result = await permanentlyDeleteVideoProjectStorage(15, { client: state.client, bucketName: "private" });
  assert.equal(result.prefix, "ai-video-studio/projects/15/");
  assert.equal(result.abortedUploads, 1);
  assert.equal(result.deletedVersions, 3);
  assert.equal(state.uploads.length, 0);
  assert.equal(state.entries.length, 0);
  for (const command of state.commands.filter(command => command.input.Key)) {
    assert.match(command.input.Key, /^ai-video-studio\/projects\/15\//);
    assert.doesNotMatch(command.input.Key, /^customers\//);
  }
  const deletes = state.commands.filter(command => command instanceof DeleteObjectCommand);
  assert.ok(deletes.every(command => command.input.VersionId));
  assert.ok(state.commands.filter(command => command instanceof ListObjectVersionsCommand).length >= 2);
  assert.ok(state.commands.filter(command => command instanceof ListMultipartUploadsCommand).length >= 2);
});

test("existing project-prefix cleanup removes private analysis JSON and all historical versions", async () => {
  const state = storageFixture();
  const key = "ai-video-studio/projects/15/analysis/original-21.json";
  state.entries.push({ Key: key, VersionId: "analysis-v1" }, { Key: key, VersionId: "analysis-v2" });
  await permanentlyDeleteVideoProjectStorage(15, { client: state.client, bucketName: "private" });
  assert.equal(state.entries.length, 0);
  assert.deepEqual(state.commands.filter(command => command instanceof DeleteObjectCommand && command.input.Key === key)
    .map(command => command.input.VersionId), ["analysis-v1", "analysis-v2"]);
});

test("existing project-prefix cleanup removes edited video versions without a separate deletion workflow", async () => {
  const state = storageFixture();
  const key = "ai-video-studio/projects/15/edited/550e8400-e29b-41d4-a716-446655440000.mp4";
  state.entries.push({ Key: key, VersionId: "edited-v1" }, { Key: key, VersionId: "edited-v2" });
  await permanentlyDeleteVideoProjectStorage(15, { client: state.client, bucketName: "private" });
  assert.equal(state.entries.length, 0);
  assert.deepEqual(state.commands.filter(command => command instanceof DeleteObjectCommand && command.input.Key === key)
    .map(command => command.input.VersionId), ["edited-v1", "edited-v2"]);
});

test("project cleanup follows multipart and version pagination markers", async () => {
  const prefix = "ai-video-studio/projects/15/";
  let uploadPage = 0;
  let versionPage = 0;
  const commands = [];
  const client = { async send(command) {
    commands.push(command);
    if (command instanceof ListMultipartUploadsCommand) {
      uploadPage += 1;
      if (uploadPage === 1) return {
        Uploads: [{ Key: `${prefix}originals/one.mp4`, UploadId: "upload-1" }],
        IsTruncated: true, NextKeyMarker: `${prefix}originals/one.mp4`, NextUploadIdMarker: "upload-1"
      };
      if (uploadPage === 2) return {
        Uploads: [{ Key: `${prefix}originals/two.mp4`, UploadId: "upload-2" }], IsTruncated: false
      };
      return { Uploads: [], IsTruncated: false };
    }
    if (command instanceof ListObjectVersionsCommand) {
      versionPage += 1;
      if (versionPage === 1) return {
        Versions: [{ Key: `${prefix}originals/one.mp4`, VersionId: "version-1" }],
        DeleteMarkers: [], IsTruncated: true,
        NextKeyMarker: `${prefix}originals/one.mp4`, NextVersionIdMarker: "version-1"
      };
      if (versionPage === 2) return {
        Versions: [],
        DeleteMarkers: [{ Key: `${prefix}originals/two.mp4`, VersionId: "marker-2" }],
        IsTruncated: false
      };
      return { Versions: [], DeleteMarkers: [], IsTruncated: false };
    }
    if (command instanceof AbortMultipartUploadCommand || command instanceof DeleteObjectCommand) return {};
    throw new Error("unexpected B2 command");
  } };

  const result = await permanentlyDeleteVideoProjectStorage(15, { client, bucketName: "private" });
  assert.equal(result.abortedUploads, 2);
  assert.equal(result.deletedVersions, 2);
  const uploadPages = commands.filter(command => command instanceof ListMultipartUploadsCommand);
  const versionPages = commands.filter(command => command instanceof ListObjectVersionsCommand);
  assert.equal(uploadPages[1].input.KeyMarker, `${prefix}originals/one.mp4`);
  assert.equal(uploadPages[1].input.UploadIdMarker, "upload-1");
  assert.equal(versionPages[1].input.KeyMarker, `${prefix}originals/one.mp4`);
  assert.equal(versionPages[1].input.VersionIdMarker, "version-1");
});

function deletionFixture(statuses = []) {
  const state = { project: { id: 15, project_name: "Highlights", status: "draft" }, statuses, calls: [], cleaned: 0, logs: [] };
  const service = createVideoProjectDeletionService({
    runTransaction: work => work({}),
    queryTransaction: async (_connection, sql, params) => {
      state.calls.push({ sql, params });
      if (/DELETE FROM video_projects/.test(sql)) { state.project = null; return { affectedRows: 1 }; }
      if (/FROM video_projects/.test(sql)) return state.project ? [state.project] : [];
      if (/FROM video_processing_jobs/.test(sql)) return state.statuses.filter(status => ["queued", "processing"].includes(status)).map((_, id) => ({ id: id + 1 }));
      if (/DELETE FROM video_processing_jobs/.test(sql)) return { affectedRows: 2 };
      if (/DELETE FROM video_assets/.test(sql)) return { affectedRows: 3 };
      throw new Error("unexpected SQL");
    },
    cleanupStorage: async id => { assert.equal(id, 15); state.cleaned += 1; return { prefix: "ai-video-studio/projects/15/" }; },
    logError: (...args) => state.logs.push(args)
  });
  return { state, service };
}

test("queued and processing jobs block project deletion before B2 or database cleanup", async () => {
  for (const status of ["queued", "processing"]) {
    const { state, service } = deletionFixture([status]);
    await assert.rejects(service.remove(15), error => error.statusCode === 409 && /active video processing/.test(error.message));
    assert.equal(state.cleaned, 0);
    assert.ok(state.project);
    assert.equal(state.calls.some(call => /^DELETE/.test(call.sql)), false);
  }
});

test("failed and completed jobs permit storage-first dependent-row deletion with project locking", async () => {
  const { state, service } = deletionFixture(["failed", "probe_completed"]);
  const result = await service.remove(15);
  assert.equal(result.project.project_name, "Highlights");
  assert.equal(state.cleaned, 1);
  assert.equal(state.project, null);
  assert.match(state.calls[0].sql, /video_projects[\s\S]*FOR UPDATE/);
  assert.match(state.calls[1].sql, /status IN \('queued', 'processing'\)[\s\S]*FOR UPDATE/);
  assert.deepEqual(state.calls.filter(call => /^DELETE/.test(call.sql)).map(call => call.sql.match(/DELETE FROM (\w+)/)[1]), [
    "video_processing_jobs", "video_assets", "video_projects"
  ]);
});

test("missing projects return 404 and B2 cleanup failure never deletes database rows", async () => {
  const missing = deletionFixture();
  missing.state.project = null;
  await assert.rejects(missing.service.remove(15), error => error.statusCode === 404);
  const failed = deletionFixture();
  failed.service = createVideoProjectDeletionService({
    runTransaction: work => work({}),
    queryTransaction: async (_connection, sql) => {
      failed.state.calls.push({ sql });
      if (/FROM video_projects/.test(sql)) return [failed.state.project];
      if (/FROM video_processing_jobs/.test(sql)) return [];
      throw new Error("database deletion must not run");
    },
    cleanupStorage: async () => { throw Object.assign(new Error("Safe B2 cleanup failure"), { code: "B2_PROJECT_DELETE_FAILED" }); }
  });
  await assert.rejects(failed.service.remove(15), /Safe B2 cleanup failure/);
  assert.equal(failed.state.calls.some(call => /^DELETE/.test(call.sql)), false);
  assert.ok(failed.state.project);
});

test("malformed project IDs cannot produce a deletion prefix or reach B2", async () => {
  let reached = false;
  for (const id of [0, "../15", "15/originals", true, 2147483648]) {
    await assert.rejects(permanentlyDeleteVideoProjectStorage(id, {
      client: { async send() { reached = true; } }, bucketName: "private"
    }), error => error.statusCode === 400);
  }
  assert.equal(reached, false);
});

test("permanent B2 capability and verification failures are safe and never claim success", async () => {
  await assert.rejects(permanentlyDeleteVideoProjectStorage(15, {
    client: { async send(command) {
      if (command instanceof ListMultipartUploadsCommand) return { Uploads: [], IsTruncated: false };
      throw Object.assign(new Error("credential=secret"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
    } }, bucketName: "private"
  }), error => error.code === "B2_PROJECT_DELETE_FAILED" && !error.message.includes("secret"));

  const state = storageFixture();
  state.client.send = async command => {
    state.commands.push(command);
    if (command instanceof ListMultipartUploadsCommand) return { Uploads: [], IsTruncated: false };
    if (command instanceof ListObjectVersionsCommand) return { Versions: [{ Key: "ai-video-studio/projects/15/originals/a.mp4", VersionId: "v1" }], IsTruncated: false };
    if (command instanceof DeleteObjectCommand) return {};
  };
  await assert.rejects(permanentlyDeleteVideoProjectStorage(15, { client: state.client, bucketName: "private" }),
    error => error.code === "B2_PROJECT_DELETE_VERIFICATION_FAILED");
});

test("successful DELETE uses the authenticated actor and records the Video Studio deletion", async t => {
  const activities = [];
  const app = express();
  app.use("/api", createVideoProjectRoutes({
    authorize(req, _res, next) { req.authUser = { id: 3 }; next(); },
    deletion: { async remove(id) {
      assert.equal(id, "15");
      return { project: { id: 15, project_name: "Highlights" } };
    } },
    getActor: () => ({ id: 3, name: "Admin" }),
    recordActivity: activity => activities.push(activity)
  }));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/video-studio/projects/15`, { method: "DELETE" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true, message: "Video Studio project deleted successfully.", project_id: 15
  });
  assert.deepEqual(activities[0], {
    admin_id: 3, admin_name: "Admin", action_type: "delete", module: "video_studio",
    target_id: 15, target_name: "Highlights",
    details: "Deleted Video Studio project and its private project assets."
  });
});

test("DELETE preserves the safe active-processing 409 response", async t => {
  const message = "This project has active video processing. Wait for processing to finish before deleting it.";
  const app = express();
  app.use("/api", createVideoProjectRoutes({
    authorize(req, _res, next) { req.authUser = { id: 3 }; next(); },
    deletion: { async remove() { throw Object.assign(new Error(message), { statusCode: 409 }); } }
  }));
  app.use(globalErrorHandler);
  const server = await new Promise(resolve => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/video-studio/projects/15`, { method: "DELETE" });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { message });
});
