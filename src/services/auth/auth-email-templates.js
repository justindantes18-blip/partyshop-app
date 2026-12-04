"use strict";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function layout({ heading, preview, content, notice }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background-color:#ffffff;color:#302433;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ffffff;"><tr><td align="center" style="padding:32px 16px;">
<!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;border:1px solid #ead9e7;border-radius:20px;background-color:#ffffff;">
<tr><td style="padding:30px 28px 24px;border-bottom:1px solid #fce7f3;">
<p style="margin:0;color:#be185d;font-size:24px;font-weight:700;letter-spacing:-0.5px;">PartyShop</p>
<p style="margin:6px 0 0;color:#766776;font-size:12px;letter-spacing:1.4px;">YUS PARTY FAVORS</p></td></tr>
<tr><td style="padding:30px 28px;">
<h1 style="margin:0 0 20px;font-size:28px;line-height:36px;letter-spacing:-0.5px;font-weight:700;">${escapeHtml(heading)}</h1>
${content}
<p style="margin:26px 0 0;padding-top:22px;border-top:1px solid #fce7f3;color:#766776;font-size:13px;line-height:21px;">${escapeHtml(notice)}</p>
</td></tr></table>
<!--[if mso]></td></tr></table><![endif]-->
<p style="margin:22px 0 6px;color:#766776;font-size:12px;line-height:18px;">YUS Party Favors / PartyShop</p>
<p style="margin:0;color:#766776;font-size:12px;line-height:18px;">This is an automated email. Please do not reply.</p>
</td></tr></table></body></html>`;
}

function createSignupVerificationEmail({ code, fullName = "" }) {
  if (!/^\d{6}$/.test(String(code))) throw new Error("A six-digit verification code is required.");
  const greeting = fullName ? `Hi ${fullName},` : "Hi there,";
  const notice = "If you didn't create a PartyShop account, you can safely ignore this email.";
  return {
    text: `${greeting}\n\nYour PartyShop email verification code is ${code}.\nUse it to verify your email and continue creating your account.\n\nThis code expires in 10 minutes.\nNever share this code.\n\n${notice}\n\nYUS Party Favors / PartyShop\nThis is an automated email. Please do not reply.`,
    html: layout({ heading: "Verify Your Email", preview: "Your PartyShop verification code expires in 10 minutes.", notice,
      content: `<p style="margin:0 0 12px;font-size:16px;line-height:25px;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 24px;color:#655565;font-size:15px;line-height:24px;">Use the code below to verify your email and continue creating your PartyShop account.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:24px 8px;background-color:#fdf2f8;border:1px solid #fbcfe8;border-radius:12px;color:#9d174d;font-family:Consolas,'Courier New',monospace;font-size:34px;font-weight:700;line-height:44px;letter-spacing:6px;white-space:nowrap;">${escapeHtml(code)}</td></tr></table>
<p style="margin:18px 0 0;font-size:14px;line-height:22px;text-align:center;">This code expires in <strong>10 minutes.</strong></p>
<p style="margin:6px 0 0;color:#766776;font-size:13px;line-height:21px;text-align:center;">Never share this code.</p>` })
  };
}

function createPasswordResetEmail({ resetLink }) {
  const url = new URL(resetLink);
  if (url.username || url.password || (url.protocol !== "https:"
      && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))) {
    throw new Error("A secure password reset URL is required.");
  }
  const link = escapeHtml(resetLink);
  const notice = "If you didn't request a password reset, you can safely ignore this email. Your password will stay the same.";
  return {
    text: `Reset Your Password\n\nWe received a request to reset your PartyShop password.\n\nReset Password: ${resetLink}\n\nThis reset link expires in 15 minutes and can only be used once.\n\n${notice}\nNever share this reset link.\n\nYUS Party Favors / PartyShop\nThis is an automated email. Please do not reply.`,
    html: layout({ heading: "Reset Your Password", preview: "Reset your PartyShop password securely. This link expires in 15 minutes.", notice,
      content: `<p style="margin:0 0 24px;color:#655565;font-size:15px;line-height:24px;">We received a request to reset your PartyShop password.</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;"><tr><td align="center" bgcolor="#be185d" style="border-radius:10px;mso-padding-alt:16px 30px;"><a href="${link}" style="display:inline-block;padding:16px 30px;border:1px solid #be185d;border-radius:10px;color:#ffffff;font-size:16px;line-height:22px;font-weight:700;text-decoration:none;">Reset Password</a></td></tr></table>
<p style="margin:22px 0 0;font-size:14px;line-height:22px;text-align:center;">This reset link expires in <strong>15 minutes</strong><br>and can only be used once.</p>
<p style="margin:24px 0 8px;color:#766776;font-size:13px;line-height:21px;">If the button does not work, copy and paste this URL into your browser:</p>
<p style="margin:0;font-size:12px;line-height:20px;overflow-wrap:anywhere;word-break:break-all;"><a href="${link}" style="color:#be185d;word-break:break-all;">${link}</a></p>
<p style="margin:16px 0 0;color:#766776;font-size:13px;line-height:21px;">Never share this reset link.</p>` })
  };
}

module.exports = { createSignupVerificationEmail, createPasswordResetEmail };
