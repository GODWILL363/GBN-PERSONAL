// billing_routes.js — paid plans: Stripe (cards, worldwide, USD) and Paystack (cards and mobile money, GHS).
//
// Individuals buy Pro or Premium monthly or yearly; organisations pay per seat. Free trial of Pro (once per account,
// no card). Discount codes work with both providers. Plans granted by an admin ("manual") are never touched by billing.
//
// How renewals work:
//   • Stripe runs the subscription itself; its webhooks tell us about payments, changes and cancellations.
//   • Paystack: the first payment is a normal checkout (card or mobile money). A card can be charged again, so EcoScope
//     renews it itself when the period ends (renewal job below). Mobile money cannot be charged again: those customers
//     get a reminder email and renew by hand with one click.
// Access ends after the paid period plus a few grace days (Admin → Billing) if no payment arrives.
//
// Railway variables: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, PAYSTACK_SECRET_KEY, APP_URL.
// Webhook addresses to enter in the providers' dashboards:
//   Stripe:   https://<app>/api/billing/stripe/webhook    (events: checkout.session.completed, invoice.paid,
//             invoice.payment_failed, customer.subscription.updated, customer.subscription.deleted)
//   Paystack: https://<app>/api/billing/paystack/webhook
// Tables: supabase_upgrade_7.sql.

const crypto = require("crypto");
const https = require("https");

const PLANS = ["pro", "premium"];
const INTERVALS = ["month", "year"];
const DEFAULT_CONFIG = {
  usd: { pro: { month: null, year: null }, premium: { month: null, year: null }, seat: { month: null, year: null } },
  ghs: { pro: { month: null, year: null }, premium: { month: null, year: null }, seat: { month: null, year: null } },
  trial_days: 14, trial_plan: "pro", org_trial_days: 14, grace_days: 3, reminder_days: 5,
  providers: { stripe: true, paystack: true }, stripe_products: {},
};
const NAMES = { pro: "EcoScope Pro", premium: "EcoScope Premium", seat: "EcoScope Organisation seat" };
const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
const money = (v) => { const n = Number(v); return v === null || v === "" || v === undefined || !isFinite(n) || n < 0 ? null : Math.round(n * 100) / 100; };
const addInterval = (from, interval) => { const d = new Date(from); if (interval === "year") d.setUTCFullYear(d.getUTCFullYear() + 1); else d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString(); };
const DAY = 864e5;

// application/x-www-form-urlencoded with Stripe's nested keys: { a: { b: 1 }, c: [ { d: 2 } ] } → a[b]=1&c[0][d]=2
function form(obj, prefix = "", out = []) {
  for (const [k, v] of Object.entries(obj)) { if (v === undefined || v === null) continue; const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? form(x, `${key}[${i}]`, out) : out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(x)}`)));
    else if (typeof v === "object") form(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`); }
  return out.join("&");
}
function defaultHttp({ method, url, headers, body }) {
  return new Promise((resolve, reject) => { const u = new URL(url);
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers: { ...headers, ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}) } }, (r) => {
      let d = ""; r.on("data", c => d += c); r.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) { j = { raw: d }; } resolve({ status: r.statusCode, json: j }); }); });
    req.on("error", reject); req.setTimeout(30000, () => req.destroy(new Error("payment provider timeout"))); if (body) req.write(body); req.end(); });
}

// signature checks (exported for tests)
function stripeSigOk(raw, header, secret, now = Date.now()) {
  if (!secret || !header) return false; const parts = {}; String(header).split(",").forEach(p => { const [k, v] = p.split("="); (parts[k] = parts[k] || []).push(v); });
  const t = parts.t && parts.t[0]; if (!t || Math.abs(now / 1000 - Number(t)) > 300) return false;
  const want = crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return (parts.v1 || []).some(v => v && v.length === want.length && crypto.timingSafeEqual(Buffer.from(v), Buffer.from(want)));
}
function paystackSigOk(raw, header, secret) {
  if (!secret || !header) return false; const want = crypto.createHmac("sha512", secret).update(raw).digest("hex");
  return String(header).length === want.length && crypto.timingSafeEqual(Buffer.from(String(header)), Buffer.from(want));
}

