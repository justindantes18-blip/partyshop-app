const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildPasswordResetLink,
  getPasswordResetBaseUrl
} = require("../src/routes/auth/password-reset-routes");

test("password reset links prefer the trusted APP_BASE_URL", () => {
  const environment = {
    APP_BASE_URL: " https://public.example.test/// ",
    BASE_URL: "http://localhost:5000"
  };

  assert.equal(
    getPasswordResetBaseUrl(environment),
    "https://public.example.test"
  );
  assert.equal(
    buildPasswordResetLink("token with spaces", environment),
    "https://public.example.test/reset-password.html?token=token%20with%20spaces"
  );
});

test("password reset links keep the existing BASE_URL and local fallbacks", () => {
  assert.equal(
    getPasswordResetBaseUrl({ BASE_URL: "https://legacy.example.test/" }),
    "https://legacy.example.test"
  );
  assert.equal(
    getPasswordResetBaseUrl({
      APP_BASE_URL: "   ",
      BASE_URL: "https://legacy.example.test/"
    }),
    "https://legacy.example.test"
  );
  assert.equal(
    getPasswordResetBaseUrl({}),
    "http://localhost:5000"
  );
});
