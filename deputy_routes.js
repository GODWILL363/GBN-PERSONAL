// deputy_routes.js  —  deputy administrators, approval queue and audit trail
// The owner (role "admin") can make another account a deputy (role "deputy") and grant it, area by area:
//   view    — read that part of the admin panel
//   edit    — make changes, which are held in the approval queue until the owner approves them
//   publish — make changes that go live at once (still recorded, and undoable where possible)
// Deputies can never delete accounts, change roles, see API keys or system configuration, or manage other deputies.
// Plan changes are always held for approval. Every deputy action is written to the activity log.
// Usage in server.js, after auth_projects:  require("./deputy_routes")(app, { sbFetch, auth: AUTH, logActivity, port: PORT });
// Table and column: supabase_upgrade_5.sql

const crypto = require("crypto");

module.exports = function registerDeputies(app, { sbFetch, auth, logActivity, port }) {
  const T = "ecoscope_admin_approvals"; const enc = encodeURIComponent; const clean = (s, n) => String(s ?? "").trim().slice(0, n);
  const deny = (res, code, msg) => res.status(code).json({ error: msg, code: code === 401 ? "auth_required" : "forbidden" });
  const log = (u, a, d) => { try { logActivity(u, a, String(d).slice(0, 300)); } catch (e) { /* logging never blocks */ } };

  // ── areas a deputy can be given, and the levels each allows ──
  const AREAS = {
    users:    { label: "Users", levels: ["view", "edit", "publish"] },
    invites:  { label: "Invitations", levels: ["edit", "publish"] },
    plans:    { label: "Plans and upgrade requests", levels: ["view", "edit"] }, // never publish: plan changes always need the owner
    news:     { label: "What's new posts", levels: ["edit", "publish"] },
    vault:    { label: "Data Vault", levels: ["view", "edit", "publish"] },
    support:  { label: "Support inbox", levels: ["view", "edit", "publish"] },
    activity: { label: "Activity log", levels: ["view"] },
    orgs:     { label: "Organisations (Premium)", levels: ["view", "edit", "publish"] },
  };
  const RANK = { view: 1, edit: 2, publish: 3 };
  const cleanPerms = (p) => { const out = {}; if (!p || typeof p !== "object") return out; for (const [k, v] of Object.entries(p)) if (AREAS[k] && AREAS[k].levels.includes(v)) out[k] = v; return out; };

  // ── which admin routes belong to which area. read = view is enough; write = edit (queued) or publish (live) ──
  const ROUTES = [
    ["GET", /^\/api\/users$/, "users", "read"],
    ["PATCH", /^\/api\/users\/[^/]+$/, "users", "write"],
    ["POST", /^\/api\/users\/invite$/, "invites", "write"],
    ["POST", /^\/api\/users\/[^/]+\/plan$/, "plans", "write"],
    ["GET", /^\/api\/requests$/, "plans", "read"],
    ["PATCH", /^\/api\/requests\/[^/]+$/, "plans", "write"],
    ["GET", /^\/api\/activity$/, "activity", "read"],
    ["POST", /^\/api\/news$/, "news", "write"], ["PATCH", /^\/api\/news\/[^/]+$/, "news", "write"], ["DELETE", /^\/api\/news\/[^/]+$/, "news", "write"],
    ["GET", /^\/api\/admin\/library/, "vault", "read"], ["POST", /^\/api\/admin\/library/, "vault", "write"], ["PATCH", /^\/api\/admin\/library/, "vault", "write"], ["DELETE", /^\/api\/admin\/library/, "vault", "write"],
    ["GET", /^\/api\/support\/threads$/, "support", "read"], ["POST", /^\/api\/support\/status$/, "support", "write"],
    ["GET", /^\/api\/admin\/orgs/, "orgs", "read"], ["POST", /^\/api\/admin\/orgs/, "orgs", "write"], ["PATCH", /^\/api\/admin\/orgs/, "orgs", "write"], ["DELETE", /^\/api\/admin\/orgs/, "orgs", "write"],
  ];
  // routes that are never open to deputies, whatever they are granted
  const NEVER = [["DELETE", /^\/api\/users\/[^/]+$/], ["*", /^\/api\/admin\/deputies/], ["POST", /^\/api\/admin\/approvals\/[^/]+\/(approve|reject|undo)$/], ["GET", /^\/api\/admin\/approvals$/],
    // Data Vault settings and storage migration stay with the owner
    ["POST", /^\/api\/admin\/library-settings/], ["PATCH", /^\/api\/admin\/library-settings/], ["PUT", /^\/api\/admin\/library-settings/], ["POST", /^\/api\/admin\/library-storage\/migrate-files/]];
  // admin-only areas that a deputy request could reach (anything else is an ordinary user request)
  const adminish = (m, full, req) => {
    if (/^\/api\/admin\//.test(full) && !/^\/api\/admin\/approvals\/mine$/.test(full)) return true;
    if (/^\/api\/(users|activity|requests)(\/|$)/.test(full)) { if (m === "PATCH" && /^\/api\/users\/[^/]+$/.test(full) && decodeURIComponent(full.split("/").pop()) === req.auth.username) return false; if (m === "POST" && /^\/api\/(requests|activity)$/.test(full)) return false; return true; }
    if (/^\/api\/news(\/|$)/.test(full) && m !== "GET") return true;
    if (/^\/api\/support\/(threads|status)$/.test(full)) return true;
    if (/^\/api\/support\/messages$/.test(full)) { if (m === "GET" && req.query.username && req.query.username !== req.auth.username) return true; if (m === "POST" && req.body && req.body.sender === "admin") return true; }
    if (/^\/api\/support\/read$/.test(full) && req.body && req.body.reader === "admin") return true;
    return false; };

  // ── snapshot of what a change replaces, and how to put it back ──
  const one = async (table, q) => { try { const r = await sbFetch("GET", table, null, q); return Array.isArray(r) ? r[0] || null : null; } catch { return null; } };
  const beforeOf = async (m, full, body) => {
    let x;
    if (m === "PATCH" && (x = full.match(/^\/api\/users\/([^/]+)$/))) { const u = await one("ecoscope_users", `?username=eq.${enc(decodeURIComponent(x[1]))}&select=username,plan_status,country,plan,role`); if (!u) return {}; const keys = Object.keys(body || {}); const b = Object.fromEntries(keys.map(k => [k, u[k] ?? null])); return { before: b, revert: { method: "PATCH", path: full, body: b }, label: `user ${u.username}` }; }
    if (m === "POST" && (x = full.match(/^\/api\/users\/([^/]+)\/plan$/))) { const u = await one("ecoscope_users", `?username=eq.${enc(decodeURIComponent(x[1]))}&select=username,plan,plan_status`); if (!u) return {}; const b = { plan: u.plan || "free", plan_status: u.plan_status || "active" }; return { before: b, revert: { method: "POST", path: full, body: b }, label: `user ${u.username}` }; }
    if ((m === "PATCH" || m === "DELETE") && (x = full.match(/^\/api\/news\/([^/]+)$/))) { const n = await one("ecoscope_announcements", `?id=eq.${enc(x[1])}&select=title,body,kind,version`); if (!n) return {}; return { before: n, revert: m === "PATCH" ? { method: "PATCH", path: full, body: n } : { method: "POST", path: "/api/news", body: n } }; }
    return {}; };
  const summaryOf = (m, full, body, query) => { const b = body || {}; let x;
    if (m === "PATCH" && (x = full.match(/^\/api\/users\/([^/]+)$/))) return `Change user ${decodeURIComponent(x[1])}: ${Object.entries(b).map(([k, v]) => `${k} → ${v}`).join(", ")}`;
    if (m === "POST" && /\/api\/users\/invite$/.test(full)) return `Invite ${b.email || "?"} as a user`;
    if (m === "POST" && (x = full.match(/^\/api\/users\/([^/]+)\/plan$/))) return `Move ${decodeURIComponent(x[1])} to the ${b.plan} plan (${b.plan_status || "active"})`;
    if (m === "PATCH" && /^\/api\/requests\//.test(full)) return `Upgrade request ${full.split("/").pop()}: ${b.status || "update"}`;
    if (m === "POST" && full === "/api/news") return `Post to What's new: "${clean(b.title, 80)}"`;
    if (m === "PATCH" && /^\/api\/news\//.test(full)) return `Edit What's new post: "${clean(b.title, 80)}"`;
    if (m === "DELETE" && /^\/api\/news\//.test(full)) return `Delete What's new post ${full.split("/").pop()}`;
    if (/^\/api\/admin\/library/.test(full)) return `Data Vault: ${m === "DELETE" ? "delete" : m === "POST" ? "add" : "change"} ${full.replace("/api/admin/library", "") || "dataset"}${b.title ? ` "${clean(b.title, 60)}"` : ""}${b.published != null ? ` (published: ${b.published})` : ""}`;
    if (/^\/api\/support\/status$/.test(full)) return `Support: mark ${b.username || "conversation"} as ${b.status || "?"}`;
    if (/^\/api\/support\/messages$/.test(full)) return `Support reply to ${b.username}: "${clean(b.body, 80)}"`;
    if (/^\/api\/admin\/orgs/.test(full)) return `Organisations: ${m} ${full.replace("/api/admin/orgs", "") || ""} ${b.name ? `"${clean(b.name, 60)}"` : ""}`.trim();
    return `${m} ${full}${query ? query : ""}`; };

  // ── the gate: called by auth_projects for every request from a deputy ──
  const gate = async (req, res) => {
    const full = "/api" + req.path; const m = req.method; const me = req.auth.username; const perms = req.auth.perms || {};
    if (NEVER.some(([mm, re]) => (mm === "*" || mm === m) && re.test(full))) { deny(res, 403, "Only the owner can do this."); return true; }
    if (!adminish(m, full, req)) return false; // ordinary request: the deputy acts as a normal user
    // support replies and reads are in the support area
    let route = ROUTES.find(([mm, re]) => mm === m && re.test(full)); if (!route && /^\/api\/support\/(messages|read)$/.test(full)) route = [m, null, "support", m === "GET" || /read$/.test(full) ? "read" : "write"];
    if (!route) { deny(res, 403, "Deputies cannot use this part of the admin panel."); return true; }
    const [, , area, kind] = route; const lvl = RANK[perms[area]] || 0;
    if (!lvl) { deny(res, 403, `You have no access to ${AREAS[area].label}. Ask the owner.`); return true; }
    if (kind === "read") { req.auth.admin = true; req.auth.elevated = true; return false; }
    if (lvl < RANK.edit) { deny(res, 403, `You can view ${AREAS[area].label} but not change it.`); return true; }
    // what a deputy may change
    const body = req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body) ? { ...req.body } : null;
    if (m === "PATCH" && /^\/api\/users\/[^/]+$/.test(full) && body) { Object.keys(body).forEach(k => { if (!["plan_status", "country"].includes(k)) delete body[k]; }); if (body.plan_status && !["active", "suspended"].includes(body.plan_status)) delete body.plan_status; if (!Object.keys(body).length) { deny(res, 403, "Deputies can only suspend or reactivate accounts and change their country."); return true; } req.body = body; }
    if (m === "POST" && /^\/api\/users\/invite$/.test(full) && body) { body.role = "user"; req.body = body; }
    if (m === "POST" && /^\/api\/users\/[^/]+\/plan$/.test(full) && body && !["free", "pro", "premium"].includes(body.plan)) { deny(res, 400, "Unknown plan."); return true; }
    const upload = m === "POST" && (/^\/api\/admin\/library\/[^/]+\/files$/.test(full) || /^\/api\/admin\/library-storage\/file$/.test(full));
    if (upload && perms[area] !== "publish") { deny(res, 403, "File uploads need publish rights for this area. Ask the owner, or ask them to upload the file."); return true; }
    const size = body ? Buffer.byteLength(JSON.stringify(body)) : 0;
    if (size > 2e6 && perms[area] !== "publish") { deny(res, 413, "This change is too large for the approval queue (over 2 MB). Ask the owner to make it, or for publish rights."); return true; }
    // deputies act only on ordinary accounts, never on the owner or other deputies
    const tgt = full.match(/^\/api\/users\/([^/]+)(\/plan)?$/);
    if (tgt && tgt[1] !== "invite") { const t = await one("ecoscope_users", `?username=eq.${enc(decodeURIComponent(tgt[1]))}&select=role`); if (!t) { deny(res, 404, "No account with that username."); return true; } if (t.role === "admin" || t.role === "deputy") { deny(res, 403, "Deputies cannot change administrator or deputy accounts."); return true; } }
    const snap = await beforeOf(m, full, body);
    const query = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
    const record = { id: crypto.randomUUID(), deputy: me, area, method: m, path: full, query: query || null, body: upload ? { file: "uploaded file" } : body, summary: clean(summaryOf(m, full, body, query), 300), before: snap.before || null, revert: snap.revert || null, created_at: new Date().toISOString() };
    if (perms[area] === "publish" && area !== "plans") { // goes live now; recorded after it succeeds
      req.auth.admin = true; req.auth.elevated = true; if (body) req.body = body;
      // a new What's new post can be undone by deleting it: catch its id from the response
      if (m === "POST" && full === "/api/news") { const json = res.json.bind(res); res.json = (j) => { if (j && j.id != null) record.revert = { method: "DELETE", path: `/api/news/${j.id}`, body: null }; return json(j); }; }
      res.on("finish", () => { if (res.statusCode < 300) { sbFetch("POST", T, { ...record, body: size > 5e4 ? { omitted: `${Math.round(size / 1024)} KB` } : record.body, status: "published", decided_by: me, decided_at: new Date().toISOString(), result: { status: res.statusCode } }).catch(() => {}); log(me, "Deputy published", record.summary); } });
      return false; }
    try { const r = await sbFetch("POST", T, { ...record, status: "pending" });
      if (!Array.isArray(r)) { console.error("[deputy] queue:", JSON.stringify(r).slice(0, 200)); deny(res, 503, "The approval queue is not set up yet (run supabase_upgrade_5.sql). Nothing was changed."); return true; }
      log(me, "Deputy change sent for approval", record.summary); res.status(202).json({ queued: true, id: record.id, message: "Sent to the owner for approval. It goes live once approved." }); }
    catch (e) { console.error("[deputy] queue:", e.message); deny(res, 503, "Could not save the change for approval. Nothing was changed."); }
    return true; };

  // ── replay an approved change as the owner ──
  const replay = async (spec, owner, tag) => { const token = auth.sign({ u: owner, r: "admin", exp: Date.now() + 120000 });
    const r = await fetch(`http://127.0.0.1:${port}${spec.path}${spec.query || ""}`, { method: spec.method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Eco-Approval": tag },
      body: spec.method === "GET" ? undefined : JSON.stringify(spec.body || {}) });
    let j = null; try { j = await r.json(); } catch { /* no body */ } return { status: r.status, json: j }; };

  // ── owner-only routes ──
  const owner = (req, res) => { if (!req.auth) { deny(res, 401, "Please sign in again."); return null; } if (req.auth.role !== "admin" || req.auth.elevated) { deny(res, 403, "Only the owner can do this."); return null; } return req.auth; };
  app.get("/api/admin/deputies", async (req, res) => { if (!owner(req, res)) return;
    try { let r = await sbFetch("GET", "ecoscope_users", null, "?role=eq.deputy&select=username,email,role,admin_perms,last_login,created_at");
      if (!Array.isArray(r)) return res.json({ deputies: [], areas: AREAS, ready: false }); res.json({ deputies: r.map(u => ({ ...u, admin_perms: cleanPerms(u.admin_perms) })), areas: AREAS, ready: true }); }
    catch (e) { res.status(500).json({ error: "Could not load deputies." }); } });
  app.put("/api/admin/deputies/:username", async (req, res) => { const o = owner(req, res); if (!o) return; const un = clean(req.params.username, 40);
    try { const u = await one("ecoscope_users", `?username=eq.${enc(un)}&select=username,role,plan_status`); if (!u) return res.status(404).json({ error: "No account with that username." });
      if (u.role === "admin") return res.status(400).json({ error: "That account is already a full administrator." }); if (u.plan_status === "suspended") return res.status(400).json({ error: "Reactivate the account first." });
      const perms = cleanPerms(req.body && req.body.perms); const r = await sbFetch("PATCH", "ecoscope_users", { role: "deputy", admin_perms: perms }, `?username=eq.${enc(un)}`);
      if (!Array.isArray(r)) return res.status(503).json({ error: "Run supabase_upgrade_5.sql in Supabase first (it adds the deputy permissions column)." });
      auth.forget && auth.forget(un); log(o.username, u.role === "deputy" ? "Deputy access changed" : "Deputy added", `${un}: ${Object.entries(perms).map(([k, v]) => `${k}=${v}`).join(", ") || "no access"}`); res.json({ ok: true, username: un, admin_perms: perms }); }
    catch (e) { res.status(500).json({ error: "Could not save the deputy." }); } });
  app.delete("/api/admin/deputies/:username", async (req, res) => { const o = owner(req, res); if (!o) return; const un = clean(req.params.username, 40);
    try { const u = await one("ecoscope_users", `?username=eq.${enc(un)}&select=username,role`); if (!u || u.role !== "deputy") return res.status(404).json({ error: "That account is not a deputy." });
      await sbFetch("PATCH", "ecoscope_users", { role: "user", admin_perms: null }, `?username=eq.${enc(un)}`); auth.forget && auth.forget(un); log(o.username, "Deputy removed", un); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: "Could not remove the deputy." }); } });

  app.get("/api/admin/approvals", async (req, res) => { if (!owner(req, res)) return; const st = clean(req.query.status, 20);
    try { const q = st && st !== "all" ? `&status=eq.${enc(st)}` : ""; const r = await sbFetch("GET", T, null, `?select=*${q}&order=created_at.desc&limit=300`); res.json({ items: Array.isArray(r) ? r : [], ready: Array.isArray(r) }); }
    catch (e) { res.status(500).json({ error: "Could not load the approval queue." }); } });
  app.get("/api/admin/approvals/mine", async (req, res) => { if (!req.auth) return deny(res, 401, "Please sign in again.");
    try { const r = await sbFetch("GET", T, null, `?deputy=eq.${enc(req.auth.username)}&select=id,area,summary,status,created_at,decided_at,decided_by,note&order=created_at.desc&limit=100`); res.json({ items: Array.isArray(r) ? r : [] }); }
    catch (e) { res.status(500).json({ error: "Could not load your requests." }); } });
  const getA = async (id) => one(T, `?id=eq.${enc(id)}&select=*`);
  app.post("/api/admin/approvals/:id/approve", async (req, res) => { const o = owner(req, res); if (!o) return;
    try { const a = await getA(req.params.id); if (!a) return res.status(404).json({ error: "Not found." }); if (a.status !== "pending") return res.status(409).json({ error: `Already ${a.status}.` });
      // claim it first so two clicks cannot apply it twice
      const claim = await sbFetch("PATCH", T, { status: "applying", decided_by: o.username, decided_at: new Date().toISOString() }, `?id=eq.${enc(a.id)}&status=eq.pending`); if (!Array.isArray(claim) || !claim.length) return res.status(409).json({ error: "Someone else is deciding this one." });
      let r; try { r = await replay(a, o.username, a.id); } catch (e) { r = { status: 599, json: { error: `Could not reach the server: ${e.message}` } }; } // never leave it stuck in "applying"
      const ok = r.status < 300; let revert = a.revert;
      if (ok && a.method === "POST" && a.path === "/api/news" && r.json && r.json.id) revert = { method: "DELETE", path: `/api/news/${r.json.id}`, body: null };
      await sbFetch("PATCH", T, { status: ok ? "approved" : "failed", result: { status: r.status, error: ok ? null : (r.json && r.json.error) || "failed" }, revert }, `?id=eq.${enc(a.id)}`);
      log(o.username, ok ? "Deputy change approved" : "Deputy change failed", `${a.deputy}: ${a.summary}`); res.status(ok ? 200 : 502).json(ok ? { ok: true } : { error: (r.json && r.json.error) || "The change could not be applied." }); }
    catch (e) { console.error("[approve]", e.message); res.status(500).json({ error: "Could not apply the change." }); } });
  app.post("/api/admin/approvals/:id/reject", async (req, res) => { const o = owner(req, res); if (!o) return;
    try { const r = await sbFetch("PATCH", T, { status: "rejected", decided_by: o.username, decided_at: new Date().toISOString(), note: clean(req.body && req.body.note, 500) || null }, `?id=eq.${enc(req.params.id)}&status=eq.pending`);
      if (!Array.isArray(r) || !r.length) return res.status(409).json({ error: "It is no longer pending." }); log(o.username, "Deputy change rejected", `${r[0].deputy}: ${r[0].summary}`); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: "Could not reject it." }); } });
  app.post("/api/admin/approvals/:id/undo", async (req, res) => { const o = owner(req, res); if (!o) return;
    try { const a = await getA(req.params.id); if (!a) return res.status(404).json({ error: "Not found." }); if (!["approved", "published"].includes(a.status)) return res.status(409).json({ error: "Only applied changes can be undone." }); if (!a.revert) return res.status(400).json({ error: "This kind of change cannot be undone automatically." });
      const r = await replay(a.revert, o.username, `undo:${a.id}`); if (r.status >= 300) return res.status(502).json({ error: (r.json && r.json.error) || "Undo failed." });
      await sbFetch("PATCH", T, { status: "reverted", note: `Undone by ${o.username} on ${new Date().toISOString().slice(0, 16).replace("T", " ")}` }, `?id=eq.${enc(a.id)}`); log(o.username, "Deputy change undone", `${a.deputy}: ${a.summary}`); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: "Could not undo it." }); } });

  return { gate, AREAS, cleanPerms };
};
