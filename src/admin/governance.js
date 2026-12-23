// admin/governance.js — deputy administrators, the approval queue, a deputy's own requests, and Premium organisations (staff view)
import { useCallback, useEffect, useMemo, useState } from "react";
import { US } from "../core/store";
import { C, Ico } from "../core/theme";
import { btn, inp, pill, sel } from "../ui/login";

const LEVEL_COL = { view: () => C.blue, edit: () => C.gold, publish: () => C.teal };
const STATUS_COL = { pending: () => C.gold, applying: () => C.gold, approved: () => C.teal, published: () => C.teal, rejected: () => C.red, failed: () => C.red, reverted: () => C.mid };
const ago = (t) => { if (!t) return "—"; const s = (Date.now() - new Date(t).getTime()) / 1000; if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`; return new Date(t).toLocaleDateString(); };
const H = ({ icon, title, sub, right }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
    <div><h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: C.text }}>{icon} {title}</h2>{sub && <p style={{ margin: "4px 0 0", color: C.mid, fontSize: 12, maxWidth: 760, lineHeight: 1.5 }}>{sub}</p>}</div>{right}
  </div>);
const Card = ({ children, style }) => <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "14px 16px", ...style }}>{children}</div>;
const Tag = ({ col, children }) => <span style={{ background: `${col}1c`, color: col, border: `1px solid ${col}44`, borderRadius: 4, padding: "2px 7px", fontSize: 10, fontFamily: C.mono, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".06em", whiteSpace: "nowrap" }}>{children}</span>;
const Empty = ({ children }) => <div style={{ padding: "28px 16px", textAlign: "center", color: C.dim, fontSize: 12, fontFamily: C.mono }}>{children}</div>;
const show = (v) => v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);

// ── what changes: before → after, key by key ──
export function Diff({ before, after }) {
  const a = after && typeof after === "object" ? after : {}; const b = before && typeof before === "object" ? before : {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(k => !["file"].includes(k) || a[k]);
  if (!keys.length) return <div style={{ color: C.dim, fontSize: 11, fontFamily: C.mono }}>No details recorded.</div>;
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: C.mono, fontSize: 11 }}>
      <thead><tr>{["Field", "Now", "After approval"].map(h => <th key={h} style={{ textAlign: "left", color: C.dim, fontWeight: 500, fontSize: 10, textTransform: "uppercase", letterSpacing: ".08em", padding: "4px 8px", borderBottom: `1px solid ${C.border}` }}>{h}</th>)}</tr></thead>
      <tbody>{keys.map(k => { const ch = k in a && JSON.stringify(a[k]) !== JSON.stringify(b[k]); const long = (v) => show(v).length > 220 ? show(v).slice(0, 220) + "…" : show(v);
        return (<tr key={k}><td style={{ padding: "5px 8px", color: C.mid, verticalAlign: "top" }}>{k}</td>
          <td style={{ padding: "5px 8px", color: ch ? C.red : C.mid, textDecoration: ch && k in b ? "line-through" : "none", verticalAlign: "top", wordBreak: "break-word" }}>{k in b ? long(b[k]) : "—"}</td>
          <td style={{ padding: "5px 8px", color: ch ? C.teal : C.mid, fontWeight: ch ? 700 : 400, verticalAlign: "top", wordBreak: "break-word" }}>{k in a ? long(a[k]) : "(unchanged)"}</td></tr>); })}</tbody>
    </table>);
}

// ══════════════════════════════════════════════
// DEPUTIES (owner only)
// ══════════════════════════════════════════════
export function DeputiesTab({ users, notify }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(""); const [draft, setDraft] = useState({}); const [add, setAdd] = useState(""); const [busy, setBusy] = useState("");
  const load = useCallback(async () => { try { const r = await US.deputies(); setData(r); setDraft(Object.fromEntries((r.deputies || []).map(d => [d.username, { ...(d.admin_perms || {}) }]))); setErr(""); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);
  const areas = data ? Object.entries(data.areas || {}) : [];
  const candidates = useMemo(() => (users || []).filter(u => u.role !== "admin" && u.role !== "deputy" && u.username !== "admin" && u.planStatus !== "suspended").sort((a, b) => a.username.localeCompare(b.username)), [users]);
  const save = async (un, perms) => { setBusy(un); try { await US.setDeputy(un, perms); notify(`${un}: deputy access saved`); await load(); } catch (e) { notify(e.message, "error"); } setBusy(""); };
  const remove = async (un) => { if (!window.confirm(`Remove ${un} as a deputy? They go back to an ordinary account and lose all admin access at once.`)) return; setBusy(un); try { await US.removeDeputy(un); notify(`${un} is no longer a deputy`); await load(); } catch (e) { notify(e.message, "error"); } setBusy(""); };
  const set = (un, area, lvl) => setDraft(d => { const p = { ...(d[un] || {}) }; if (!lvl) delete p[area]; else p[area] = lvl; return { ...d, [un]: p }; });
  const dirty = (d) => JSON.stringify(draft[d.username] || {}) !== JSON.stringify(d.admin_perms || {});
  return (<>
    <H icon={<Ico n="users" />} title="Deputy administrators" sub="Deputies help with admin work in the areas you choose. View lets them read; Edit lets them prepare changes that wait in Approvals until you approve them; Publish lets their changes go live at once (still logged, and you can undo them). They can never delete accounts, change roles, emails or plans directly, see API keys or system settings, or manage other deputies." />
    {err && <Card style={{ borderColor: `${C.red}55`, color: C.red, fontSize: 12 }}>{err}</Card>}
    {data && !data.ready && <Card style={{ borderColor: `${C.gold}55`, color: C.gold, fontSize: 12 }}>Run <b>supabase_upgrade_5.sql</b> in Supabase → SQL Editor to switch on deputies and approvals.</Card>}
    <Card>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ color: C.mid, fontSize: 12 }}>Make a deputy:</span>
        <select value={add} onChange={e => setAdd(e.target.value)} style={{ ...sel, width: 260, marginBottom: 0, fontSize: 12 }} aria-label="Account to make a deputy">
          <option value="">Choose an account…</option>{candidates.map(u => <option key={u.username} value={u.username}>{u.username} · {u.email}</option>)}</select>
        <button disabled={!add || busy} onClick={async () => { await save(add, {}); setAdd(""); }} style={{ ...btn(), padding: "8px 16px", fontSize: 12, opacity: !add ? .5 : 1 }}>Add with no access</button>
        <span style={{ color: C.dim, fontSize: 11 }}>Then tick the areas they may use below.</span>
      </div>
    </Card>
    {data && !(data.deputies || []).length && <Card><Empty>No deputies yet.</Empty></Card>}
    {data && (data.deputies || []).map(d => (
      <Card key={d.username}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10, flexWrap: "wrap" }}>
          <div><div style={{ color: C.text, fontWeight: 700, fontSize: 14 }}>{d.username} <Tag col={C.purple}>Deputy</Tag></div><div style={{ color: C.mid, fontSize: 11, fontFamily: C.mono, marginTop: 3 }}>{d.email} · last sign-in {ago(d.last_login)}</div></div>
          <div style={{ display: "flex", gap: 8 }}>
            {dirty(d) && <button onClick={() => setDraft(x => ({ ...x, [d.username]: { ...(d.admin_perms || {}) } }))} style={{ ...pill(false), padding: "7px 12px" }}>Discard</button>}
            <button disabled={!dirty(d) || busy === d.username} onClick={() => save(d.username, draft[d.username] || {})} style={{ ...btn(), padding: "7px 16px", fontSize: 12, opacity: dirty(d) ? 1 : .45 }}>{busy === d.username ? "Saving…" : "Save access"}</button>
            <button onClick={() => remove(d.username)} style={{ ...btn(C.red), padding: "7px 14px", fontSize: 12 }}>Remove</button>
          </div>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(180px,1.2fr) repeat(4, minmax(78px,.5fr))", border: `1px solid ${C.border}`, borderRadius: 6, overflow: "hidden" }} role="table" aria-label={`Access for ${d.username}`}>
          {["Area", "None", "View", "Edit", "Publish"].map(h => <div key={h} role="columnheader" style={{ padding: "7px 10px", background: C.surface, color: C.dim, fontSize: 10, fontFamily: C.mono, textTransform: "uppercase", letterSpacing: ".08em", textAlign: h === "Area" ? "left" : "center" }}>{h}</div>)}
          {areas.map(([k, a]) => { const cur = (draft[d.username] || {})[k] || ""; return [
            <div key={k} role="cell" style={{ padding: "8px 10px", borderTop: `1px solid ${C.border}`, color: C.text, fontSize: 12 }}>{a.label}{k === "plans" && <div style={{ color: C.dim, fontSize: 10 }}>Always needs your approval</div>}</div>,
            ...["", "view", "edit", "publish"].map(l => { const ok = !l || a.levels.includes(l); const on = cur === l; const col = l ? LEVEL_COL[l]() : C.mid;
              return <div key={k + l} role="cell" style={{ borderTop: `1px solid ${C.border}`, display: "flex", alignItems: "center", justifyContent: "center", padding: 4 }}>
                {ok ? <button aria-pressed={on} aria-label={`${a.label}: ${l || "none"}`} onClick={() => set(d.username, k, l)} style={{ width: 22, height: 22, borderRadius: "50%", cursor: "pointer", border: `2px solid ${on ? col : C.border}`, background: on ? col : "transparent", transition: "all .15s" }} /> : <span style={{ color: C.dim, fontSize: 10 }}>—</span>}</div>; })]; })}
        </div>
      </Card>))}
  </>);
}

// ══════════════════════════════════════════════
// APPROVALS (owner) — queue and history
// ══════════════════════════════════════════════
export function ApprovalsTab({ notify, onCount }) {
  const [view, setView] = useState("pending"); const [items, setItems] = useState(null); const [ready, setReady] = useState(true); const [busy, setBusy] = useState(""); const [notes, setNotes] = useState({}); const [open, setOpen] = useState({}); const [area, setArea] = useState("all");
  const load = useCallback(async () => { try { const r = await US.approvals(view === "pending" ? "pending" : "all"); setItems(r.items || []); setReady(r.ready !== false); if (view === "pending" && onCount) onCount((r.items || []).length); } catch (e) { setItems([]); notify(e.message, "error"); } }, [view, notify, onCount]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  const act = async (id, fn, msg) => { setBusy(id); try { await fn(); notify(msg); await load(); window.dispatchEvent(new Event("ecoscope-update")); } catch (e) { notify(e.message, "error"); } setBusy(""); };
  const shown = (items || []).filter(a => area === "all" || a.area === area); const areas = [...new Set((items || []).map(a => a.area))];
  return (<>
    <H icon={<Ico n="inbox" />} title="Approvals" sub="Changes your deputies prepared. Nothing here reaches users until you approve it. Approved and published changes can be undone where EcoScope knows how to put things back." right={
      <div style={{ display: "flex", gap: 6 }}>{[["pending", "Waiting"], ["all", "History"]].map(([k, l]) => <button key={k} onClick={() => setView(k)} style={{ ...pill(view === k), padding: "6px 14px" }}>{l}</button>)}
        {areas.length > 1 && <select value={area} onChange={e => setArea(e.target.value)} style={{ ...sel, width: 150, marginBottom: 0, fontSize: 11 }} aria-label="Filter by area"><option value="all">All areas</option>{areas.map(a => <option key={a} value={a}>{a}</option>)}</select>}</div>} />
    {!ready && <Card style={{ borderColor: `${C.gold}55`, color: C.gold, fontSize: 12 }}>Run <b>supabase_upgrade_5.sql</b> in Supabase to switch on the approval queue.</Card>}
    {items === null ? <Card><Empty>Loading…</Empty></Card> : !shown.length ? <Card><Empty>{view === "pending" ? "Nothing waiting for you." : "No deputy changes yet."}</Empty></Card> :
      shown.map(a => { const col = (STATUS_COL[a.status] || (() => C.mid))(); const isOpen = open[a.id] ?? view === "pending";
        return (<Card key={a.id} style={{ borderLeft: `3px solid ${col}` }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 260 }}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}><Tag col={col}>{a.status}</Tag><Tag col={C.blue}>{a.area}</Tag><span style={{ color: C.dim, fontSize: 11, fontFamily: C.mono }}>{a.deputy} · {ago(a.created_at)}</span></div>
              <div style={{ color: C.text, fontSize: 13, fontWeight: 600, lineHeight: 1.45 }}>{a.summary}</div>
              {a.note && <div style={{ color: C.mid, fontSize: 11, marginTop: 4 }}>Note: {a.note}</div>}
              {a.decided_by && a.status !== "pending" && <div style={{ color: C.dim, fontSize: 10, fontFamily: C.mono, marginTop: 4 }}>{a.status === "published" ? "Published by the deputy" : `Decided by ${a.decided_by}`} · {ago(a.decided_at)}{a.result && a.result.error ? ` · ${a.result.error}` : ""}</div>}
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={() => setOpen(o => ({ ...o, [a.id]: !isOpen }))} style={{ ...pill(isOpen), padding: "6px 12px" }}>{isOpen ? "Hide details" : "Details"}</button>
              {a.status === "pending" && <>
                <button disabled={busy === a.id} onClick={() => act(a.id, () => US.approve(a.id), "Approved and live")} style={{ ...btn(C.teal), padding: "7px 14px", fontSize: 12 }}>{busy === a.id ? "Applying…" : "Approve & publish"}</button>
                <button disabled={busy === a.id} onClick={() => act(a.id, () => US.reject(a.id, notes[a.id] || ""), "Rejected")} style={{ ...btn(C.red), padding: "7px 14px", fontSize: 12 }}>Reject</button></>}
              {["approved", "published"].includes(a.status) && a.revert && <button disabled={busy === a.id} onClick={() => { if (window.confirm("Undo this change? EcoScope puts back what was there before.")) act(a.id, () => US.undoApproval(a.id), "Change undone"); }} style={{ ...pill(false, C.gold), padding: "6px 12px" }}>Undo</button>}
            </div>
          </div>
          {isOpen && <div style={{ marginTop: 12, borderTop: `1px solid ${C.border}`, paddingTop: 10 }}>
            <Diff before={a.before} after={a.body} />
            <div style={{ color: C.dim, fontSize: 10, fontFamily: C.mono, marginTop: 8 }}>{a.method} {a.path}{a.query || ""}</div>
            {a.status === "pending" && <input value={notes[a.id] || ""} onChange={e => setNotes(n => ({ ...n, [a.id]: e.target.value }))} placeholder="Optional note to the deputy if you reject" style={{ ...inp, marginTop: 10, marginBottom: 0, fontSize: 12 }} aria-label="Rejection note" />}
          </div>}
        </Card>); })}
  </>);
}

// ══════════════════════════════════════════════
// MY REQUESTS (deputy)
// ══════════════════════════════════════════════
export function MyRequestsTab({ perms, areas }) {
  const [items, setItems] = useState(null);
  useEffect(() => { let alive = true; const load = async () => { try { const r = await US.approvalsMine(); if (alive) setItems(r.items || []); } catch (e) { if (alive) setItems([]); } }; load(); const t = setInterval(load, 15000); const on = () => load(); window.addEventListener("ecoscope-queued", on); return () => { alive = false; clearInterval(t); window.removeEventListener("ecoscope-queued", on); }; }, []);
  return (<>
    <H icon={<Ico n="clipboard" />} title="My requests" sub="Changes you made. Edit-level changes wait for the owner's approval before users see them; publish-level changes went live at once and are logged." />
    <Card><div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{Object.entries(perms || {}).length ? Object.entries(perms).map(([k, l]) => <span key={k} style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12, color: C.text }}>{(areas[k] || {}).label || k} <Tag col={(LEVEL_COL[l] || (() => C.mid))()}>{l}</Tag></span>) : <span style={{ color: C.mid, fontSize: 12 }}>The owner has not given you access to any area yet.</span>}</div></Card>
    {items === null ? <Card><Empty>Loading…</Empty></Card> : !items.length ? <Card><Empty>No requests yet.</Empty></Card> : items.map(a => { const col = (STATUS_COL[a.status] || (() => C.mid))();
      return (<Card key={a.id} style={{ borderLeft: `3px solid ${col}`, display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <div><div style={{ color: C.text, fontSize: 13, fontWeight: 600 }}>{a.summary}</div><div style={{ color: C.dim, fontSize: 11, fontFamily: C.mono, marginTop: 3 }}>{a.area} · {ago(a.created_at)}{a.note ? ` · owner's note: ${a.note}` : ""}</div></div>
        <Tag col={col}>{a.status === "pending" ? "waiting for approval" : a.status}</Tag></Card>); })}
  </>);
}

