// org_routes.js  —  organisation accounts
// An organisation signs up with its name, email and password (POST /api/org/signup). The account starts "pending"
// until the EcoScope owner approves it in the Admin panel and sets its seats. Once active, the organisation's
// admins invite team members by email; each member gets their own login (separate from any individual account),
// a role (admin, researcher, viewer), a job title and the features the organisation lets them use.
// Tables: ecoscope_orgs, ecoscope_org_members, plus account_type / org_id / org_access / org_title on ecoscope_users
// (supabase_upgrade_5.sql). Usage in server.js:  require("./org_routes")(app, { sbFetch, logActivity, auth: AUTH });

const crypto = require("crypto");
const express = require("express");

module.exports = function registerOrgs(app, { sbFetch, logActivity, auth, billing }) {
  const enc = encodeURIComponent; const clean = (s, n) => String(s ?? "").trim().slice(0, n);
  const ROLES = ["admin", "researcher", "viewer"];
  const KINDS = ["University", "Research institute", "Think tank", "Government ministry or agency", "Central bank", "Statistics office", "International organisation", "NGO or foundation", "Bank or financial firm", "Company", "Consultancy", "Other"];
  const SIZES = ["1-5", "6-20", "21-50", "51-200", "201-1000", "1000+"];
  const FEATURES = { finance: "Financial Engineering Lab", impact: "Policy Impact Lab", ecoscript: "Full EcoScript and Workbench", ai: "AI analysis", share: "Share projects" };
  const ALL_ON = Object.fromEntries(Object.keys(FEATURES).map(k => [k, true]));
  const cleanAccess = (a) => { const o = {}; for (const k of Object.keys(FEATURES)) o[k] = !a || a[k] !== false; return o; };
  const deny = (res, code, msg) => res.status(code).json({ error: msg });
  const fail = (res, e, what) => { console.error(`[orgs] ${what}:`, e && (e.message || JSON.stringify(e).slice(0, 200))); if (!res.headersSent) res.status(500).json({ error: `Could not ${what}. Has supabase_upgrade_5.sql been run in Supabase?` }); };
  const arr = (r) => (Array.isArray(r) ? r : []);
  const log = (u, a, d) => { try { logActivity(u, a, String(d).slice(0, 300)); } catch (e) { /* never blocks */ } };
  const slug = (s) => clean(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "org";
  const inList = (names) => `(${names.map(n => `"${String(n).replace(/"/g, "")}"`).join(",")})`;
  const userBy = async (q) => arr(await sbFetch("GET", "ecoscope_users", null, q))[0] || null;
  const orgOf = async (id) => arr(await sbFetch("GET", "ecoscope_orgs", null, `?id=eq.${enc(id)}&select=*`))[0] || null;
  const members = async (id) => arr(await sbFetch("GET", "ecoscope_org_members", null, `?org_id=eq.${enc(id)}&select=username,role,added_at,added_by&order=added_at.asc`));
  const freeUsername = async (base) => { base = base.replace(/[^a-z0-9_.-]/gi, "").slice(0, 30) || "org"; for (let i = 0; i < 20; i++) { const u = i ? `${base}${i === 1 ? "" : "-"}${crypto.randomBytes(2).toString("hex")}` : base; if (u.length >= 3 && !(await userBy(`?username=ilike.${enc(u)}&select=id`))) return u; } return `${base}-${crypto.randomBytes(4).toString("hex")}`; };

  // ── sign-up: public. Creates the organisation (pending) and its owner account ──
  const SIGNUPS = new Map();
  app.post("/api/org/signup", async (req, res) => {
    try { const k = req.ip || "x"; const f = SIGNUPS.get(k); const now = Date.now(); if (f && now - f.t < 3600e3 && f.n >= 5) return deny(res, 429, "Too many sign-ups from this connection. Please try again in an hour.");
      SIGNUPS.set(k, f && now - f.t < 3600e3 ? { t: f.t, n: f.n + 1 } : { t: now, n: 1 }); if (SIGNUPS.size > 10000) SIGNUPS.clear();
      const b = req.body || {}; const name = clean(b.org_name, 120); const email = clean(b.email, 254).toLowerCase(); const password = String(b.password || "");
      if (name.length < 2) return deny(res, 400, "Enter the organisation's name.");
      if (!auth.okEmail(email)) return deny(res, 400, "Enter a valid email address.");
      if (!auth.strong(password)) return deny(res, 400, auth.PW_RULE);
      if (await userBy(`?email=eq.${enc(email)}&select=id`)) return deny(res, 409, "That email already has an EcoScope account. Use another email for the organisation, for example a shared work address.");
      const id = crypto.randomUUID(); const at = new Date().toISOString(); const username = await freeUsername(slug(name));
      const org = { id, name, slug: `${slug(name)}-${id.slice(0, 4)}`, email, status: "pending", seats: 10, plan: "premium", owner: username, country: clean(b.country, 60) || null, kind: KINDS.includes(b.kind) ? b.kind : null, team_size: SIZES.includes(b.team_size) ? b.team_size : null, created_at: at, created_by: username };
      const o = await sbFetch("POST", "ecoscope_orgs", org); if (!Array.isArray(o)) return fail(res, o, "create the organisation");
      const user = { id: Date.now().toString(36) + crypto.randomBytes(6).toString("hex"), username, email, password_hash: await auth.hashPw(password), role: "user", plan: "free", plan_status: "active", country: "GH", settings: {}, created_at: at,
        account_type: "org_owner", org_id: id, org_access: ALL_ON, org_title: clean(b.title, 80) || "Account owner" };
      const u = await sbFetch("POST", "ecoscope_users", user); if (!Array.isArray(u) || !u[0]) { await sbFetch("DELETE", "ecoscope_orgs", null, `?id=eq.${enc(id)}`); return fail(res, u, "create the organisation account"); }
      await sbFetch("POST", "ecoscope_org_members", { org_id: id, username, role: "admin", added_at: at, added_by: username });
      log(username, "Organisation signed up", `${name} · ${email} · waiting for approval`);
      try { if (auth.mail && auth.mail.orgReceived) await auth.mail.orgReceived(email, name); } catch (e) { /* email is optional */ }
      const { password_hash, ...safe } = u[0]; res.json({ user: safe, org: { id, name, status: "pending" } }); }
    catch (e) { fail(res, e, "sign the organisation up"); } });

  // ── who am I in my organisation ──
  const mine = async (req, res, adminOnly = false, activeOnly = true) => {
    if (!req.auth) { deny(res, 401, "Please sign in again."); return null; }
    if (!req.auth.org_id || !["org_owner", "org_member"].includes(req.auth.account)) { deny(res, 403, "This is for organisation accounts. Individual accounts cannot manage organisations."); return null; }
    try { const org = await orgOf(req.auth.org_id); if (!org) { deny(res, 404, "Organisation not found."); return null; }
      if (activeOnly && org.status !== "active") { deny(res, 403, org.status === "pending" ? "Your organisation is waiting for approval by the EcoScope team." : "Your organisation's account is not active. Contact support."); return null; }
      const m = arr(await sbFetch("GET", "ecoscope_org_members", null, `?org_id=eq.${enc(org.id)}&username=eq.${enc(req.auth.username)}&select=role`))[0];
      const owner = req.auth.account === "org_owner"; const role = owner ? "admin" : (m ? m.role : null); if (!role) { deny(res, 403, "You are no longer a member of this organisation."); return null; }
      if (adminOnly && role !== "admin") { deny(res, 403, "Only organisation admins can do this."); return null; }
      return { org, role, owner }; } catch (e) { fail(res, e, "check your organisation"); return null; } };

  // ── profile: country, type, team size, website, about ──
  app.get("/api/org/profile", async (req, res) => { const m = await mine(req, res, false, false); if (!m) return; res.json({ org: m.org, role: m.role, owner: m.owner, kinds: KINDS, sizes: SIZES, features: FEATURES }); });
  app.patch("/api/org/profile", async (req, res) => { const m = await mine(req, res, true, false); if (!m) return;
    try { const b = req.body || {}; const p = {};
      if (b.name !== undefined) { const n = clean(b.name, 120); if (n.length < 2) return deny(res, 400, "The name is too short."); p.name = n; }
      if (b.country !== undefined) p.country = clean(b.country, 60) || null; if (b.kind !== undefined) p.kind = KINDS.includes(b.kind) ? b.kind : null;
      if (b.team_size !== undefined) p.team_size = SIZES.includes(b.team_size) ? b.team_size : null; if (b.about !== undefined) p.about = clean(b.about, 600) || null;
      if (b.website !== undefined) p.website = /^https?:\/\/[^\s]+$/i.test(String(b.website)) ? clean(b.website, 200) : null;
      if (!Object.keys(p).length) return deny(res, 400, "Nothing to change.");
      const r = await sbFetch("PATCH", "ecoscope_orgs", p, `?id=eq.${enc(m.org.id)}`); if (!Array.isArray(r)) return fail(res, r, "save the profile");
      log(req.auth.username, "Organisation profile updated", `${m.org.name}: ${Object.keys(p).join(", ")}`); res.json({ ok: true, org: r[0] }); } catch (e) { fail(res, e, "save the profile"); } });

  // ── team: members, pending invitations, roles, titles, feature access ──
  app.get("/api/org/team", async (req, res) => { const m = await mine(req, res); if (!m) return;
    try { const mem = await members(m.org.id); const names = mem.map(x => x.username);
      const us = names.length ? arr(await sbFetch("GET", "ecoscope_users", null, `?username=in.${inList(names)}&select=username,email,country,plan_status,last_login,account_type,org_access,org_title`)) : [];
      const inv = arr(await sbFetch("GET", "ecoscope_users", null, `?org_id=eq.${enc(m.org.id)}&plan_status=eq.invited&select=email,org_title,org_access,created_at,username`));
      const pending = inv.map(i => ({ email: m.role === "admin" ? i.email : null, title: i.org_title, access: cleanAccess(i.org_access), sent: i.created_at, key: i.username, role: (i.org_access && i.org_access._role) || "researcher" }));
      const rows = mem.map(x => { const u = us.find(v => v.username === x.username) || {}; return { username: x.username, role: x.role, owner: u.account_type === "org_owner", title: u.org_title || null, email: m.role === "admin" ? u.email || null : null, country: u.country || null, last_login: u.last_login || null, status: u.plan_status || null, access: cleanAccess(u.org_access), added_at: x.added_at }; });
      res.json({ members: rows, invites: m.role === "admin" ? pending : [], seats: m.org.seats || 10, used: rows.length + pending.length, features: FEATURES, role: m.role }); } catch (e) { fail(res, e, "load the team"); } });

  app.post("/api/org/invite", async (req, res) => { const m = await mine(req, res, true); if (!m) return;
    try { const b = req.body || {}; const email = clean(b.email, 254).toLowerCase(); const role = ROLES.includes(b.role) ? b.role : "researcher";
      if (!auth.okEmail(email)) return deny(res, 400, "Enter a valid email address.");
      const ex = await userBy(`?email=eq.${enc(email)}&select=id,org_id,plan_status`);
      if (ex && !(ex.org_id === m.org.id && ex.plan_status === "invited")) return deny(res, 409, "That email already has an EcoScope account. Team members need their own organisation login: use their work email or another address.");
      const mem = await members(m.org.id); const inv = arr(await sbFetch("GET", "ecoscope_users", null, `?org_id=eq.${enc(m.org.id)}&plan_status=eq.invited&select=id`));
      if (!ex && mem.length + inv.length >= (m.org.seats || 10)) return deny(res, 409, `All ${m.org.seats || 10} seats are taken (members plus open invitations). Remove someone or ask EcoScope for more seats.`);
      const access = { ...cleanAccess(b.access), _role: role }; let token;
      if (ex) { token = await auth.renewInvite(ex); await sbFetch("PATCH", "ecoscope_users", { org_access: access, org_title: clean(b.title, 80) || null }, `?id=eq.${enc(ex.id)}`); }
      else { const row = await auth.createInvited(email, "user", req.auth.username); token = row.invite_token;
        await sbFetch("PATCH", "ecoscope_users", { account_type: "org_member", org_id: m.org.id, org_access: access, org_title: clean(b.title, 80) || null, plan: "premium" }, `?id=eq.${enc(row.id)}`); }
      let mailed = { sent: false }; const url = auth.mail.link(req, `invite=${token}`);
      try { mailed = await auth.mail.orgInvite(email, m.org.name, req.auth.username, role, url, 14); } catch (e) { /* link still shown */ }
      log(req.auth.username, "Organisation invitation sent", `${m.org.name}: ${email} as ${role}`);
      res.json({ ok: true, emailed: !!mailed.sent, link: mailed.sent ? undefined : url }); } catch (e) { fail(res, e, "send the invitation"); } });
  app.delete("/api/org/invite/:key", async (req, res) => { const m = await mine(req, res, true); if (!m) return;
    try { const r = await sbFetch("DELETE", "ecoscope_users", null, `?username=eq.${enc(req.params.key)}&org_id=eq.${enc(m.org.id)}&plan_status=eq.invited`); log(req.auth.username, "Organisation invitation cancelled", m.org.name); res.json({ ok: true, removed: arr(r).length }); } catch (e) { fail(res, e, "cancel the invitation"); } });

  // when a member accepts, add the membership row (the invite flow in auth_projects creates the login)
  const ensureMembership = async (u) => { if (!u || u.account_type !== "org_member" || !u.org_id || u.plan_status !== "active") return;
    const has = arr(await sbFetch("GET", "ecoscope_org_members", null, `?org_id=eq.${enc(u.org_id)}&username=eq.${enc(u.username)}&select=username`)).length; if (has) return;
    const role = (u.org_access && ROLES.includes(u.org_access._role)) ? u.org_access._role : "researcher";
    await sbFetch("POST", "ecoscope_org_members", { org_id: u.org_id, username: u.username, role, added_at: new Date().toISOString(), added_by: "invitation" }); };
  app.post("/api/org/join", async (req, res) => { if (!req.auth) return deny(res, 401, "Please sign in again.");
    try { const u = await userBy(`?username=eq.${enc(req.auth.username)}&select=username,account_type,org_id,org_access,plan_status`); await ensureMembership(u); res.json({ ok: true }); } catch (e) { fail(res, e, "join the organisation"); } });

  app.patch("/api/org/members/:user", async (req, res) => { const m = await mine(req, res, true); if (!m) return;
    try { const un = req.params.user; const t = (await members(m.org.id)).find(x => x.username === un); if (!t) return deny(res, 404, "Not a member.");
      const u = await userBy(`?username=eq.${enc(un)}&select=account_type,org_access`); const b = req.body || {};
      if (u && u.account_type === "org_owner" && (b.role || b.access)) return deny(res, 400, "The account owner always has full access.");
      if (b.role !== undefined) { if (!ROLES.includes(b.role)) return deny(res, 400, "Choose admin, researcher or viewer.");
        const admins = (await members(m.org.id)).filter(x => x.role === "admin"); if (t.role === "admin" && b.role !== "admin" && admins.length < 2) return deny(res, 409, "An organisation needs at least one admin.");
        await sbFetch("PATCH", "ecoscope_org_members", { role: b.role }, `?org_id=eq.${enc(m.org.id)}&username=eq.${enc(un)}`); }
      const up = {}; if (b.access !== undefined) up.org_access = { ...cleanAccess(b.access), _role: b.role || t.role }; if (b.title !== undefined) up.org_title = clean(b.title, 80) || null;
      if (Object.keys(up).length) await sbFetch("PATCH", "ecoscope_users", up, `?username=eq.${enc(un)}&org_id=eq.${enc(m.org.id)}`);
      auth.forget(un); log(req.auth.username, "Organisation member updated", `${m.org.name}: ${un} ${b.role ? `role ${b.role} ` : ""}${b.access ? "access changed " : ""}${b.title !== undefined ? "title changed" : ""}`); res.json({ ok: true }); } catch (e) { fail(res, e, "update the member"); } });
  // remove: the member's organisation login is closed (their projects stay, owned by them, for the admins to review)
  app.delete("/api/org/members/:user", async (req, res) => { const m = await mine(req, res, true); if (!m) return;
    try { const un = req.params.user; if (un === req.auth.username) return deny(res, 400, "You cannot remove yourself."); const t = (await members(m.org.id)).find(x => x.username === un); if (!t) return deny(res, 404, "Not a member.");
      const u = await userBy(`?username=eq.${enc(un)}&select=account_type`); if (u && u.account_type === "org_owner") return deny(res, 400, "The account owner cannot be removed.");
      await sbFetch("DELETE", "ecoscope_org_members", null, `?org_id=eq.${enc(m.org.id)}&username=eq.${enc(un)}`);
      await sbFetch("PATCH", "ecoscope_users", { plan_status: "suspended", account_type: "org_removed" }, `?username=eq.${enc(un)}&org_id=eq.${enc(m.org.id)}`); auth.forget(un);
      log(req.auth.username, "Organisation member removed", `${m.org.name}: ${un}`); res.json({ ok: true }); } catch (e) { fail(res, e, "remove the member"); } });
  app.patch("/api/org/me", async (req, res) => { const m = await mine(req, res, false, false); if (!m) return;
    try { const t = clean(req.body && req.body.title, 80); await sbFetch("PATCH", "ecoscope_users", { org_title: t || null }, `?username=eq.${enc(req.auth.username)}`); res.json({ ok: true }); } catch (e) { fail(res, e, "save your title"); } });

  // ── home: KPIs, usage over time, top actions, recent activity, team projects, organisation datasets ──
  app.get("/api/org/overview", async (req, res) => { const m = await mine(req, res); if (!m) return;
    try { const days = Math.min(Math.max(parseInt(req.query.days) || 30, 7), 180); const since = new Date(Date.now() - days * 864e5).toISOString();
      const mem = await members(m.org.id); const names = mem.map(x => x.username);
      const acts = names.length ? arr(await sbFetch("GET", "ecoscope_activity", null, `?username=in.${inList(names)}&ts=gte.${enc(since)}&select=username,action,ts&order=ts.desc&limit=5000`)) : [];
      const projects = names.length ? arr(await sbFetch("GET", "ecoscope_projects", null, `?owner=in.${inList(names)}&select=id,owner,name,status,updated_at,domain&order=updated_at.desc&limit=500`)) : [];
      let shares = []; if (projects.length) shares = arr(await sbFetch("GET", "ecoscope_project_members", null, `?project_id=in.${inList(projects.map(p => p.id))}&select=project_id,username,role`));
      const team = projects.map(p => ({ ...p, team: shares.filter(s => s.project_id === p.id && names.includes(s.username)).map(s => ({ username: s.username, role: s.role })) })).filter(p => p.team.length);
      let datasets = []; try { datasets = arr(await sbFetch("GET", "ecoscope_library", null, "?select=id,title,published,n_rows,updated_at,iesgi&limit=500")).filter(d => d.iesgi && Array.isArray(d.iesgi.org_ids) && d.iesgi.org_ids.includes(m.org.id)).map(({ iesgi, ...d }) => d); } catch (e) { /* vault not set up */ }
      const byDay = {}, byUser = {}, byAction = {}; acts.forEach(a => { const d = String(a.ts).slice(0, 10); byDay[d] = (byDay[d] || 0) + 1; byUser[a.username] = (byUser[a.username] || 0) + 1; const k = String(a.action || "other").slice(0, 40); byAction[k] = (byAction[k] || 0) + 1; });
      const series = []; for (let i = days - 1; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10); series.push({ day: d, actions: byDay[d] || 0 }); }
      const wk = new Date(Date.now() - 7 * 864e5).toISOString(); const active7 = new Set(acts.filter(a => a.ts >= wk).map(a => a.username)).size;
      res.json({ org: m.org, role: m.role, seats: m.org.seats || 10, kpis: { members: mem.length, seatsLeft: Math.max(0, (m.org.seats || 10) - mem.length), active7, actions: acts.length, teamProjects: team.length, datasets: datasets.length },
        series, topActions: Object.entries(byAction).map(([action, n]) => ({ action, n })).sort((a, b) => b.n - a.n).slice(0, 10), perMember: mem.map(x => ({ username: x.username, actions: byUser[x.username] || 0 })),
        recent: acts.slice(0, 40), teamProjects: team, myProjects: projects.filter(p => p.owner === req.auth.username).map(p => ({ id: p.id, name: p.name })), datasets, days }); }
    catch (e) { fail(res, e, "load the organisation"); } });
  app.get("/api/org/activity", async (req, res) => { const m = await mine(req, res); if (!m) return;
    try { const names = (await members(m.org.id)).map(x => x.username); const who = req.query.user && names.includes(req.query.user) ? [req.query.user] : names;
      const r = who.length ? arr(await sbFetch("GET", "ecoscope_activity", null, `?username=in.${inList(who)}&select=username,action,detail,ts&order=ts.desc&limit=${Math.min(parseInt(req.query.limit) || 300, 1000)}`)) : [];
      res.json({ items: r.map(a => ({ ...a, detail: m.role === "admin" ? a.detail : null })) }); } catch (e) { fail(res, e, "load the activity"); } });
  app.post("/api/org/share-project", async (req, res) => { const m = await mine(req, res); if (!m) return;
    if (m.role === "viewer") return deny(res, 403, "Viewers cannot share projects.");
    try { const pid = clean(req.body && req.body.project_id, 80); const p = arr(await sbFetch("GET", "ecoscope_projects", null, `?id=eq.${enc(pid)}&select=id,owner,name`))[0];
      if (!p || p.owner !== req.auth.username) return deny(res, 403, "You can share only your own projects.");
      const mem = (await members(m.org.id)).filter(x => x.username !== p.owner); const ex = arr(await sbFetch("GET", "ecoscope_project_members", null, `?project_id=eq.${enc(p.id)}&select=username`)).map(x => x.username);
      const now = new Date().toISOString(); let added = 0;
      for (const x of mem) { if (ex.includes(x.username)) continue; const r = await sbFetch("POST", "ecoscope_project_members", { project_id: p.id, username: x.username, role: x.role === "viewer" ? "viewer" : "editor", invited_by: req.auth.username, created_at: now }); if (Array.isArray(r)) added++; }
      log(req.auth.username, "Project shared with organisation", `${p.name} → ${m.org.name} (${added} added)`); res.json({ ok: true, added }); } catch (e) { fail(res, e, "share the project"); } });

  // ── banner photo for the organisation workspace (admins upload; members read). Bytes in Supabase Storage. ──
  const BLOB = (() => { try { return require("./blob_store")(); } catch (e) { return null; } })();
  const sniff = (b) => (b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? "image/png" : b.slice(0, 4).toString() === "RIFF" && b.slice(8, 12).toString() === "WEBP" ? "image/webp" : null);
  app.post("/api/org/banner", express.raw({ type: () => true, limit: 3 * 1024 * 1024 + 1024 }), async (req, res) => { const m = await mine(req, res, true, false); if (!m) return;
    try { if (!BLOB || !BLOB.enabled) return deny(res, 503, "File storage is not set up on this server.");
      const buf = req.body; if (!Buffer.isBuffer(buf) || buf.length < 100) return deny(res, 400, "Choose a picture file."); if (buf.length > 3 * 1024 * 1024) return deny(res, 413, "The picture is larger than 3 MB.");
      const mime = sniff(buf); if (!mime) return deny(res, 415, "Use a JPEG, PNG or WebP picture.");
      const path = `org-banners/${m.org.id}`; await BLOB.put(path, buf, mime); const banner = `${path}|${mime}|${Date.now()}`;
      const r = await sbFetch("PATCH", "ecoscope_orgs", { banner }, `?id=eq.${enc(m.org.id)}`); if (!Array.isArray(r)) return fail(res, r, "save the banner");
      log(req.auth.username, "Organisation banner changed", m.org.name); res.json({ ok: true, version: banner.split("|")[2] }); }
    catch (e) { fail(res, e, "upload the banner"); } });
  app.get("/api/org/banner", async (req, res) => { const m = await mine(req, res, false, false); if (!m) return;
    try { if (!m.org.banner || !BLOB) return res.status(204).end(); const [path, mime] = m.org.banner.split("|"); const buf = await BLOB.get(path);
      res.set({ "Content-Type": mime || "image/jpeg", "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" }); res.send(buf); }
    catch (e) { res.status(204).end(); } });
  app.delete("/api/org/banner", async (req, res) => { const m = await mine(req, res, true, false); if (!m) return;
    try { if (m.org.banner && BLOB) await BLOB.del(m.org.banner.split("|")[0]); await sbFetch("PATCH", "ecoscope_orgs", { banner: null }, `?id=eq.${enc(m.org.id)}`); log(req.auth.username, "Organisation banner removed", m.org.name); res.json({ ok: true }); }
    catch (e) { fail(res, e, "remove the banner"); } });

  // ── EcoScope staff: review sign-ups, approve with seats, suspend, reactivate ──
  const staff = (req, res) => { if (!req.auth || !req.auth.admin) { deny(res, 403, "Administrator access only."); return false; } return true; };
  const setOrgUsers = (id, status, from) => sbFetch("PATCH", "ecoscope_users", { plan_status: status }, `?org_id=eq.${enc(id)}&account_type=in.(org_owner,org_member)&plan_status=eq.${from}`);
  app.get("/api/admin/orgs", async (req, res) => { if (!staff(req, res)) return;
    try { const orgs = arr(await sbFetch("GET", "ecoscope_orgs", null, "?select=*&order=created_at.desc")); const mem = arr(await sbFetch("GET", "ecoscope_org_members", null, "?select=org_id,username,role"));
      res.json({ orgs: orgs.map(o => ({ ...o, status: o.status || "active", members: mem.filter(x => x.org_id === o.id).length, admins: mem.filter(x => x.org_id === o.id && x.role === "admin").map(x => x.username) })) }); } catch (e) { fail(res, e, "load organisations"); } });
  app.post("/api/admin/orgs/:id/approve", async (req, res) => { if (!staff(req, res)) return;
    try { const o = await orgOf(req.params.id); if (!o) return deny(res, 404, "Organisation not found."); if (o.status === "active") return deny(res, 409, "Already active.");
      const seats = Math.min(Math.max(parseInt(req.body && req.body.seats) || o.seats || 10, 1), 5000); const at = new Date().toISOString();
      await sbFetch("PATCH", "ecoscope_orgs", { status: "active", seats, approved_at: at, approved_by: req.auth.username }, `?id=eq.${enc(o.id)}`);
      // billing: a new organisation starts a free trial (or "manual" when EcoScope bills it by invoice)
      if (o.status === "pending" && billing && billing.orgApproved) { try { await billing.orgApproved(o.id, req.body && req.body.billing === "manual" ? "manual" : "trial"); } catch (e) { /* optional */ } }
      await sbFetch("PATCH", "ecoscope_users", { plan: "premium" }, `?org_id=eq.${enc(o.id)}&account_type=eq.org_owner`);
      if (o.status === "suspended") await setOrgUsers(o.id, "active", "suspended");
      const owner = await userBy(`?org_id=eq.${enc(o.id)}&account_type=eq.org_owner&select=username,email`); if (owner) auth.forget(owner.username);
      try { if (owner && o.status === "pending" && auth.mail.orgApproved) await auth.mail.orgApproved(owner.email, o.name, seats, auth.mail.link(req, "org=1")); } catch (e) { /* optional */ }
      log(req.auth.username, o.status === "pending" ? "Organisation approved" : "Organisation reactivated", `${o.name} (${seats} seats)`); res.json({ ok: true }); } catch (e) { fail(res, e, "approve the organisation"); } });
  app.post("/api/admin/orgs/:id/suspend", async (req, res) => { if (!staff(req, res)) return;
    try { const o = await orgOf(req.params.id); if (!o) return deny(res, 404, "Organisation not found."); const st = o.status === "pending" ? "rejected" : "suspended";
      await sbFetch("PATCH", "ecoscope_orgs", { status: st }, `?id=eq.${enc(o.id)}`); if (st === "suspended") { const r = await setOrgUsers(o.id, "suspended", "active"); arr(r).forEach(u => auth.forget(u.username)); }
      log(req.auth.username, st === "rejected" ? "Organisation sign-up declined" : "Organisation suspended", o.name); res.json({ ok: true, status: st }); } catch (e) { fail(res, e, "suspend the organisation"); } });
  app.patch("/api/admin/orgs/:id", async (req, res) => { if (!staff(req, res)) return;
    try { const b = req.body || {}; const p = {}; if (b.seats != null) p.seats = Math.min(Math.max(parseInt(b.seats) || 1, 1), 5000); if (b.name) p.name = clean(b.name, 120);
      const r = await sbFetch("PATCH", "ecoscope_orgs", p, `?id=eq.${enc(req.params.id)}`); if (!Array.isArray(r) || !r.length) return deny(res, 404, "Organisation not found.");
      log(req.auth.username, "Organisation updated", `${r[0].name}: ${Object.entries(p).map(([k, v]) => `${k}=${v}`).join(", ")}`); res.json(r[0]); } catch (e) { fail(res, e, "update the organisation"); } });

  return { ensureMembership, FEATURES };
};
