const test = require("node:test");
const assert = require("node:assert/strict");
const nodemailer = require("nodemailer");
const { createSignupVerificationEmail, createPasswordResetEmail } = require("../src/services/auth/auth-email-templates");

test("signup email has selectable six-digit code, escaped greeting, both formats and ten-minute expiry", () => {
  const email = createSignupVerificationEmail({ code: "123456", fullName: '<img src=x onerror="alert(1)"> & Sam' });
  assert.match(email.html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; Sam/);
  assert.doesNotMatch(email.html, /<img/);
  assert.match(email.html, />123456<\/td>/);
  assert.match(email.html.replace(/<[^>]+>/g, ""), /This code expires in 10 minutes\./);
  assert.match(email.text, /code is 123456/);
  assert.match(email.text, /This code expires in 10 minutes\./);
  assert.match(email.text, /If you didn't create a PartyShop account/);
  assert.throws(() => createSignupVerificationEmail({ code: '<b>123456</b>' }));
});

test("reset email shares branding, has a button and copyable URL, and states fifteen-minute expiry", () => {
  const resetLink = 'https://shop.example.test/reset-password.html?token=test&label="quoted"';
  const email = createPasswordResetEmail({ resetLink });
  assert.match(email.html, /Reset Your Password/);
  assert.match(email.html, />Reset Password<\/a>/);
  assert.equal((email.html.match(/&amp;label=&quot;quoted&quot;/g) || []).length, 3);
  assert.match(email.html.replace(/<[^>]+>/g, ""), /expires in 15 minutes/);
  assert.ok(email.text.includes(resetLink));
  assert.match(email.text, /15 minutes and can only be used once/);
  assert.match(email.text, /didn't request a password reset/);
  for (const url of ["javascript:alert(1)", "http://public.example.test", "https://user:password@example.test"]) {
    assert.throws(() => createPasswordResetEmail({ resetLink: url }));
  }
});

test("Nodemailer 10 compiles both templates as multipart alternatives without SMTP or external assets", async () => {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  for (const email of [createSignupVerificationEmail({ code: "123456" }), createPasswordResetEmail({ resetLink: "https://shop.example.test/reset-password.html?token=test" })]) {
    assert.match(email.html, /role="presentation"/);
    assert.match(email.html, /max-width:560px/);
    assert.match(email.html, /#fce7f3/);
    assert.match(email.html, /YUS PARTY FAVORS/);
    assert.doesNotMatch(email.html, /<script|<link|<img|@import|url\(/i);
    const result = await transport.sendMail({ from: "test@example.test", to: "recipient@example.test", subject: "Test", ...email });
    const mime = result.message.toString();
    assert.match(mime, /Content-Type: multipart\/alternative/);
    assert.match(mime, /Content-Type: text\/plain; charset=utf-8/);
    assert.match(mime, /Content-Type: text\/html; charset=utf-8/);
  }
});