// ══════════════════════════════════════════════
// ORGANISATIONS (staff) — review sign-ups, approve with seats, suspend, reactivate
// ══════════════════════════════════════════════
const ORG_ST = { pending: () => C.gold, active: () => C.teal, suspended: () => C.red, rejected: () => C.mid };
export function AdminOrgsTab({ notify, canEdit }) {
  const [orgs, setOrgs] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(""); const [seats, setSeats] = useState({}); const [bill, setBill] = useState({}); const [view, setView] = useState("all");
  const load = useCallback(async () => { try { const r = await US.adminOrgs(); setOrgs(r.orgs || []); setErr(""); } catch (e) { setOrgs([]); setErr(e.message); } }, []);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  const run = async (id, fn, msg) => { setBusy(id); try { const r = await fn(); if (!(r && r.queued)) notify(msg); await load(); } catch (e) { notify(e.message, "error"); } setBusy(""); };
  const list = (orgs || []).filter(o => view === "all" || o.status === view).sort((a, b) => (a.status === "pending" ? -1 : 0) - (b.status === "pending" ? -1 : 0));
  const count = (st) => (orgs || []).filter(o => o.status === st).length;
  return (<>
    <H icon={<Ico n="building" />} title="Organisations" sub="Organisations sign up on the sign-in screen (Organisation tab) with their name, email and password. They stay pending until you approve them here and set their seats. Approved organisations get their own workspace where their admins invite members with separate logins." right={
      <div style={{ display: "flex", gap: 6 }}>{[["all", "All"], ["pending", `Pending (${count("pending")})`], ["active", "Active"], ["suspended", "Suspended"]].map(([k, l]) => <button key={k} onClick={() => setView(k)} style={{ ...pill(view === k), padding: "6px 12px" }}>{l}</button>)}</div>} />
    {err && <Card style={{ borderColor: `${C.red}55`, color: C.red, fontSize: 12 }}>{err}</Card>}
    {orgs === null ? <Card><Empty>Loading…</Empty></Card> : !list.length ? <Card><Empty>{view === "pending" ? "No sign-ups waiting." : "No organisations yet."}</Empty></Card> :
      list.map(o => { const col = (ORG_ST[o.status] || (() => C.mid))(); const s0 = seats[o.id] ?? o.seats ?? 10;
        return (<Card key={o.id} style={{ borderLeft: `3px solid ${col}`, display: "grid", gridTemplateColumns: "1fr auto", gap: 14, alignItems: "center" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><span style={{ color: C.text, fontWeight: 700, fontSize: 14 }}>{o.name}</span><Tag col={col}>{o.status}</Tag>{o.kind && <Tag col={C.blue}>{o.kind}</Tag>}</div>
            <div style={{ color: C.mid, fontSize: 11, fontFamily: C.mono, marginTop: 4 }}>{[o.email, o.country, o.team_size && `team ${o.team_size}`, o.website].filter(Boolean).join(" · ") || "Profile not completed yet"}</div>
            <div style={{ color: C.dim, fontSize: 11, marginTop: 3 }}>Signed up {ago(o.created_at)} · owner login {o.owner || "—"} · {o.members} member{o.members === 1 ? "" : "s"} of {o.seats || 10} seats{o.approved_by ? ` · approved by ${o.approved_by}` : ""}</div>
            {o.about && <div style={{ color: C.mid, fontSize: 12, marginTop: 5 }}>{o.about}</div>}
          </div>
          {canEdit && <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, color: C.mid, fontSize: 11 }}>Seats<input type="number" min={1} max={5000} value={s0} onChange={e => setSeats({ ...seats, [o.id]: e.target.value })} style={{ ...inp, width: 72, marginBottom: 0, padding: "5px 7px", fontSize: 12 }} aria-label={`Seats for ${o.name}`} /></label>
            {o.status === "pending" && <select value={bill[o.id] || "trial"} onChange={e => setBill({ ...bill, [o.id]: e.target.value })} aria-label="Billing" title="How this organisation pays" style={{ ...sel, width: 210, marginBottom: 0, padding: "5px 8px", fontSize: 11 }}><option value="trial">Free trial, then pays online</option><option value="manual">Invoice (no online payment)</option></select>}
            {o.status !== "active" && <button disabled={busy === o.id} onClick={() => run(o.id, () => US.adminOrgApprove(o.id, Number(s0), bill[o.id] || "trial"), o.status === "pending" ? `${o.name} approved` : `${o.name} reactivated`)} style={{ ...btn(C.teal), padding: "7px 14px", fontSize: 12 }}>{o.status === "pending" ? "Approve" : "Reactivate"}</button>}
            {o.status === "active" && Number(s0) !== Number(o.seats || 10) && <button disabled={busy === o.id} onClick={() => run(o.id, () => US.adminOrgUpdate(o.id, { seats: Number(s0) }), "Seats updated")} style={{ ...pill(false, C.gold), padding: "6px 12px" }}>Save seats</button>}
            {(o.status === "pending" || o.status === "active") && <button disabled={busy === o.id} onClick={() => { if (window.confirm(o.status === "pending" ? `Decline ${o.name}'s sign-up?` : `Suspend ${o.name}? Every login of the organisation stops working until you reactivate it.`)) run(o.id, () => US.adminOrgSuspend(o.id), o.status === "pending" ? "Sign-up declined" : "Organisation suspended"); }} style={{ ...pill(false, C.red), color: C.red, padding: "6px 12px" }}>{o.status === "pending" ? "Decline" : "Suspend"}</button>}
          </div>}
        </Card>); })}
  </>);
}
