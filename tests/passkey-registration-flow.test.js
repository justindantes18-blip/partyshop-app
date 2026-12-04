const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(
    path.join(root, relativePath),
    "utf8"
  );

let generatedRegistrationOptions = null;
let verifiedRegistrationOptions = null;
let createPasskeyCalls = 0;
let createdPasskeyOptions = null;
let createPasskeyError = null;
let existingPasskeys = [];

function mockModule(request, exports) {
  const modulePath = require.resolve(request);

  require.cache[modulePath] = {
    id: modulePath,
    filename: modulePath,
    loaded: true,
    exports
  };
}

mockModule("@simplewebauthn/server", {
  async generateRegistrationOptions(options) {
    generatedRegistrationOptions = options;

    return {
      challenge: "registration-challenge",
      rp: { id: options.rpID },
      user: {
        id: "stable-user-handle"
      },
      excludeCredentials:
        options.excludeCredentials,
      authenticatorSelection:
        options.authenticatorSelection,
      attestation:
        options.attestationType
    };
  },
  async verifyRegistrationResponse(options) {
    verifiedRegistrationOptions = options;

    return {
      verified: true,
      registrationInfo: {
        credential: {
          id: "new-credential",
          publicKey: Buffer.from("public-key"),
          counter: 0,
          transports: ["internal"]
        },
        credentialDeviceType: "multiDevice",
        credentialBackedUp: true
      }
    };
  },
  async generateAuthenticationOptions() {
    return { challenge: "authentication-challenge" };
  },
  async verifyAuthenticationResponse() {
    return { verified: false };
  }
});

mockModule("../src/database/query", {
  async dbQuery() {
    return [{ password: "$2b$mock" }];
  }
});

mockModule("bcrypt", {
  async compare(password) {
    return password === "correct-password";
  }
});

mockModule("../src/config/roles", {
  VALID_ACCOUNT_ROLES:
    new Set(["customer", "owner", "admin", "staff"])
});

mockModule("../src/middleware/auth", {
  requireAuth(req, res, next) {
    if (!req.authUser) {
      res.status(401).json({
        message: "Authentication required."
      });
      return;
    }

    next();
  },
  safeSessionUser(user) {
    return user;
  },
  async saveCurrentSession() {}
});

mockModule("../src/middleware/rate-limit", {
  createBoundedRequestLimiter() {
    return (req, res, next) => next();
  },
  requestIpKey() {
    return "test-ip";
  }
});

mockModule("../src/utils/shared/logger", {
  logServerError() {}
});

mockModule("../src/utils/shared/auth-validation", {
  isUsableBcryptHash() {
    return true;
  }
});

mockModule("../src/utils/auth/passkey-config", {
  getPasskeyConfigForRequest() {
    return {
      rpName: "PartyShop",
      rpID:
        "delicately-precosmic-jama.ngrok-free.dev",
      origin:
        "https://delicately-precosmic-jama.ngrok-free.dev"
    };
  }
});

mockModule("../src/services/auth/passkey-service", {
  createWebAuthnUserId() {
    return "generated-user-handle";
  },
  async getWebAuthnUserIdForUser() {
    return "stable-user-handle";
  },
  async getPasskeysForUserAndRp() {
    return existingPasskeys;
  },
  async getPasskeysForUser() {
    return [];
  },
  async getPasskeyForAuthentication() {
    return null;
  },
  async createPasskey(options) {
    createPasskeyCalls += 1;
    createdPasskeyOptions = options;

    if (createPasskeyError) {
      throw createPasskeyError;
    }

    return { id: 77 };
  },
  async updatePasskeyAuthentication() {},
  async deletePasskeyForUser() {
    return true;
  }
});

const {
  passkeyRoutes
} = require("../src/routes/auth/passkey-routes");

function routeFor(pathValue, method = "post") {
  return passkeyRoutes.stack.find(layer =>
    layer.route?.path === pathValue &&
    layer.route?.methods?.[method]
  )?.route;
}

function runRoute(route, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        resolve(this);
        return this;
      }
    };

    const handlers = route.stack.map(
      layer => layer.handle
    );

    const dispatch = index => {
      if (index >= handlers.length) {
        reject(new Error("Route completed without a response."));
        return;
      }

      try {
        const result = handlers[index](
          req,
          res,
          error => {
            if (error) {
              reject(error);
              return;
            }

            dispatch(index + 1);
          }
        );

        Promise.resolve(result).catch(reject);
      } catch (error) {
        reject(error);
      }
    };

    dispatch(0);
  });
}

function authenticatedRequest(role = "customer") {
  return {
    authUser: {
      id: 42,
      email: `${role}@example.test`,
      full_name: "Passkey Test",
      role
    },
    body: {},
    session: {}
  };
}

