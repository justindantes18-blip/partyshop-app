const assert = require("node:assert/strict");
const test = require("node:test");

process.env.DB_HOST = "127.0.0.1";
process.env.DB_PORT = "1";

const {
  ACCOUNT_ADMINISTRATION_MODULE,
  validateAccountInput,
  createAccountManagementService
} = require("../src/services/admin/account-management");

function admin(id = 1) {
  return {
    id,
    role: "admin",
    full_name: "System Administrator"
  };
}

function createHarness({
  users = [],
  mailFails = false
} = {}) {
  const state = {
    users: users.map(user => ({ ...user })),
    resetRows: [],
    statements: [],
    activities: [],
    notifications: [],
    emails: [],
    nextId: 50
  };

  async function txQuery(_connection, sql, params = []) {
    const compact = sql.replace(/\s+/g, " ").trim();
    state.statements.push({ sql: compact, params: [...params] });

    if (/SELECT id FROM users WHERE LOWER\(email\) = \? AND id <> \?/i.test(compact)) {
      return state.users
        .filter(user => user.email.toLowerCase() === params[0] && user.id !== params[1])
        .map(user => ({ id: user.id }));
    }

    if (/SELECT id FROM users WHERE LOWER\(email\) = \?/i.test(compact)) {
      return state.users
        .filter(user => user.email.toLowerCase() === params[0])
        .map(user => ({ id: user.id }));
    }

    if (/SELECT id, full_name, email, phone, address, role, status FROM users WHERE id = \?/i.test(compact)) {
      const user = state.users.find(row => row.id === Number(params[0]));
      return user ? [{ ...user }] : [];
    }

    if (/INSERT INTO users/i.test(compact)) {
      const id = state.nextId++;
      state.users.push({
        id,
        full_name: params[0],
        email: params[1],
        password: params[2],
        phone: params[3],
        address: params[4],
        role: params[5],
        status: "inactive"
      });
      return { insertId: id, affectedRows: 1 };
    }

    if (/DELETE FROM password_resets/i.test(compact)) {
      state.resetRows = state.resetRows.filter(row => row.email !== params[0]);
      return { affectedRows: 1 };
    }

    if (/INSERT INTO password_resets/i.test(compact)) {
      state.resetRows.push({ email: params[0], token: params[1] });
      return { insertId: 1, affectedRows: 1 };
    }

    if (/UPDATE users SET full_name = \?/i.test(compact)) {
      const user = state.users.find(row => row.id === Number(params[4]));
      Object.assign(user, {
        full_name: params[0],
        email: params[1],
        phone: params[2],
        address: params[3]
      });
      return { affectedRows: 1 };
    }

    if (/UPDATE users SET status = \?/i.test(compact)) {
      const user = state.users.find(row => row.id === Number(params[1]));
      user.status = params[0];
      return { affectedRows: 1 };
    }

    if (/UPDATE users SET status = 'active'/i.test(compact)) {
      const user = state.users.find(row => row.id === Number(params[0]));
      user.status = "active";
      return { affectedRows: 1 };
    }

    if (/DELETE FROM user_sessions/i.test(compact)) {
      return { affectedRows: 2 };
    }

    throw new Error(`Unexpected transaction SQL: ${compact}`);
  }

  const service = createAccountManagementService({
    query: async (sql, params = []) => {
      const compact = sql.replace(/\s+/g, " ").trim();
      state.statements.push({ sql: compact, params: [...params] });
      if (/DELETE FROM password_resets/i.test(compact)) {
        state.resetRows = state.resetRows.filter(row => row.email !== params[0] || row.token !== params[1]);
        return { affectedRows: 1 };
      }
      if (/FROM users WHERE role = \?/i.test(compact)) {
        return state.users.filter(user => {
          if (user.role !== params[0]) return false;
          if (/LOWER\(COALESCE\(status/i.test(compact) && user.status !== params[1]) return false;
          const searchParam = params.find(value => String(value).startsWith("%"));
          if (!searchParam) return true;
          const needle = String(searchParam).slice(1, -1).toLowerCase();
          return `${user.full_name} ${user.email} ${user.phone || ""}`.toLowerCase().includes(needle);
        });
      }
      return [];
    },
    txQuery,
    transaction: work => work({ transaction: true }),
    hashPassword: async value => `hashed:${value}`,
    randomBytes: size => Buffer.alloc(size, 7),
    mailer: {
      sendMail: async message => {
        state.emails.push(message);
        if (mailFails) throw new Error("mail unavailable");
      }
    },
    activityWriter: async (entry, connection = null) => {
      state.activities.push({ ...entry, inTransaction: Boolean(connection) });
    },
    notificationWriter: async entry => {
      state.notifications.push(entry);
    },
    environment: {
      NODE_ENV: "production",
      APP_BASE_URL: "https://partyshop.example",
      EMAIL_USER: "noreply@partyshop.example"
    }
  });

  return { service, state };
}

test("account input normalization rejects unsafe or invalid fields", () => {
  assert.deepEqual(
    validateAccountInput({
      full_name: "  Jamie   Cruz ",
      email: " JAMIE@EXAMPLE.COM ",
      phone: "+63 (917) 123-4567",
      address: "  Manila   City "
    }),
    {
      fullName: "Jamie Cruz",
      email: "jamie@example.com",
      phone: "+639171234567",
      address: "Manila City"
    }
  );

  assert.throws(
    () => validateAccountInput({
      full_name: "J",
      email: "not-an-email"
    }),
    error => error.code === "ACCOUNT_NAME_INVALID"
  );
});

test("account lists use role, status, and search without exposing credentials", async () => {
  const { service } = createHarness({
    users: [
      {
        id: 4,
        full_name: "Active Customer",
        email: "active@example.com",
        phone: "09170000001",
        address: "Manila",
        role: "customer",
        status: "active",
        password: "must-not-leak"
      },
      {
        id: 5,
        full_name: "Inactive Customer",
        email: "inactive@example.com",
        phone: "09170000002",
        address: "Pasig",
        role: "customer",
        status: "inactive",
        password: "must-not-leak"
      },
      {
        id: 6,
        full_name: "Store Staff",
        email: "staff@example.com",
        role: "staff",
        status: "active",
        password: "must-not-leak"
      }
    ]
  });

  const accounts = await service.listAccounts({
    role: "customer",
    status: "active",
    search: "active@example.com"
  });
  assert.equal(accounts.length, 1);
  assert.equal(accounts[0].id, 4);
  assert.equal(accounts[0].status, "active");
  assert.equal(Object.hasOwn(accounts[0], "password"), false);

  await assert.rejects(
    service.listAccounts({ role: "admin" }),
    error => error.code === "ACCOUNT_ROLE_INVALID"
  );
});

test("admin creates only staff or owner with a random hash and secure setup token", async () => {
  const { service, state } = createHarness();
  const result = await service.createAccount(admin(), {
    role: "staff",
    full_name: "Operations Staff",
    email: "STAFF@example.com",
    phone: "09171234567",
    address: "Shop Address",
    password: "forged",
    status: "inactive"
  });

  assert.equal(result.account.role, "staff");
  assert.equal(result.account.status, "active");
  assert.equal(result.setup_email_sent, true);
  assert.equal(result.account_activated, true);
  assert.equal(Object.hasOwn(result.account, "password"), false);
  assert.match(state.users[0].password, /^hashed:/);
  assert.notEqual(state.users[0].password, "forged");
  assert.match(state.resetRows[0].token, /^[a-f0-9]{64}$/);
  assert.equal(state.activities[0].module, ACCOUNT_ADMINISTRATION_MODULE);
  assert.equal(state.activities[0].inTransaction, true);
  assert.match(state.emails[0].html, /reset-password\.html\?token=/);

  await assert.rejects(
    service.createAccount(admin(), {
      role: "admin",
      full_name: "Another Admin",
      email: "admin2@example.com"
    }),
    error => error.code === "ACCOUNT_ROLE_INVALID"
  );
});

test("duplicate email and role mass assignment are rejected or ignored", async () => {
  const existing = {
    id: 8,
    full_name: "Current Staff",
    email: "staff@example.com",
    phone: "09170000000",
    address: "Old Address",
    role: "staff",
    status: "active"
  };
  const { service, state } = createHarness({ users: [existing] });

  await assert.rejects(
    service.createAccount(admin(), {
      role: "owner",
      full_name: "Duplicate",
      email: "STAFF@example.com"
    }),
    error => error.code === "ACCOUNT_EMAIL_DUPLICATE" && error.statusCode === 409
  );

  const updated = await service.updateAccount(admin(), 8, {
    full_name: "Updated Staff",
    email: "staff@example.com",
    phone: "09171111111",
    address: "New Address",
    role: "admin",
    status: "inactive",
    password: "plaintext"
  });

  assert.equal(updated.role, "staff");
  assert.equal(updated.status, "active");
  assert.equal(state.users[0].role, "staff");
  assert.equal(state.users[0].status, "active");
  assert.equal(state.activities.at(-1).module, ACCOUNT_ADMINISTRATION_MODULE);
});

test("owner deactivation requires confirmation and revokes active sessions", async () => {
  const owner = {
    id: 9,
    full_name: "Business Owner",
    email: "owner@example.com",
    phone: "",
    address: "",
    role: "owner",
    status: "active"
  };
  const { service, state } = createHarness({ users: [owner] });

  await assert.rejects(
    service.setAccountStatus(admin(), 9, "inactive"),
    error => error.code === "OWNER_DEACTIVATION_CONFIRMATION_REQUIRED"
  );

  const result = await service.setAccountStatus(
    admin(),
    9,
    "inactive",
    { confirmOwnerDeactivation: true }
  );

  assert.equal(result.account.status, "inactive");
  assert.ok(state.statements.some(entry => /DELETE FROM user_sessions/i.test(entry.sql)));
  assert.equal(state.activities.at(-1).action_type, "owner_account_deactivated");

  await assert.rejects(
    service.setAccountStatus(admin(1), 1, "inactive"),
    error => error.code === "ADMIN_SELF_DEACTIVATION_BLOCKED"
  );
});

test("administrative password reset logs no token and failed delivery creates private admin notice", async () => {
  const customer = {
    id: 12,
    full_name: "Customer Person",
    email: "customer@example.com",
    phone: "",
    address: "",
    role: "customer",
    status: "active"
  };
  const success = createHarness({ users: [customer] });
  await success.service.initiatePasswordReset(admin(), 12);
  const activity = success.state.activities.at(-1);
  assert.equal(activity.action_type, "administrative_password_reset_email_delivered");
  assert.doesNotMatch(JSON.stringify(activity), /0707070707/);
  assert.equal(success.state.emails.length, 1);

  const failed = createHarness({ users: [customer], mailFails: true });
  await assert.rejects(
    failed.service.initiatePasswordReset(admin(), 12),
    error => error.code === "ACCOUNT_RESET_EMAIL_FAILED"
  );
  assert.equal(failed.state.resetRows.length, 0);
  assert.equal(failed.state.notifications[0].type, "account_administration");
  assert.equal(failed.state.notifications[0].user_role, "admin");
  assert.equal(failed.state.activities.at(-1).action_type, "administrative_password_reset_email_failed");
});

test("failed setup delivery leaves the new account inactive with no usable token", async () => {
  const { service, state } = createHarness({ mailFails: true });
  const result = await service.createAccount(admin(), {
    role: "owner", full_name: "Pending Owner", email: "pending@example.com"
  });
  assert.equal(result.setup_email_sent, false);
  assert.equal(result.account_activated, false);
  assert.equal(result.account.status, "inactive");
  assert.equal(state.users[0].status, "inactive");
  assert.equal(state.resetRows.length, 0);
  assert.equal(state.activities.at(-1).action_type, "owner_account_setup_email_failed");
});
