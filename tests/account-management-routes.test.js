const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const express = require("express");

process.env.DB_HOST = "127.0.0.1";
process.env.DB_PORT = "1";

const {
  createAccountManagementRoutes
} = require("../src/routes/admin/account-management-routes");

async function withServer(router, task) {
  const app = express();
  app.use(express.json());
  app.use("/api", router);
  const server = http.createServer(app);
  await new Promise(resolve =>
    server.listen(0, "127.0.0.1", resolve)
  );

  try {
    await task(
      `http://127.0.0.1:${server.address().port}`
    );
  } finally {
    await new Promise(resolve =>
      server.close(resolve)
    );
  }
}

function denied(status, message) {
  return (_req, res) =>
    res.status(status).json({ message });
}

function authorized(req, _res, next) {
  req.authUser = {
    id: 1,
    role: "admin",
    full_name: "Administrator"
  };
  next();
}

function serviceDouble(calls) {
  return {
    listAccounts: async input => {
      calls.push(["list", input]);
      return [{
        id: 3,
        role: input.role,
        status: "active"
      }];
    },
    createAccount: async (actor, input) => {
      calls.push(["create", actor, input]);
      return {
        account: { id: 4, role: input.role },
        setup_email_sent: true
      };
    },
    updateAccount: async (actor, id, input) => {
      calls.push(["update", actor, id, input]);
      return { id: Number(id), role: "staff" };
    },
    setAccountStatus: async (actor, id, status, options) => {
      calls.push(["status", actor, id, status, options]);
      return {
        account: { id: Number(id), status },
        unchanged: false
      };
    },
    initiatePasswordReset: async (actor, id) => {
      calls.push(["reset", actor, id]);
      return {
        account: { id: Number(id) },
        reset_email_sent: true
      };
    }
  };
}

test("non-admin roles and anonymous requests stop before Account Management", async () => {
  for (const [status, message] of [
    [401, "Authentication required."],
    [403, "Administrator access required."],
    [403, "Administrator access required."],
    [403, "Administrator access required."]
  ]) {
    let called = false;
    const router = createAccountManagementRoutes({
      authorize: denied(status, message),
      service: {
        listAccounts: async () => {
          called = true;
          return [];
        }
      }
    });

    await withServer(router, async base => {
      const response = await fetch(
        `${base}/api/admin/accounts?role=customer`
      );
      assert.equal(response.status, status);
      assert.equal(called, false);
    });
  }
});

test("admin routes expose list, create, edit, status, and reset operations", async () => {
  const calls = [];
  const router = createAccountManagementRoutes({
    authorize: authorized,
    service: serviceDouble(calls)
  });

  await withServer(router, async base => {
    const list = await fetch(
      `${base}/api/admin/accounts?role=owner&search=ana&status=active`
    );
    assert.equal(list.status, 200);
    assert.equal((await list.json()).accounts[0].role, "owner");

    const create = await fetch(
      `${base}/api/admin/accounts`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "staff",
          full_name: "New Staff",
          password: "must-not-be-trusted"
        })
      }
    );
    assert.equal(create.status, 201);

    const update = await fetch(
      `${base}/api/admin/accounts/4`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: "Updated" })
      }
    );
    assert.equal(update.status, 200);

    const status = await fetch(
      `${base}/api/admin/accounts/4/status`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "inactive",
          confirm_owner_deactivation: true
        })
      }
    );
    assert.equal(status.status, 200);

    const reset = await fetch(
      `${base}/api/admin/accounts/4/password-reset`,
      { method: "POST" }
    );
    assert.equal(reset.status, 200);
  });

  assert.deepEqual(
    calls.map(call => call[0]),
    ["list", "create", "update", "status", "reset"]
  );
  assert.equal(calls[3][4].confirmOwnerDeactivation, true);
});

test("production route source uses the dedicated admin authorization middleware", () => {
  const source = require("node:fs").readFileSync(
    require("node:path").join(
      __dirname,
      "../src/routes/admin/account-management-routes.js"
    ),
    "utf8"
  );

  assert.match(source, /requireAdmin/);
  assert.doesNotMatch(source, /requireBackOffice/);
});

test("password reset route is bounded and returns an accurate retry interval", async () => {
  const calls = [];
  const router = createAccountManagementRoutes({
    authorize: authorized,
    service: serviceDouble(calls)
  });

  await withServer(router, async base => {
    for (let index = 0; index < 5; index += 1) {
      const allowed = await fetch(`${base}/api/admin/accounts/44/password-reset`, { method: "POST" });
      assert.equal(allowed.status, 200);
    }
    const blocked = await fetch(`${base}/api/admin/accounts/44/password-reset`, { method: "POST" });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
    const body = await blocked.json();
    assert.ok(Number(body.retry_after_seconds) >= 1);
    assert.match(body.message, /Too many password reset requests/i);
  });

  assert.equal(calls.filter(call => call[0] === "reset").length, 5);
});
