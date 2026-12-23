// mailer.js  —  sends EcoScope's emails (password reset, invitations, sharing notices) through Resend's web API.
// Railway blocks ordinary email (SMTP) on most plans; a web API works everywhere.
// Variables: RESEND_API_KEY (from resend.com), MAIL_FROM (e.g. "EcoScope <no-reply@yourdomain.com>"), APP_URL (the site's address).
// Without RESEND_API_KEY nothing is sent: the server logs that an email was skipped, and the caller can show the link instead.

const https = require("https");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

module.exports = function mailer(opts = {}) {
  const KEY = opts.key ?? process.env.RESEND_API_KEY ?? "";
  const FROM = opts.from ?? process.env.MAIL_FROM ?? "EcoScope <onboarding@resend.dev>";
  const APP = (opts.appUrl ?? process.env.APP_URL ?? "").replace(/\/$/, "");
  const enabled = !!KEY;
  const post = opts.request || ((body) => new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = https.request({ hostname: "api.resend.com", path: "/emails", method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", "Content-Length": data.length } }, (r) => {
      let d = ""; r.on("data", c => d += c); r.on("end", () => resolve({ status: r.statusCode, body: d })); });
    req.on("error", reject); req.setTimeout(20000, () => req.destroy(new Error("email timeout"))); req.write(data); req.end(); }));

  // one simple, readable layout for every message
  const layout = (heading, paras, button, foot) => `<!doctype html><html><body style="margin:0;background:#f4f6fa;font-family:Arial,Helvetica,sans-serif;color:#1d2433">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border:1px solid #e3e7ee;border-radius:10px" cellpadding="0" cellspacing="0"><tr><td style="padding:28px 30px">
<div style="font-size:13px;color:#2a63c9;font-weight:bold;letter-spacing:.08em">ECOSCOPE</div>
<h1 style="font-size:20px;margin:10px 0 14px">${esc(heading)}</h1>
${paras.map(p => `<p style="font-size:14px;line-height:1.55;margin:0 0 12px">${p}</p>`).join("")}
${button ? `<p style="margin:20px 0"><a href="${esc(button.url)}" style="background:#2a63c9;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:6px;font-size:14px;display:inline-block">${esc(button.label)}</a></p>
<p style="font-size:12px;color:#7a8497;line-height:1.5;margin:0 0 12px">If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${esc(button.url)}</span></p>` : ""}
${foot ? `<p style="font-size:12px;color:#7a8497;line-height:1.5;margin:16px 0 0">${foot}</p>` : ""}
</td></tr></table></td></tr></table></body></html>`;
  const textOf = (heading, paras, button, foot) => [heading, "", ...paras.map(p => p.replace(/<[^>]+>/g, "")), button ? `\n${button.label}: ${button.url}` : "", foot ? `\n${foot.replace(/<[^>]+>/g, "")}` : ""].join("\n");

  const send = async (to, subject, heading, paras, button, foot) => {
    if (!enabled) { console.log(`[mail] RESEND_API_KEY not set: skipped "${subject}" to ${to}`); return { sent: false, reason: "not_configured" }; }
    try { const r = await post({ from: FROM, to: [to], subject, html: layout(heading, paras, button, foot), text: textOf(heading, paras, button, foot) });
      if (r.status >= 300) { console.error(`[mail] Resend ${r.status}: ${String(r.body).slice(0, 300)}`); return { sent: false, reason: "provider_error" }; }
      return { sent: true }; }
    catch (e) { console.error("[mail] send failed:", e.message); return { sent: false, reason: "network" }; } };

  const link = (req, query) => `${APP || `${req.headers["x-forwarded-proto"] || req.protocol}://${req.get("host")}`}/?${query}`;

  return {
    enabled, link,
    passwordReset: (to, username, url, minutes) => send(to, "Reset your EcoScope password", "Reset your password",
      [`Someone asked to reset the password for the EcoScope account <b>${esc(username)}</b>.`, `The link works once and expires in ${minutes} minutes.`],
      { label: "Choose a new password", url }, "If you did not ask for this, ignore this email. Your password stays the same."),
    invite: (to, invitedBy, url, days) => send(to, "You're invited to EcoScope", "You're invited to EcoScope",
      [`${esc(invitedBy)} invited you to EcoScope, a platform for economic data and analysis.`, `Open the link, choose a username and password, and you're in. The link works once and expires in ${days} days.`],
      { label: "Accept the invitation", url }, "If you were not expecting this, ignore this email."),
    orgReceived: (to, org) => send(to, `We received ${org}'s EcoScope sign-up`, "Thanks for signing up your organisation",
      [`We received the EcoScope organisation account for <b>${esc(org)}</b>.`, "The EcoScope team reviews new organisations before they go live. You can sign in now with this email to complete the organisation profile; we will email you as soon as the account is approved."],
      null, "If you did not sign up, ignore this email."),
    orgApproved: (to, org, seats, url) => send(to, `${org} is live on EcoScope`, "Your organisation is approved",
      [`<b>${esc(org)}</b> is now active on EcoScope with ${Number(seats) || 10} seats.`, "Sign in with the organisation email, then open <b>Team</b> to invite your colleagues and choose what each of them can use."],
      { label: "Open EcoScope", url }, null),
    orgInvite: (to, org, invitedBy, role, url, days) => send(to, `${org} invited you to its EcoScope workspace`, `Join ${esc(org)} on EcoScope`,
      [`${esc(invitedBy)} invited you to the EcoScope workspace of <b>${esc(org)}</b> as ${role === "admin" ? "an admin" : `a ${esc(role)}`}.`, `Open the link and choose a username and password for your organisation login. It is separate from any personal EcoScope account. The link works once and expires in ${days} days.`],
      { label: "Join the workspace", url }, "If you were not expecting this, ignore this email."),
    projectInvite: (to, invitedBy, project, role, url, days) => send(to, `${invitedBy} shared "${project}" with you on EcoScope`, `${invitedBy} shared a project with you`,
      [`${esc(invitedBy)} invited you to the EcoScope project <b>${esc(project)}</b>, with ${role === "editor" ? "edit" : "view"} access.`, `You don't have an EcoScope account yet. Open the link, choose a username and password, and the project will be under <b>Projects → Shared with me</b>. The link expires in ${days} days.`],
      { label: "Accept and open EcoScope", url }, "If you were not expecting this, ignore this email."),
    billingReceipt: (to, what, amount, until, provider) => send(to, `Your EcoScope receipt: ${what}`, "Thank you for your payment",
      [`We received <b>${esc(amount)}</b> for <b>${esc(what)}</b>${provider ? ` (${provider === "paystack" ? "Paystack" : "Stripe"})` : ""}.`, `Your access runs until <b>${esc(String(until || "").slice(0, 10))}</b>.`, "You can see your payments and manage your plan under Plans & billing."],
      APP ? { label: "Open EcoScope", url: `${APP}/` } : null, "Keep this email for your records."),
    billingRenewReminder: (to, what, until, amount) => send(to, `Renew ${what} before ${String(until || "").slice(0, 10)}`, "Time to renew",
      [`Your <b>${esc(what)}</b> runs until <b>${esc(String(until || "").slice(0, 10))}</b>.`, `Mobile money cannot renew by itself, so please renew (${esc(amount)}) from Plans & billing to keep your access.`],
      APP ? { label: "Renew now", url: `${APP}/?billing=renew` } : null, null),
    billingFailed: (to, what, until) => send(to, `We could not take the payment for ${what}`, "Your payment did not go through",
      [`The renewal payment for <b>${esc(what)}</b> failed.`, until ? `Please update your card or pay another way before <b>${esc(String(until).slice(0, 10))}</b> to keep your access.` : "Please update your payment details to keep your access."],
      APP ? { label: "Fix my payment", url: `${APP}/?billing=renew` } : null, null),
    billingEnded: (to, what) => send(to, `Your ${what} has ended`, "Your plan has ended",
      [`Your <b>${esc(what)}</b> has ended and your account is now on the Free plan. Your projects and data are kept.`, "You can subscribe again at any time from Plans & billing."],
      APP ? { label: "See plans", url: `${APP}/?billing=plans` } : null, null),
    trialEnded: (to) => send(to, "Your EcoScope Pro trial has ended", "Your free trial has ended",
      ["Your free trial of EcoScope Pro has ended and your account is back on the Free plan. Everything you made is kept.", "Subscribe from Plans & billing to keep the Pro tools."],
      APP ? { label: "See plans", url: `${APP}/?billing=plans` } : null, null),
    projectShared: (to, username, invitedBy, project, role, url) => send(to, `${invitedBy} shared "${project}" with you on EcoScope`, `${invitedBy} shared a project with you`,
      [`Hi ${esc(username)}, ${esc(invitedBy)} gave you ${role === "editor" ? "edit" : "view"} access to the EcoScope project <b>${esc(project)}</b>.`, "Sign in and open <b>Projects → Shared with me</b> to find it."],
      { label: "Open EcoScope", url }, null),
  };
};