test.beforeEach(() => {
  generatedRegistrationOptions = null;
  verifiedRegistrationOptions = null;
  createPasskeyCalls = 0;
  createdPasskeyOptions = null;
  createPasskeyError = null;
  existingPasskeys = [];
});

test("register/options requires an authenticated user", async () => {
  const response = await runRoute(
    routeFor("/passkeys/register/options"),
    { body: {}, session: {} }
  );

  assert.equal(response.statusCode, 401);
});

test("register/options requires fresh passkey-management authorization", async () => {
  const response = await runRoute(
    routeFor("/passkeys/register/options"),
    authenticatedRequest()
  );

  assert.equal(response.statusCode, 428);
  assert.equal(
    response.body.code,
    "PASSKEY_REAUTH_REQUIRED"
  );
});

test("correct password enables one protected registration-options request", async () => {
  const req = authenticatedRequest();
  req.body = {
    password: "correct-password"
  };

  const reauthResponse = await runRoute(
    routeFor("/passkeys/manage/reauth"),
    req
  );

  assert.equal(reauthResponse.statusCode, 200);
  assert.equal(reauthResponse.body.verified, true);
  assert.ok(
    req.session.passkeyManagementAuth.expiresAt >
      Date.now()
  );

  existingPasskeys = [{
    credential_id: "existing-credential",
    transports: ["internal"]
  }];
  req.body = {};

  const optionsResponse = await runRoute(
    routeFor("/passkeys/register/options"),
    req
  );

  assert.equal(optionsResponse.statusCode, 200);
  assert.equal(
    req.session.passkeyManagementAuth,
    undefined
  );
  assert.equal(
    req.session.passkeyRegistration.challenge,
    "registration-challenge"
  );
  assert.ok(
    req.session.passkeyRegistration.expiresAt <=
      Date.now() + (2 * 60 * 1000)
  );
  assert.deepEqual(
    generatedRegistrationOptions.excludeCredentials,
    [{
      id: "existing-credential",
      transports: ["internal"]
    }]
  );
  assert.equal(
    generatedRegistrationOptions.attestationType,
    "none"
  );
  assert.equal(
    generatedRegistrationOptions
      .authenticatorSelection.residentKey,
    "required"
  );
  assert.equal(
    generatedRegistrationOptions
      .authenticatorSelection.userVerification,
    "required"
  );
});

test("expired passkey-management authorization returns 428 and is cleared", async () => {
  const req = authenticatedRequest();
  req.session.passkeyManagementAuth = {
    userId: 42,
    verifiedAt: Date.now() - 10_000,
    expiresAt: Date.now() - 1
  };

  const response = await runRoute(
    routeFor("/passkeys/register/options"),
    req
  );

  assert.equal(response.statusCode, 428);
  assert.equal(
    req.session.passkeyManagementAuth,
    undefined
  );
});

test("registration verification preserves RP/origin, user verification, and single-use challenge", async () => {
  const req = authenticatedRequest("owner");
  req.session.passkeyRegistration = {
    challenge: "registration-challenge",
    userId: 42,
    rpId:
      "delicately-precosmic-jama.ngrok-free.dev",
    webauthnUserId: "stable-user-handle",
    expiresAt: Date.now() + 30_000
  };
  req.body = {
    response: { id: "new-credential" },
    label: "Management Device"
  };

  const verifyRoute =
    routeFor("/passkeys/register/verify");
  const firstResponse = await runRoute(
    verifyRoute,
    req
  );

  assert.equal(firstResponse.statusCode, 200);
  assert.equal(createPasskeyCalls, 1);
  assert.equal(
    createdPasskeyOptions.rpId,
    "delicately-precosmic-jama.ngrok-free.dev"
  );
  assert.equal(
    createdPasskeyOptions.webauthnUserId,
    "stable-user-handle"
  );
  assert.equal(createdPasskeyOptions.counter, 0);
  assert.deepEqual(
    createdPasskeyOptions.transports,
    ["internal"]
  );
  assert.equal(
    createdPasskeyOptions.deviceType,
    "multiDevice"
  );
  assert.equal(
    createdPasskeyOptions.backedUp,
    true
  );
  assert.equal(
    verifiedRegistrationOptions.expectedChallenge,
    "registration-challenge"
  );
  assert.equal(
    verifiedRegistrationOptions.expectedOrigin,
    "https://delicately-precosmic-jama.ngrok-free.dev"
  );
  assert.equal(
    verifiedRegistrationOptions.expectedRPID,
    "delicately-precosmic-jama.ngrok-free.dev"
  );
  assert.equal(
    verifiedRegistrationOptions.requireUserVerification,
    true
  );
  assert.equal(
    req.session.passkeyRegistration,
    undefined
  );

  const secondResponse = await runRoute(
    verifyRoute,
    req
  );

  assert.equal(secondResponse.statusCode, 400);
  assert.equal(createPasskeyCalls, 1);
});