module.exports = function registerBilling(app, { sbFetch, logActivity, auth, mail, http, env = process.env, noTimers } = {}) {
  const H = http || defaultHttp; const enc = encodeURIComponent; const arr = (x) => (Array.isArray(x) ? x : []);
  const STRIPE = () => env.STRIPE_SECRET_KEY || "", STRIPE_WH = () => env.STRIPE_WEBHOOK_SECRET || "", PAYSTACK = () => env.PAYSTACK_SECRET_KEY || "";
  const log = (u, a, d) => { try { logActivity && logActivity(u, a, d); } catch (e) { /* optional */ } };
  const appUrl = (req) => (env.APP_URL || `${req.headers["x-forwarded-proto"] || req.protocol}://${req.get("host")}`).replace(/\/$/, "");
  const forget = (u) => { try { auth && auth.forget && auth.forget(u); } catch (e) { /* optional */ } };

  // ── provider calls ──
  const stripe = async (method, path, params) => { if (!STRIPE()) throw new Error("Stripe is not set up (STRIPE_SECRET_KEY)."); const body = params ? form(params) : null;
    const r = await H({ method, url: `https://api.stripe.com/v1/${path}${method === "GET" && body ? `?${body}` : ""}`, headers: { Authorization: `Bearer ${STRIPE()}`, "Content-Type": "application/x-www-form-urlencoded" }, body: method === "GET" ? null : body });
    if (r.status >= 300) throw new Error((r.json && r.json.error && r.json.error.message) || `Stripe error ${r.status}`); return r.json; };
  const paystack = async (method, path, body) => { if (!PAYSTACK()) throw new Error("Paystack is not set up (PAYSTACK_SECRET_KEY).");
    const r = await H({ method, url: `https://api.paystack.co/${path}`, headers: { Authorization: `Bearer ${PAYSTACK()}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : null });
    if (r.status >= 300 || (r.json && r.json.status === false)) throw new Error((r.json && r.json.message) || `Paystack error ${r.status}`); return r.json; };

  // ── configuration (prices etc.), kept in ecoscope_billing (one row, id "main") ──
  let CFG = null, CFG_AT = 0;
  const config = async (fresh) => { if (!fresh && CFG && Date.now() - CFG_AT < 60e3) return CFG;
    try { const r = arr(await sbFetch("GET", "ecoscope_billing", null, "?id=eq.main&select=data"))[0]; CFG = merge(DEFAULT_CONFIG, (r && r.data) || {}); } catch (e) { CFG = CFG || merge(DEFAULT_CONFIG, {}); }
    CFG_AT = Date.now(); return CFG; };
  const merge = (a, b) => { const o = JSON.parse(JSON.stringify(a)); for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === "object" && !Array.isArray(v) && o[k] && typeof o[k] === "object" ? merge(o[k], v) : v; return o; };
  const saveConfig = async (c) => { c.updated_at = new Date().toISOString(); const ex = arr(await sbFetch("GET", "ecoscope_billing", null, "?id=eq.main&select=id"))[0];
    const r = ex ? await sbFetch("PATCH", "ecoscope_billing", { data: c }, "?id=eq.main") : await sbFetch("POST", "ecoscope_billing", { id: "main", data: c });
    if (!Array.isArray(r) || !r[0]) throw new Error("Could not save the billing settings. Run supabase_upgrade_7.sql in Supabase."); CFG = c; CFG_AT = Date.now(); return c; };
  const providersOn = (c) => ({ stripe: !!STRIPE() && c.providers.stripe !== false, paystack: !!PAYSTACK() && c.providers.paystack !== false });
  const priceOf = (c, provider, item, interval) => { const cur = provider === "paystack" ? "ghs" : "usd"; return money(c[cur] && c[cur][item] && c[cur][item][interval]); };

  // ── who is paying ──
  const userRow = async (username) => arr(await sbFetch("GET", "ecoscope_users", null, `?username=eq.${enc(username)}&select=*`))[0] || null;
  const orgOf = async (id) => arr(await sbFetch("GET", "ecoscope_orgs", null, `?id=eq.${enc(id)}&select=*`))[0] || null;
  const orgRole = async (req) => { if (req.auth.account === "org_owner") return "owner"; const m = arr(await sbFetch("GET", "ecoscope_org_members", null, `?org_id=eq.${enc(req.auth.org_id)}&username=eq.${enc(req.auth.username)}&select=role`))[0]; return m ? m.role : null; };
  const isOrg = (req) => req.auth && req.auth.org_id && ["org_owner", "org_member"].includes(req.auth.account);
  const ownerKey = (req) => (isOrg(req) ? `o:${req.auth.org_id}` : `u:${req.auth.username}`);
  const subOf = async (owner) => arr(await sbFetch("GET", "ecoscope_subscriptions", null, `?owner=eq.${enc(owner)}&select=*&order=updated_at.desc&limit=1`))[0] || null;
  const seatsUsed = async (orgId) => { const m = arr(await sbFetch("GET", "ecoscope_org_members", null, `?org_id=eq.${enc(orgId)}&select=username`)).length;
    let i = 0; try { i = arr(await sbFetch("GET", "ecoscope_org_invites", null, `?org_id=eq.${enc(orgId)}&select=id`)).length; } catch (e) { /* no invites table */ } return Math.max(1, m + i); };

  // ── discount codes ──
  const codeRow = async (code) => arr(await sbFetch("GET", "ecoscope_discounts", null, `?code=eq.${enc(String(code || "").trim().toUpperCase())}&select=*`))[0] || null;
  const checkCode = async (code, item) => { if (!code) return { ok: true, row: null };
    const r = await codeRow(code); if (!r || !r.active) return { ok: false, error: "That code is not valid." };
    if (r.expires_at && Date.parse(r.expires_at) < Date.now()) return { ok: false, error: "That code has expired." };
    if (r.max_uses && (r.used || 0) >= r.max_uses) return { ok: false, error: "That code has been used up." };
    const plans = arr(r.plans); if (plans.length && !plans.includes(item === "seat" ? "org" : item)) return { ok: false, error: "That code does not apply to this plan." };
    return { ok: true, row: r }; };

  // ── the one place where a payment turns into access ──
  // info: { owner, kind: "user"|"org", username, org_id, plan, interval, seats, provider, periodEnd, customer, providerSub,
  //         authorization, amount, currency, code, percent, forever, reference, email, auto_renew, status }
  const activate = async (info) => {
    const now = new Date().toISOString();
    if (info.reference) { const dup = arr(await sbFetch("GET", "ecoscope_payments", null, `?reference=eq.${enc(info.reference)}&select=id`))[0]; if (dup) return { duplicate: true }; }
    let sub = await subOf(info.owner);
    const row = { owner: info.owner, kind: info.kind, username: info.username || null, org_id: info.org_id || null, plan: info.plan, interval: info.interval, seats: info.seats || 1, provider: info.provider,
      status: info.status || "active", current_period_end: info.periodEnd, cancel_at_period_end: false, amount: info.amount, currency: info.currency, updated_at: now,
      ...(info.customer ? { provider_customer: info.customer } : {}), ...(info.providerSub ? { provider_sub: info.providerSub } : {}),
      ...(info.authorization ? { card_auth: info.authorization } : {}), ...(info.code ? { discount_code: info.code, discount_percent: info.percent || 0, discount_forever: !!info.forever } : {}),
      auto_renew: info.auto_renew !== false, email: info.email || (sub && sub.email) || null, pending_plan: null, reminded_at: null, failed_at: null };
    if (sub && sub.provider !== info.provider && sub.provider === "stripe" && sub.provider_sub && sub.status !== "canceled" && sub.status !== "expired") {
      try { await stripe("DELETE", `subscriptions/${sub.provider_sub}`); } catch (e) { console.error("[billing] could not cancel the old Stripe subscription:", e.message); } }
    if (sub) await sbFetch("PATCH", "ecoscope_subscriptions", row, `?id=eq.${enc(sub.id)}`);
    else { sub = { id: crypto.randomUUID(), created_at: now, ...row }; const r = await sbFetch("POST", "ecoscope_subscriptions", sub); if (!Array.isArray(r) || !r[0]) throw new Error("Could not record the subscription. Run supabase_upgrade_7.sql in Supabase."); }
    if (info.reference) await sbFetch("POST", "ecoscope_payments", { id: crypto.randomUUID(), sub_id: sub.id, owner: info.owner, username: info.username || null, org_id: info.org_id || null, provider: info.provider, reference: info.reference,
      amount: info.amount, currency: info.currency, status: "paid", plan: info.plan, interval: info.interval, seats: info.seats || 1, period_end: info.periodEnd, code: info.code || null, paid_at: now });
    if (info.code && info.firstPayment) { const c = await codeRow(info.code); if (c) await sbFetch("PATCH", "ecoscope_discounts", { used: (c.used || 0) + 1 }, `?code=eq.${enc(c.code)}`); }
    await grant(info);
    if (info.email && mail && mail.billingReceipt && info.reference) mail.billingReceipt(info.email, receiptName(info), fmtMoney(info.amount, info.currency), info.periodEnd, info.provider).catch(() => {});
    log(info.username || info.org_id, info.firstPayment ? "Subscription started" : "Subscription renewed", `${receiptName(info)} · ${fmtMoney(info.amount, info.currency)} · ${info.provider}`);
    return { ok: true, sub_id: sub.id };
  };
  const receiptName = (i) => (i.kind === "org" ? `${NAMES.seat} × ${i.seats}` : NAMES[i.plan]) + ` (${i.interval === "year" ? "yearly" : "monthly"})`;
  const fmtMoney = (a, cur) => `${String(cur || "").toUpperCase() === "GHS" ? "GH₵" : "$"}${Number(a || 0).toFixed(2)}`;
  // give (or keep) access until the period end plus grace
  const grant = async (info) => {
    if (info.kind === "org") { const p = { seats: info.seats, billing_status: "active", billing_until: info.periodEnd };
      try { await sbFetch("PATCH", "ecoscope_orgs", p, `?id=eq.${enc(info.org_id)}`); } catch (e) { console.error("[billing] org:", e.message); } return; }
    const u = await userRow(info.username); if (!u) return;
    if (u.plan_source === "manual" && u.plan !== "free" && PLANS.indexOf(u.plan) >= PLANS.indexOf(info.plan)) { forget(info.username); return; } // an admin already gave an equal or better plan
    await sbFetch("PATCH", "ecoscope_users", { plan: info.plan, plan_status: "active", plan_source: "paid", plan_until: info.periodEnd }, `?username=eq.${enc(info.username)}`); forget(info.username);
  };
  const revoke = async (sub, why) => {
    await sbFetch("PATCH", "ecoscope_subscriptions", { status: "expired", updated_at: new Date().toISOString() }, `?id=eq.${enc(sub.id)}`);
    if (sub.kind === "org") { try { await sbFetch("PATCH", "ecoscope_orgs", { billing_status: "expired" }, `?id=eq.${enc(sub.org_id)}`); } catch (e) { /* columns missing */ } }
    else { const u = await userRow(sub.username); if (u && u.plan_source === "paid") { await sbFetch("PATCH", "ecoscope_users", { plan: "free", plan_source: null, plan_until: null }, `?username=eq.${enc(sub.username)}`); forget(sub.username); } }
    if (sub.email && mail && mail.billingEnded) mail.billingEnded(sub.email, sub.kind === "org" ? NAMES.seat : NAMES[sub.plan]).catch(() => {});
    log(sub.username || sub.org_id, "Subscription ended", why);
  };

  // ── what a customer is buying, priced on the server ──
  const quote = async (req, b) => {
    const c = await config(); const provider = b.provider === "paystack" ? "paystack" : "stripe"; const interval = INTERVALS.includes(b.interval) ? b.interval : "month";
    if (!providersOn(c)[provider]) throw Object.assign(new Error(provider === "stripe" ? "Card payments in US dollars are not available yet." : "Mobile money and cedi payments are not available yet."), { code: 400 });
    let kind = "user", plan, seats = 1, org = null, item;
    if (isOrg(req)) { const role = await orgRole(req); if (role !== "owner" && role !== "admin") throw Object.assign(new Error("Only the organisation's owner or admins can pay for it."), { code: 403 });
      org = await orgOf(req.auth.org_id); if (!org || org.status !== "active") throw Object.assign(new Error("The organisation is not active yet. EcoScope reviews new organisations first."), { code: 400 });
      kind = "org"; plan = "organisation"; item = "seat"; const used = await seatsUsed(org.id); seats = Math.max(parseInt(b.seats) || org.seats || used, 1);
      if (seats < used) throw Object.assign(new Error(`You have ${used} members and open invitations; buy at least ${used} seats or remove people first.`), { code: 400 }); if (seats > 5000) throw Object.assign(new Error("Up to 5,000 seats online; contact EcoScope for more."), { code: 400 }); }
    else { plan = PLANS.includes(b.plan) ? b.plan : null; if (!plan) throw Object.assign(new Error("Choose Pro or Premium."), { code: 400 }); item = plan; }
    const unit = priceOf(c, provider, item, interval); if (unit == null || unit <= 0) throw Object.assign(new Error("Prices for this plan are not set yet."), { code: 400 });
    const cc = await checkCode(b.code, item); if (!cc.ok) throw Object.assign(new Error(cc.error), { code: 400 });
    const percent = cc.row ? Math.max(0, Math.min(100, Number(cc.row.percent) || 0)) : 0;
    const full = Math.round(unit * seats * 100) / 100; const first = Math.round(full * (100 - percent)) / 100;
    return { c, provider, interval, kind, plan, item, seats, org, unit, full, first, percent, code: cc.row ? cc.row.code : null, forever: cc.row ? cc.row.duration === "forever" : false, currency: provider === "paystack" ? "GHS" : "USD" };
  };
  const signedIn = (req, res) => { if (!req.auth) { res.status(401).json({ error: "Please sign in again." }); return false; } return true; };
  const oops = (res, e, what) => { const code = e && e.code && Number.isInteger(e.code) ? e.code : 500; if (code === 500) console.error(`[billing] ${what}:`, e && e.message); res.status(code).json({ error: code === 500 ? `Could not ${what}. ${e && e.message && /not set up|Stripe|Paystack|supabase_upgrade/.test(e.message) ? e.message : "Please try again."}` : e.message }); };

  // ── public price list + my billing ──
  app.get("/api/billing/plans", async (req, res) => { if (!signedIn(req, res)) return;
    try { const c = await config(); const on = providersOn(c); const owner = ownerKey(req); const sub = await subOf(owner).catch(() => null);
      let me = null, org = null, trial = null, role = null, used = null;
      if (isOrg(req)) { org = await orgOf(req.auth.org_id); role = await orgRole(req); used = org ? await seatsUsed(org.id) : null; }
      else { me = await userRow(req.auth.username); trial = { days: c.trial_days, plan: c.trial_plan, eligible: !!me && !me.trial_used_at && (me.plan || "free") === "free" && c.trial_days > 0, used_at: me ? me.trial_used_at || null : null }; }
      const pays = arr(await sbFetch("GET", "ecoscope_payments", null, `?owner=eq.${enc(owner)}&select=amount,currency,plan,interval,seats,provider,paid_at,period_end,reference,status&order=paid_at.desc&limit=24`).catch(() => []));
      const pick = (cur) => ({ pro: c[cur].pro, premium: c[cur].premium, seat: c[cur].seat });
      res.json({ providers: on, prices: { usd: on.stripe ? pick("usd") : null, ghs: on.paystack ? pick("ghs") : null }, trial, grace_days: c.grace_days,
        me: me ? { plan: me.plan, plan_source: me.plan_source || null, plan_until: me.plan_until || null } : null,
        org: org ? { id: org.id, name: org.name, seats: org.seats, used, billing_status: org.billing_status || null, billing_until: org.billing_until || null, role } : null,
        subscription: sub ? { plan: sub.plan, interval: sub.interval, seats: sub.seats, provider: sub.provider, status: sub.status, current_period_end: sub.current_period_end, cancel_at_period_end: !!sub.cancel_at_period_end, auto_renew: sub.auto_renew !== false, amount: sub.amount, currency: sub.currency, pending_plan: sub.pending_plan || null, card: sub.card_auth ? { last4: sub.card_auth.last4, brand: sub.card_auth.brand, channel: sub.card_auth.channel } : null, discount_code: sub.discount_code || null } : null,
        payments: pays }); }
    catch (e) { oops(res, e, "load billing"); } });

  app.post("/api/billing/code", async (req, res) => { if (!signedIn(req, res)) return;
    try { let cc; if (isOrg(req)) cc = await checkCode(req.body && req.body.code, "seat"); else { cc = await checkCode(req.body && req.body.code, "pro"); if (!cc.ok && /does not apply/.test(cc.error)) cc = await checkCode(req.body && req.body.code, "premium"); }
      if (!cc.ok) return res.status(400).json({ error: cc.error }); res.json({ code: cc.row.code, percent: Number(cc.row.percent), duration: cc.row.duration === "forever" ? "forever" : "once", plans: arr(cc.row.plans) }); }
    catch (e) { oops(res, e, "check the code"); } });

  // free trial of Pro: once per account, no card
  app.post("/api/billing/trial", async (req, res) => { if (!signedIn(req, res)) return;
    try { if (isOrg(req)) return res.status(400).json({ error: "Organisation accounts have their own trial." }); const c = await config(); const u = await userRow(req.auth.username);
      if (!u || u.trial_used_at) return res.status(400).json({ error: "You have already used your free trial." }); if ((u.plan || "free") !== "free") return res.status(400).json({ error: "You already have a paid plan." });
      if (!(c.trial_days > 0)) return res.status(400).json({ error: "Free trials are not offered right now." });
      const until = new Date(Date.now() + c.trial_days * DAY).toISOString(); const plan = PLANS.includes(c.trial_plan) ? c.trial_plan : "pro";
      const r = await sbFetch("PATCH", "ecoscope_users", { plan, plan_source: "trial", plan_until: until, trial_used_at: new Date().toISOString() }, `?username=eq.${enc(u.username)}`);
      if (!Array.isArray(r) || !r[0]) return res.status(500).json({ error: "Could not start the trial. Run supabase_upgrade_7.sql in Supabase." });
      forget(u.username); log(u.username, "Free trial started", `${plan} until ${until.slice(0, 10)}`); res.json({ ok: true, plan, until }); }
    catch (e) { oops(res, e, "start the trial"); } });

  // ── checkout ──
  app.post("/api/billing/checkout", async (req, res) => { if (!signedIn(req, res)) return;
    try { const q = await quote(req, req.body || {}); const base = appUrl(req); const u = await userRow(req.auth.username); const email = (q.org && q.org.email) || (u && u.email);
      if (!email) return res.status(400).json({ error: "Add an email address to your account first (Settings → Account)." });
      const owner = ownerKey(req); const meta = { owner, kind: q.kind, username: req.auth.username, org_id: q.org ? q.org.id : "", plan: q.plan, interval: q.interval, seats: String(q.seats), code: q.code || "" };
      if (q.provider === "stripe") {
        const product = await stripeProduct(q.c, q.item); let coupon;
        if (q.code && q.percent > 0) coupon = await stripeCoupon(q.code, q.percent, q.forever);
        const sub = await subOf(owner).catch(() => null);
        const s = await stripe("POST", "checkout/sessions", { mode: "subscription", ...(sub && sub.provider === "stripe" && sub.provider_customer ? { customer: sub.provider_customer } : { customer_email: email }),
          client_reference_id: req.auth.username, line_items: [{ quantity: q.seats, price_data: { currency: "usd", unit_amount: Math.round(q.unit * 100), recurring: { interval: q.interval }, product } }],
          ...(coupon ? { discounts: [{ coupon }] } : {}), metadata: meta, subscription_data: { metadata: meta },
          success_url: `${base}/?billing=stripe&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${base}/?billing=cancelled` });
        return res.json({ url: s.url }); }
      const reference = `eco_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
      const t = await paystack("POST", "transaction/initialize", { email, amount: Math.round(q.first * 100), currency: "GHS", reference, callback_url: `${base}/?billing=paystack`, channels: ["card", "mobile_money"],
        metadata: { ...meta, unit: q.unit, full: q.full, percent: q.percent, forever: q.forever ? 1 : 0, first: q.first } });
      res.json({ url: t.data.authorization_url, reference }); }
    catch (e) { oops(res, e, "start the payment"); } });
  const stripeProduct = async (c, item) => { if (c.stripe_products && c.stripe_products[item]) return c.stripe_products[item];
    const p = await stripe("POST", "products", { name: NAMES[item], metadata: { ecoscope: item } }); const fresh = await config(true); fresh.stripe_products = { ...(fresh.stripe_products || {}), [item]: p.id };
    try { await saveConfig(fresh); } catch (e) { /* the product still works this time */ } return p.id; };
  const stripeCoupon = async (code, percent, forever) => { const row = await codeRow(code); if (row && row.stripe_coupon) return row.stripe_coupon;
    const cp = await stripe("POST", "coupons", { percent_off: percent, duration: forever ? "forever" : "once", name: code.slice(0, 40) });
    if (row) await sbFetch("PATCH", "ecoscope_discounts", { stripe_coupon: cp.id }, `?code=eq.${enc(row.code)}`); return cp.id; };

  // ── Paystack: confirm a payment (on return from checkout, from the webhook, and for renewals) ──
  const paystackSettle = async (tx) => {
    if (!tx || tx.status !== "success") return { ok: false, error: "The payment was not completed." };
    const m = typeof tx.metadata === "string" ? JSON.parse(tx.metadata || "{}") : (tx.metadata || {});
    if (!m.owner || !m.plan) return { ok: false, error: "This payment is not an EcoScope subscription." };
    if (String(tx.currency).toUpperCase() !== "GHS") return { ok: false, error: "Unexpected currency." };
    const c = await config(); const item = m.kind === "org" ? "seat" : m.plan; const unit = priceOf(c, "paystack", item, m.interval);
    // the amount must match what the server quoted (or a renewal amount stored on the subscription)
    const expected = m.renewal ? Number(m.expected) : Number(m.first); if (!isFinite(expected) || Math.abs(tx.amount / 100 - expected) > 0.009) return { ok: false, error: "The amount paid does not match the price." };
    if (!m.renewal && unit != null && Math.abs(Number(m.unit) - unit) > 0.009 && !m.seat_change) console.warn("[billing] price changed since checkout; honouring the quoted price");
    const sub = await subOf(m.owner); const start = sub && sub.current_period_end && Date.parse(sub.current_period_end) > Date.now() && sub.status !== "expired" ? sub.current_period_end : new Date().toISOString();
    const periodEnd = m.seat_change ? sub.current_period_end : addInterval(start, m.interval);
    const a = tx.authorization || {}; const authorization = a.reusable && a.authorization_code ? { code: a.authorization_code, last4: a.last4, brand: a.brand || a.card_type, channel: a.channel, exp: `${a.exp_month || ""}/${a.exp_year || ""}` } : (sub && sub.card_auth && a.channel === "card" ? sub.card_auth : null);
    const renewAmount = m.renewal ? Number(m.full_next || m.expected) : (m.forever ? Number(m.first) : Number(m.full));
    return activate({ owner: m.owner, kind: m.kind, username: m.username, org_id: m.org_id || null, plan: m.kind === "org" ? "organisation" : m.plan, interval: m.interval, seats: parseInt(m.seats) || 1, provider: "paystack",
      periodEnd, customer: tx.customer && tx.customer.customer_code, authorization, amount: renewAmount, currency: "GHS", code: m.code || null, percent: Number(m.percent) || 0, forever: !!Number(m.forever),
      reference: tx.reference, email: tx.customer && tx.customer.email, auto_renew: !!authorization, firstPayment: !m.renewal && !m.seat_change, paidNow: tx.amount / 100 });
  };
  app.get("/api/billing/paystack/verify", async (req, res) => { if (!signedIn(req, res)) return;
    try { const ref = String(req.query.reference || ""); if (!/^[A-Za-z0-9_.=-]{6,100}$/.test(ref)) return res.status(400).json({ error: "Missing payment reference." });
      const v = await paystack("GET", `transaction/verify/${enc(ref)}`); const m = v.data && (typeof v.data.metadata === "string" ? JSON.parse(v.data.metadata || "{}") : v.data.metadata || {});
      if (m && m.owner && m.owner !== ownerKey(req)) return res.status(403).json({ error: "This payment belongs to another account." });
      const r = await paystackSettle(v.data); if (!r.ok && !r.duplicate) return res.status(400).json({ error: r.error }); res.json({ ok: true }); }
    catch (e) { oops(res, e, "confirm the payment"); } });

  // ── Stripe: confirm on return (the webhook does the same; whichever comes first wins) ──
  const stripePeriodEnd = (s) => { const t = s.current_period_end || (s.items && s.items.data && s.items.data[0] && s.items.data[0].current_period_end); return t ? new Date(t * 1000).toISOString() : null; };
  const stripeSync = async (subId, extra = {}) => {
    const s = await stripe("GET", `subscriptions/${subId}`); const m = s.metadata || {}; if (!m.owner) return { ok: false };
    const item = s.items && s.items.data && s.items.data[0]; const qty = (item && item.quantity) || parseInt(m.seats) || 1; const unit = item && item.price ? (item.price.unit_amount || 0) / 100 : null;
    const interval = (item && item.price && item.price.recurring && item.price.recurring.interval) || m.interval; const plan = m.kind === "org" ? "organisation" : m.plan;
    const status = s.status === "active" || s.status === "trialing" ? "active" : s.status === "past_due" || s.status === "unpaid" ? "past_due" : s.status === "canceled" ? "canceled" : s.status;
    if (status === "canceled") { const sub = await subOf(m.owner); if (sub && sub.provider_sub === s.id) await revoke(sub, "Stripe subscription cancelled"); return { ok: true }; }
    return activate({ owner: m.owner, kind: m.kind, username: m.username, org_id: m.org_id || null, plan, interval, seats: qty, provider: "stripe", periodEnd: stripePeriodEnd(s), customer: s.customer, providerSub: s.id,
      amount: unit != null ? Math.round(unit * qty * 100) / 100 : null, currency: "USD", status: status === "past_due" ? "past_due" : "active", code: m.code || null, ...extra }).then(async r => {
      if (s.cancel_at_period_end) { const sub = await subOf(m.owner); if (sub) await sbFetch("PATCH", "ecoscope_subscriptions", { cancel_at_period_end: true }, `?id=eq.${enc(sub.id)}`); } return r; });
  };
  app.post("/api/billing/stripe/confirm", async (req, res) => { if (!signedIn(req, res)) return;
    try { const id = String((req.body && req.body.session_id) || ""); if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(id)) return res.status(400).json({ error: "Missing checkout session." });
      const s = await stripe("GET", `checkout/sessions/${id}`); if (!s.metadata || s.metadata.owner !== ownerKey(req)) return res.status(403).json({ error: "This payment belongs to another account." });
      if (s.status !== "complete" || !s.subscription) return res.status(400).json({ error: "The payment was not completed." });
      const subId = typeof s.subscription === "string" ? s.subscription : s.subscription.id;
      const already = await subOf(s.metadata.owner); const first = !(already && already.provider_sub === subId);
      await stripeSync(subId, { reference: s.invoice ? `stripe_${typeof s.invoice === "string" ? s.invoice : s.invoice.id}` : `stripe_${s.id}`, firstPayment: first, email: s.customer_details && s.customer_details.email });
      res.json({ ok: true }); }
    catch (e) { oops(res, e, "confirm the payment"); } });

  // ── manage ──
  const mineOrFail = async (req, res) => { const owner = ownerKey(req); if (isOrg(req)) { const role = await orgRole(req); if (role !== "owner" && role !== "admin") { res.status(403).json({ error: "Only the organisation's owner or admins can manage billing." }); return null; } }
    const sub = await subOf(owner); if (!sub || ["expired"].includes(sub.status)) { res.status(400).json({ error: "There is no active subscription." }); return null; } return sub; };
  app.post("/api/billing/cancel", async (req, res) => { if (!signedIn(req, res)) return;
    try { const sub = await mineOrFail(req, res); if (!sub) return;
      if (sub.provider === "stripe" && sub.provider_sub) await stripe("POST", `subscriptions/${sub.provider_sub}`, { cancel_at_period_end: true });
      await sbFetch("PATCH", "ecoscope_subscriptions", { cancel_at_period_end: true, auto_renew: false, updated_at: new Date().toISOString() }, `?id=eq.${enc(sub.id)}`);
      log(req.auth.username, "Subscription cancelled", `ends ${String(sub.current_period_end).slice(0, 10)}`); res.json({ ok: true, ends: sub.current_period_end }); }
    catch (e) { oops(res, e, "cancel"); } });
  app.post("/api/billing/resume", async (req, res) => { if (!signedIn(req, res)) return;
    try { const sub = await mineOrFail(req, res); if (!sub) return;
      if (sub.provider === "stripe" && sub.provider_sub) await stripe("POST", `subscriptions/${sub.provider_sub}`, { cancel_at_period_end: false });
      await sbFetch("PATCH", "ecoscope_subscriptions", { cancel_at_period_end: false, auto_renew: sub.provider === "stripe" || !!sub.card_auth, updated_at: new Date().toISOString() }, `?id=eq.${enc(sub.id)}`);
      res.json({ ok: true }); }
    catch (e) { oops(res, e, "resume"); } });
  // switch plan or interval: Stripe changes now with proration; Paystack from the next renewal
  app.post("/api/billing/change", async (req, res) => { if (!signedIn(req, res)) return;
    try { if (isOrg(req)) return res.status(400).json({ error: "Organisations change seats, not plans." }); const sub = await mineOrFail(req, res); if (!sub) return;
      const plan = PLANS.includes(req.body && req.body.plan) ? req.body.plan : sub.plan, interval = INTERVALS.includes(req.body && req.body.interval) ? req.body.interval : sub.interval;
      if (plan === sub.plan && interval === sub.interval) return res.status(400).json({ error: "That is already your plan." });
      const c = await config(); const unit = priceOf(c, sub.provider, plan, interval); if (!unit) return res.status(400).json({ error: "Prices for that plan are not set yet." });
      if (sub.provider === "stripe") { const s = await stripe("GET", `subscriptions/${sub.provider_sub}`); const item = s.items.data[0]; const product = await stripeProduct(c, plan);
        await stripe("POST", `subscriptions/${sub.provider_sub}`, { items: [{ id: item.id, price_data: { currency: "usd", unit_amount: Math.round(unit * 100), recurring: { interval }, product } }], proration_behavior: "create_prorations", metadata: { ...(s.metadata || {}), plan, interval } });
        await stripeSync(sub.provider_sub); return res.json({ ok: true, now: true }); }
      await sbFetch("PATCH", "ecoscope_subscriptions", { pending_plan: { plan, interval, amount: unit }, updated_at: new Date().toISOString() }, `?id=eq.${enc(sub.id)}`);
      res.json({ ok: true, now: false, from: sub.current_period_end }); }
    catch (e) { oops(res, e, "change the plan"); } });
  // organisations: more or fewer seats
  app.post("/api/billing/seats", async (req, res) => { if (!signedIn(req, res)) return;
    try { if (!isOrg(req)) return res.status(400).json({ error: "Seats are for organisation accounts." }); const sub = await mineOrFail(req, res); if (!sub) return;
      const seats = parseInt(req.body && req.body.seats); const used = await seatsUsed(sub.org_id);
      if (!(seats >= 1) || seats > 5000) return res.status(400).json({ error: "Choose between 1 and 5,000 seats." }); if (seats < used) return res.status(400).json({ error: `You have ${used} members and open invitations; remove people before going below ${used} seats.` });
      if (seats === sub.seats) return res.status(400).json({ error: "That is already your number of seats." });
      const c = await config(); const unit = priceOf(c, sub.provider, "seat", sub.interval);
      if (sub.provider === "stripe") { const s = await stripe("GET", `subscriptions/${sub.provider_sub}`); const item = s.items.data[0];
        await stripe("POST", `subscriptions/${sub.provider_sub}`, { items: [{ id: item.id, quantity: seats }], proration_behavior: "create_prorations", metadata: { ...(s.metadata || {}), seats: String(seats) } });
        await stripeSync(sub.provider_sub); return res.json({ ok: true }); }
      // Paystack: fewer seats from the next renewal; more seats now, paying the unused part of this period
      if (seats < sub.seats) { await sbFetch("PATCH", "ecoscope_subscriptions", { pending_plan: { seats, amount: Math.round(unit * seats * 100) / 100 }, updated_at: new Date().toISOString() }, `?id=eq.${enc(sub.id)}`); return res.json({ ok: true, from: sub.current_period_end }); }
      const end = Date.parse(sub.current_period_end); const start = new Date(end); if (sub.interval === "year") start.setUTCFullYear(start.getUTCFullYear() - 1); else start.setUTCMonth(start.getUTCMonth() - 1);
      const share = Math.min(1, Math.max(0, end - Date.now()) / Math.max(DAY, end - start.getTime()));
      const due = Math.max(1, Math.round(unit * (seats - sub.seats) * share * 100) / 100); const reference = `eco_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
      const meta = { owner: sub.owner, kind: "org", username: req.auth.username, org_id: sub.org_id, plan: "organisation", interval: sub.interval, seats: String(seats), renewal: 1, seat_change: 1, expected: due, full_next: Math.round(unit * seats * 100) / 100 };
      if (sub.card_auth && sub.card_auth.code) { const r = await paystack("POST", "transaction/charge_authorization", { email: sub.email, amount: Math.round(due * 100), currency: "GHS", authorization_code: sub.card_auth.code, reference, metadata: meta });
        const out = await paystackSettle(r.data); if (!out.ok) return res.status(402).json({ error: "The card was not charged. Pay for the extra seats with mobile money or another card." }); return res.json({ ok: true, charged: due }); }
      const t = await paystack("POST", "transaction/initialize", { email: sub.email, amount: Math.round(due * 100), currency: "GHS", reference, callback_url: `${appUrl(req)}/?billing=paystack`, channels: ["card", "mobile_money"], metadata: meta });
      res.json({ url: t.data.authorization_url, due }); }
    catch (e) { oops(res, e, "change seats"); } });
  // renew now (Paystack mobile money, or after a failed card)
  app.post("/api/billing/renew", async (req, res) => { if (!signedIn(req, res)) return;
    try { const owner = ownerKey(req); const sub = await subOf(owner); if (!sub || sub.provider !== "paystack") return res.status(400).json({ error: "Nothing to renew here." });
      if (isOrg(req)) { const role = await orgRole(req); if (role !== "owner" && role !== "admin") return res.status(403).json({ error: "Only the organisation's owner or admins can renew." }); }
      const next = renewalTerms(sub); const reference = `eco_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
      const t = await paystack("POST", "transaction/initialize", { email: sub.email, amount: Math.round(next.amount * 100), currency: "GHS", reference, callback_url: `${appUrl(req)}/?billing=paystack`, channels: ["card", "mobile_money"],
        metadata: { owner: sub.owner, kind: sub.kind, username: req.auth.username, org_id: sub.org_id || "", plan: next.plan, interval: next.interval, seats: String(next.seats), renewal: 1, expected: next.amount, full_next: next.amount, code: sub.discount_forever ? sub.discount_code : "", percent: sub.discount_forever ? sub.discount_percent : 0, forever: sub.discount_forever ? 1 : 0 } });
      res.json({ url: t.data.authorization_url }); }
    catch (e) { oops(res, e, "start the renewal"); } });
  const renewalTerms = (sub) => { const p = sub.pending_plan || {}; return { plan: p.plan || sub.plan, interval: p.interval || sub.interval, seats: p.seats || sub.seats || 1, amount: Number(p.amount || sub.amount) }; };
  // Stripe's own page for cards and invoices
  app.post("/api/billing/portal", async (req, res) => { if (!signedIn(req, res)) return;
    try { const sub = await mineOrFail(req, res); if (!sub) return; if (sub.provider !== "stripe" || !sub.provider_customer) return res.status(400).json({ error: "Card details for mobile money and cedi payments are handled at checkout." });
      const p = await stripe("POST", "billing_portal/sessions", { customer: sub.provider_customer, return_url: `${appUrl(req)}/?billing=portal` }); res.json({ url: p.url }); }
    catch (e) { oops(res, e, "open the billing page"); } });

  // ── webhooks (public; signatures checked on the raw body) ──
  app.post("/api/billing/stripe/webhook", async (req, res) => {
    const raw = req.rawBody || (Buffer.isBuffer(req.body) ? req.body.toString("utf8") : ""); if (!stripeSigOk(raw, req.headers["stripe-signature"], STRIPE_WH())) return res.status(400).send("bad signature");
    let ev; try { ev = JSON.parse(raw); } catch (e) { return res.status(400).send("bad json"); }
    try { const o = ev.data && ev.data.object || {};
      if (ev.type === "checkout.session.completed" && o.mode === "subscription" && o.subscription) { const subId = typeof o.subscription === "string" ? o.subscription : o.subscription.id; const already = o.metadata && await subOf(o.metadata.owner);
        await stripeSync(subId, { reference: o.invoice ? `stripe_${typeof o.invoice === "string" ? o.invoice : o.invoice.id}` : `stripe_${o.id}`, firstPayment: !(already && already.provider_sub === subId), email: o.customer_details && o.customer_details.email }); }
      else if (ev.type === "invoice.paid" || ev.type === "invoice.payment_succeeded") { const subId = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription); if (subId && o.amount_paid > 0) await stripeSync(typeof subId === "string" ? subId : subId.id, { reference: `stripe_${o.id}`, email: o.customer_email, firstPayment: o.billing_reason === "subscription_create" }); }
      else if (ev.type === "invoice.payment_failed") { const subId = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription);
        const rows = subId ? arr(await sbFetch("GET", "ecoscope_subscriptions", null, `?provider_sub=eq.${enc(typeof subId === "string" ? subId : subId.id)}&select=*`)) : []; for (const s of rows) { await sbFetch("PATCH", "ecoscope_subscriptions", { status: "past_due", failed_at: new Date().toISOString() }, `?id=eq.${enc(s.id)}`); if (s.email && mail && mail.billingFailed) mail.billingFailed(s.email, s.kind === "org" ? NAMES.seat : NAMES[s.plan], null).catch(() => {}); } }
      else if (ev.type === "customer.subscription.updated") await stripeSync(o.id);
      else if (ev.type === "customer.subscription.deleted") { const rows = arr(await sbFetch("GET", "ecoscope_subscriptions", null, `?provider_sub=eq.${enc(o.id)}&select=*`)); for (const s of rows) if (s.status !== "expired") await revoke(s, "Stripe subscription ended"); }
      res.json({ received: true }); }
    catch (e) { console.error("[billing] stripe webhook:", e.message); res.status(500).json({ error: "retry" }); } });
  app.post("/api/billing/paystack/webhook", async (req, res) => {
    const raw = req.rawBody || (Buffer.isBuffer(req.body) ? req.body.toString("utf8") : ""); if (!paystackSigOk(raw, req.headers["x-paystack-signature"], PAYSTACK())) return res.status(400).send("bad signature");
    let ev; try { ev = JSON.parse(raw); } catch (e) { return res.status(400).send("bad json"); }
    try { if (ev.event === "charge.success" && ev.data && ev.data.reference) { const v = await paystack("GET", `transaction/verify/${enc(ev.data.reference)}`); await paystackSettle(v.data); } res.json({ received: true }); }
    catch (e) { console.error("[billing] paystack webhook:", e.message); res.status(500).json({ error: "retry" }); } });

  // ── renewal and expiry job ──
  const tick = async () => { const c = await config(true); const now = Date.now(); const grace = Math.max(0, Number(c.grace_days) || 0) * DAY; const out = { renewed: 0, failed: 0, expired: 0, trials: 0, reminded: 0 };
    const subs = arr(await sbFetch("GET", "ecoscope_subscriptions", null, "?status=in.(active,past_due)&select=*"));
    for (const s of subs) { const end = Date.parse(s.current_period_end || 0);
      // Paystack card renewals
      if (s.provider === "paystack" && s.auto_renew !== false && !s.cancel_at_period_end && s.card_auth && s.card_auth.code && end <= now && end + grace > now && (!s.failed_at || now - Date.parse(s.failed_at) > DAY)) {
        const next = renewalTerms(s); const reference = `eco_${Date.now().toString(36)}_${crypto.randomBytes(5).toString("hex")}`;
        const meta = { owner: s.owner, kind: s.kind, username: s.username || "", org_id: s.org_id || "", plan: next.plan, interval: next.interval, seats: String(next.seats), renewal: 1, expected: next.amount, full_next: next.amount, code: s.discount_forever ? s.discount_code : "", percent: s.discount_forever ? s.discount_percent : 0, forever: s.discount_forever ? 1 : 0 };
        try { const r = await paystack("POST", "transaction/charge_authorization", { email: s.email, amount: Math.round(next.amount * 100), currency: "GHS", authorization_code: s.card_auth.code, reference, metadata: meta });
          const ok = r.data && r.data.status === "success" ? await paystackSettle(r.data) : { ok: false }; if (ok.ok || ok.duplicate) { out.renewed++; continue; } throw new Error((r.data && r.data.gateway_response) || "declined"); }
        catch (e) { out.failed++; await sbFetch("PATCH", "ecoscope_subscriptions", { status: "past_due", failed_at: new Date().toISOString() }, `?id=eq.${enc(s.id)}`); if (s.email && mail && mail.billingFailed && !s.failed_at) mail.billingFailed(s.email, s.kind === "org" ? NAMES.seat : NAMES[s.plan], new Date(end + grace).toISOString()).catch(() => {}); continue; } }
      // reminders for mobile money (no card to charge)
      if (s.provider === "paystack" && !(s.card_auth && s.card_auth.code) && !s.cancel_at_period_end && end - now < (Number(c.reminder_days) || 5) * DAY && end > now && !s.reminded_at) {
        out.reminded++; await sbFetch("PATCH", "ecoscope_subscriptions", { reminded_at: new Date().toISOString() }, `?id=eq.${enc(s.id)}`); if (s.email && mail && mail.billingRenewReminder) mail.billingRenewReminder(s.email, s.kind === "org" ? NAMES.seat : NAMES[s.plan], s.current_period_end, fmtMoney(renewalTerms(s).amount, s.currency)).catch(() => {}); }
      // the period and grace are over
      if (end + grace <= now) { out.expired++; await revoke(s, s.cancel_at_period_end ? "cancelled; period over" : "no payment after the grace period"); } }
    // free trials that ended
    try { const trials = arr(await sbFetch("GET", "ecoscope_users", null, `?plan_source=eq.trial&plan_until=lt.${enc(new Date().toISOString())}&select=username,email`));
      for (const u of trials) { await sbFetch("PATCH", "ecoscope_users", { plan: "free", plan_source: null, plan_until: null }, `?username=eq.${enc(u.username)}`); forget(u.username); out.trials++; if (u.email && mail && mail.trialEnded) mail.trialEnded(u.email).catch(() => {}); } } catch (e) { /* columns missing */ }
    // organisation trials that ended without payment
    try { const orgs = arr(await sbFetch("GET", "ecoscope_orgs", null, `?billing_status=eq.trial&billing_until=lt.${enc(new Date().toISOString())}&select=id,name`));
      for (const o of orgs) { await sbFetch("PATCH", "ecoscope_orgs", { billing_status: "expired" }, `?id=eq.${enc(o.id)}`); out.expired++; } } catch (e) { /* columns missing */ }
    return out; };
  if (!noTimers) { const run = () => tick().then(o => { if (o.renewed || o.failed || o.expired || o.trials || o.reminded) console.log("[billing] job:", JSON.stringify(o)); }).catch(e => console.error("[billing] job:", e.message));
    setTimeout(run, 60e3); setInterval(run, 30 * 60e3); }

  // ── organisation approval hook (org_routes calls this) ──
  const orgApproved = async (orgId, mode) => { const c = await config(); const p = mode === "manual" ? { billing_status: "manual", billing_until: null } : { billing_status: "trial", billing_until: new Date(Date.now() + (Number(c.org_trial_days) || 14) * DAY).toISOString() };
    try { await sbFetch("PATCH", "ecoscope_orgs", p, `?id=eq.${enc(orgId)}`); } catch (e) { /* before supabase_upgrade_7.sql */ } return p; };

  // ── EcoScope owner: prices, codes, subscriptions, payments ──
  const owner = (req, res) => { if (!req.auth || !req.auth.admin || req.auth.role === "deputy") { res.status(403).json({ error: "Only the EcoScope owner can manage billing." }); return false; } return true; };
  app.get("/api/admin/billing/config", async (req, res) => { if (!owner(req, res)) return; try { const c = await config(true); res.json({ config: c, keys: { stripe: !!STRIPE(), stripe_webhook: !!STRIPE_WH(), paystack: !!PAYSTACK() }, webhooks: { stripe: `${appUrl(req)}/api/billing/stripe/webhook`, paystack: `${appUrl(req)}/api/billing/paystack/webhook` } }); } catch (e) { oops(res, e, "load the billing settings"); } });
  app.put("/api/admin/billing/config", async (req, res) => { if (!owner(req, res)) return;
    try { const b = req.body || {}; const c = await config(true);
      for (const cur of ["usd", "ghs"]) for (const it of ["pro", "premium", "seat"]) for (const iv of INTERVALS) { const v = b[cur] && b[cur][it] && b[cur][it][iv]; if (v !== undefined) c[cur][it][iv] = money(v); }
      const int = (v, lo, hi, d) => { const n = parseInt(v); return isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
      if (b.trial_days !== undefined) c.trial_days = int(b.trial_days, 0, 90, 14); if (b.org_trial_days !== undefined) c.org_trial_days = int(b.org_trial_days, 0, 90, 14);
      if (b.grace_days !== undefined) c.grace_days = int(b.grace_days, 0, 30, 3); if (b.reminder_days !== undefined) c.reminder_days = int(b.reminder_days, 1, 30, 5);
      if (PLANS.includes(b.trial_plan)) c.trial_plan = b.trial_plan; if (b.providers) c.providers = { stripe: b.providers.stripe !== false, paystack: b.providers.paystack !== false };
      await saveConfig(c); log(req.auth.username, "Billing settings changed", "prices and options"); res.json({ ok: true, config: c }); }
    catch (e) { oops(res, e, "save the billing settings"); } });
  app.get("/api/admin/billing/codes", async (req, res) => { if (!owner(req, res)) return; try { res.json({ codes: arr(await sbFetch("GET", "ecoscope_discounts", null, "?select=*&order=created_at.desc")) }); } catch (e) { oops(res, e, "load the codes"); } });
  app.post("/api/admin/billing/codes", async (req, res) => { if (!owner(req, res)) return;
    try { const b = req.body || {}; const code = String(b.code || "").trim().toUpperCase(); if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return res.status(400).json({ error: "Codes use 3 to 30 letters, numbers, - or _." });
      const percent = Math.round(Number(b.percent)); if (!(percent >= 1 && percent <= 100)) return res.status(400).json({ error: "The discount must be 1 to 100 percent." });
      if (await codeRow(code)) return res.status(409).json({ error: "That code already exists." });
      const plans = arr(b.plans).filter(p => ["pro", "premium", "org"].includes(p));
      const row = { code, percent, duration: b.duration === "forever" ? "forever" : "once", plans, max_uses: parseInt(b.max_uses) > 0 ? parseInt(b.max_uses) : null, used: 0, expires_at: b.expires_at ? new Date(b.expires_at).toISOString() : null, active: true, note: clean(b.note, 200) || null, created_at: new Date().toISOString(), created_by: req.auth.username };
      const r = await sbFetch("POST", "ecoscope_discounts", row); if (!Array.isArray(r) || !r[0]) return res.status(500).json({ error: "Could not save the code. Run supabase_upgrade_7.sql in Supabase." });
      log(req.auth.username, "Discount code created", `${code} · ${percent}% ${row.duration}`); res.json({ ok: true, code: row }); }
    catch (e) { oops(res, e, "create the code"); } });
  app.patch("/api/admin/billing/codes/:code", async (req, res) => { if (!owner(req, res)) return;
    try { const p = {}; if (req.body && req.body.active !== undefined) p.active = !!req.body.active; if (!Object.keys(p).length) return res.status(400).json({ error: "Nothing to change." });
      await sbFetch("PATCH", "ecoscope_discounts", p, `?code=eq.${enc(String(req.params.code).toUpperCase())}`); res.json({ ok: true }); }
    catch (e) { oops(res, e, "change the code"); } });
  app.get("/api/admin/billing/overview", async (req, res) => { if (!owner(req, res)) return;
    try { const subs = arr(await sbFetch("GET", "ecoscope_subscriptions", null, "?select=*&order=updated_at.desc&limit=500")); const pays = arr(await sbFetch("GET", "ecoscope_payments", null, "?select=*&order=paid_at.desc&limit=200"));
      const live = subs.filter(s => s.status === "active" || s.status === "past_due"); const mrr = { USD: 0, GHS: 0 }; live.forEach(s => { if (s.cancel_at_period_end) return; const m = Number(s.amount || 0) / (s.interval === "year" ? 12 : 1); const cur = String(s.currency || "USD").toUpperCase(); mrr[cur] = (mrr[cur] || 0) + m; });
      const since = Date.now() - 30 * DAY; const month = { USD: 0, GHS: 0 }; pays.filter(p => Date.parse(p.paid_at) > since).forEach(p => { const cur = String(p.currency || "USD").toUpperCase(); month[cur] = (month[cur] || 0) + Number(p.amount || 0); });
      res.json({ subscriptions: subs.map(({ card_auth, ...s }) => ({ ...s, card: card_auth ? { last4: card_auth.last4, brand: card_auth.brand, channel: card_auth.channel } : null })), payments: pays, mrr, last30: month,
        counts: { active: live.length, past_due: subs.filter(s => s.status === "past_due").length, cancelling: live.filter(s => s.cancel_at_period_end).length } }); }
    catch (e) { oops(res, e, "load billing"); } });
  app.post("/api/admin/billing/org/:id", async (req, res) => { if (!owner(req, res)) return;
    try { const mode = req.body && req.body.mode; if (!["manual", "trial", "none"].includes(mode)) return res.status(400).json({ error: "Choose manual, trial or none." });
      const p = mode === "none" ? { billing_status: "expired" } : await orgApproved(req.params.id, mode); if (mode === "none") await sbFetch("PATCH", "ecoscope_orgs", p, `?id=eq.${enc(req.params.id)}`);
      log(req.auth.username, "Organisation billing changed", `${req.params.id} → ${mode}`); res.json({ ok: true, ...p }); }
    catch (e) { oops(res, e, "change the organisation's billing"); } });

  return { tick, orgApproved, activate, config };
};
module.exports.stripeSigOk = stripeSigOk; module.exports.paystackSigOk = paystackSigOk; module.exports.form = form;
