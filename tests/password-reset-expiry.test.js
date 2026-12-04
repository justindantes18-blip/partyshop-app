const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  isPasswordResetTokenActive,
  isValidPasswordResetToken,
  PASSWORD_RESET_WINDOW_MS
} = require("../src/routes/auth/password-reset-routes");

const root = path.resolve(__dirname, "..");
const read = relativePath =>
  fs.readFileSync(path.join(root, relativePath), "utf8");

test("password reset expiry boundary is fail-closed at fifteen minutes", () => {
  const createdAt = Date.parse("2026-09-03T00:00:00.000Z");
  const expiresAt = new Date(createdAt + PASSWORD_RESET_WINDOW_MS);

  assert.equal(
    isPasswordResetTokenActive(expiresAt, createdAt + PASSWORD_RESET_WINDOW_MS - 1),
    true,
    "a token remains active immediately before its deadline"
  );
  assert.equal(
    isPasswordResetTokenActive(expiresAt, createdAt + PASSWORD_RESET_WINDOW_MS),
    false,
    "a token is expired exactly at its deadline"
  );
  assert.equal(
    isPasswordResetTokenActive(expiresAt, createdAt + PASSWORD_RESET_WINDOW_MS + 1),
    false,
    "a token stays expired after its deadline"
  );
  assert.equal(isPasswordResetTokenActive("invalid-date", createdAt), false);
  assert.equal(isPasswordResetTokenActive(expiresAt, Number.NaN), false);
});

test("password reset tokens retain the expected cryptographic shape", () => {
  assert.equal(isValidPasswordResetToken("a".repeat(64)), true);
  assert.equal(isValidPasswordResetToken("A".repeat(64)), true);
  assert.equal(isValidPasswordResetToken("a".repeat(63)), false);
  assert.equal(isValidPasswordResetToken(`${"a".repeat(63)}g`), false);
});

test("password reset routes create and check expiry using database UTC", () => {
  const source = read("src/routes/auth/password-reset-routes.js");

  assert.match(source, /DATE_ADD\(\s*UTC_TIMESTAMP\(\),\s*INTERVAL 15 MINUTE\s*\)/);
  assert.match(source, /DELETE FROM password_resets[\s\S]*?expires_at <= UTC_TIMESTAMP\(\)/);
  assert.equal(
    (source.match(/expires_at > UTC_TIMESTAMP\(\)/g) || []).length,
    2,
    "both prevalidation and password update reject expired rows"
  );
  assert.match(source, /SELECT[\s\S]*?expires_at[\s\S]*?FOR UPDATE/);
  assert.match(source, /UPDATE users[\s\S]*?DELETE FROM password_resets/);
});

test("reset form remains gated until server token validation succeeds", () => {
  const html = read("public/reset-password.html");
  const client = read("public/js/reset-password.js");

  assert.match(html, /id="reset-form-content" hidden/);
  assert.match(html, /<h2>Reset link expired<\/h2>/);
  assert.match(html, /This reset link is no longer valid\. Request a new reset link to continue\./);
  assert.match(html, /href="\/\?auth=forgot"[^>]*>Request New Reset Link<\/a>/);
  assert.match(client, /fetch\("\/api\/reset-password\/validate"/);
  assert.match(client, /response\.ok && data\.valid === true[\s\S]*?showValidatedResetForm\(\)/);
  assert.match(client, /resetSubmitting \|\| !resetToken \|\| !resetTokenValidated/);
});