test("duplicate credential storage is rejected safely", async () => {
  const duplicate = new Error("duplicate");
  duplicate.code = "ER_DUP_ENTRY";
  createPasskeyError = duplicate;

  const req = authenticatedRequest();
  req.session.passkeyRegistration = {
    challenge: "registration-challenge",
    userId: 42,
    rpId:
      "delicately-precosmic-jama.ngrok-free.dev",
    webauthnUserId: "stable-user-handle",
    expiresAt: Date.now() + 30_000
  };
  req.body = {
    response: { id: "duplicate-credential" }
  };

  const response = await runRoute(
    routeFor("/passkeys/register/verify"),
    req
  );

  assert.equal(response.statusCode, 409);
  assert.match(response.body.message, /already registered/i);
});

test("customer and management registration use a separate native Continue click", () => {
  const customerJs = read(
    "public/js/customer/features/passkeys.js"
  );
  const adminJs = read(
    "public/js/admin/features/ops-account.js"
  );
  const customerHtml = read("public/index.html");
  const adminHtml = read("public/admin.html");

  assert.match(
    customerHtml,
    /id="customer-passkey-reauth-continue"[\s\S]*?>[\s\S]*?Continue to Add Passkey/
  );
  assert.match(
    adminHtml,
    /id="adminPasskeyReauthContinue"[\s\S]*?>[\s\S]*?Continue to Add Passkey/
  );
  assert.match(
    customerJs,
    /"customer-passkey-reauth-continue"[\s\S]{0,100}\.addEventListener\([\s\S]{0,40}"click"[\s\S]{0,80}continueCustomerPasskeyRegistration/
  );
  assert.match(
    adminJs,
    /"#adminPasskeyReauthContinue"\)[\s\S]{0,40}\.addEventListener\([\s\S]{0,40}"click"[\s\S]{0,80}continueAdminPasskeyRegistration/
  );
  assert.doesNotMatch(
    customerJs,
    /openCustomerPasskeyReauth\(\s*\(\)\s*=>\s*continueCustomerPasskeyRegistration/
  );
  assert.doesNotMatch(
    adminJs,
    /openAdminPasskeyReauth\(\s*\(\)\s*=>\s*continueAdminPasskeyRegistration/
  );
  const customerReauthSubmit = customerJs.slice(
    customerJs.indexOf(
      "async function submitCustomerPasskeyReauth"
    ),
    customerJs.indexOf(
      "function formatCustomerPasskeyDate"
    )
  );
  const adminReauthSubmit = adminJs.slice(
    adminJs.indexOf(
      "async function submitAdminPasskeyReauth"
    ),
    adminJs.indexOf(
      "function adminPasskeyRegistrationErrorMessage"
    )
  );

  assert.doesNotMatch(
    customerReauthSubmit,
    /startRegistration/
  );
  assert.doesNotMatch(
    adminReauthSubmit,
    /startRegistration/
  );
  assert.match(
    customerReauthSubmit,
    /RequiresExplicitContinue[\s\S]*?setCustomerPasskeyReauthStep\(true\);\s*return;/
  );
  assert.match(
    adminReauthSubmit,
    /RequiresExplicitContinue[\s\S]*?setAdminPasskeyReauthStep\(true\);\s*return;/
  );
  assert.match(
    customerJs,
    /await fetch\([\s\S]*?register\/options[\s\S]*?await optionsResponse[\s\S]*?startRegistration\(\{\s*optionsJSON/
  );
  assert.match(
    adminJs,
    /await apiFetch\([\s\S]*?passkeyRegisterOptions[\s\S]*?await optionsResponse[\s\S]*?startRegistration\(\{\s*optionsJSON/
  );
});

test("customer and management registration routes share authentication and recent-reauth protection", () => {
  const optionsRoute =
    routeFor("/passkeys/register/options");
  const handlerNames = optionsRoute.stack.map(
    layer => layer.handle.name
  );

  assert.equal(handlerNames[0], "requireAuth");
  assert.equal(
    handlerNames[1],
    "requireRecentPasskeyManagementAuth"
  );
});

test("registration security settings remain explicit in the server route", () => {
  const source = read(
    "src/routes/auth/passkey-routes.js"
  );

  assert.match(source, /PASSKEY_CHALLENGE_TTL_MS\s*=\s*2\s*\*\s*60\s*\*\s*1000/);
  assert.match(source, /attestationType:\s*"none"/);
  assert.match(source, /excludeCredentials:\s*existingPasskeys\.map/);
  assert.match(source, /residentKey:\s*"required"/);
  assert.match(source, /userVerification:\s*"required"/);
  assert.match(source, /expectedChallenge:\s*state\.challenge/);
  assert.match(source, /expectedOrigin:\s*config\.origin/);
  assert.match(source, /expectedRPID:\s*config\.rpID/);
  assert.match(source, /requireUserVerification:\s*true/);
});
