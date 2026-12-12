// org/OrgApp.js — the organisation workspace. Organisation accounts (the owner who signed the organisation up, and the
// members it invited) land here instead of the individual app. It has its own header and sections:
// Home (overview and usage), Workspace (all EcoScope analysis tools, inside the organisation), Team (members, invitations,
// roles, titles, feature access, seats), Projects, Activity, Data & rules, and Profile. Computers only (1024 px and wider).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { US } from "../core/store";
import { C, COUNTRIES, Ico, applyTheme, globalCSS } from "../core/theme";
import { btn, inp, pill, sel } from "../ui/login";
import { Dashboard } from "../dashboard/Dashboard";
import { Insights } from "./Insights";

const MIN_W = 1024;
const KINDS = ["University", "Research institute", "Think tank", "Government ministry or agency", "Central bank", "Statistics office", "International organisation", "NGO or foundation", "Bank or financial firm", "Company", "Consultancy", "Other"];
const SIZES = ["1-5", "6-20", "21-50", "51-200", "201-1000", "1000+"];
const ROLE_INFO = {
  admin: "Manages the team: invites and removes members, sets roles and feature access, edits the organisation profile. Sees emails and full activity.",
  researcher: "Uses the analysis tools the organisation allows, edits shared team projects and can share their own projects with the team.",
  viewer: "Opens shared team projects read-only and uses the tools the organisation allows. Cannot share projects.",
};
const ROLE_COL = { owner: () => C.purple, admin: () => C.gold, researcher: () => C.teal, viewer: () => C.blue };
const FEATURE_ICON = { finance: "chart", impact: "compare", ecoscript: "sheet", ai: "sparkle", share: "users" };
const DEFAULT_ACCESS = (role) => ({ finance: true, impact: true, ecoscript: true, ai: true, share: role !== "viewer" });
const NAV = [["home", "Home", "dash"], ["insights", "Insights", "globe"], ["workspace", "My tools", "chart"], ["team", "Team", "users"], ["projects", "Projects", "briefcase"], ["activity", "Activity", "clipboard"], ["data", "Resources", "book"], ["support", "Support", "message"], ["profile", "Profile", "settings"]];
// banner text per section (the artwork or the organisation's own photo sits behind it)
const HERO = {
  home: { art: "city", title: (o) => o.name, lines: (o) => [[o.kind, o.country].filter(Boolean).join(" · ") || "Organisation workspace", "Your team's home on EcoScope: activity, projects and shared data in one place."] },
  insights: { art: "dusk", title: () => "Insights", lines: () => ["Your organisation's composite indices, computed for every country.", "Build one in My tools (Composite → Send to Insights) or here with your own data, weights and countries.", "Compare countries and regions with maps, rankings, trends and scorecards."] },
  team: { art: "grid", title: () => "Team", lines: () => ["Invite colleagues by email. Each gets their own login.", "Choose each person's role and the tools they can use."] },
  projects: { art: "city", title: () => "Team projects", lines: () => ["Share your projects with the whole organisation.", "Admins and researchers edit; viewers read."] },
  activity: { art: "grid", title: () => "Activity", lines: () => ["Everything your team did, by day and by member."] },
  data: { art: "dusk", title: () => "Resources", lines: () => ["Organisation datasets, roles and the rules for who can change what."] },
  support: { art: "city", title: () => "Support", lines: () => ["We are here to help your team get the most from EcoScope."] },
  profile: { art: "dusk", title: () => "Profile", lines: () => ["Your organisation's details, banner and your own job title."] },
};

const ago = (t) => { if (!t) return "never"; const s = (Date.now() - new Date(t).getTime()) / 1000; if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`; if (s < 30 * 86400) return `${Math.floor(s / 86400)} d ago`; return new Date(t).toLocaleDateString(); };
const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";
const hue = (n) => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.charCodeAt(0)) % 360; return `hsl(${h} 55% 60%)`; };
const greet = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };
const useWide = () => { const [w, setW] = useState(typeof window === "undefined" ? 1440 : window.innerWidth); useEffect(() => { const on = () => setW(window.innerWidth); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []); return w >= MIN_W; };

const Avatar = ({ name, size = 28 }) => <div aria-hidden="true" style={{ width: size, height: size, borderRadius: "50%", background: hue(name), color: "#0b0e14", display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * .38, fontWeight: 800, flexShrink: 0 }}>{String(name || "?").slice(0, 2).toUpperCase()}</div>;
const RoleTag = ({ role }) => { const col = (ROLE_COL[role] || (() => C.mid))(); return <span style={{ background: `${col}1c`, color: col, border: `1px solid ${col}44`, borderRadius: 4, padding: "2px 7px", fontSize: 10, fontFamily: C.mono, fontWeight: 700, textTransform: "uppercase", whiteSpace: "nowrap" }}>{role}</span>; };
const Panel = ({ title, right, children, style }) => (
  <section style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12, minWidth: 0, ...style }}>
    {(title || right) && <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}><h3 style={{ margin: 0, fontSize: 11, color: C.mid, fontFamily: C.mono, textTransform: "uppercase", letterSpacing: ".1em", fontWeight: 600 }}>{title}</h3>{right}</div>}
    {children}
  </section>);
const Kpi = ({ label, val, sub, col, icon }) => (
  <div className="eco-org-lift" style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 10, padding: "14px 16px", position: "relative", overflow: "hidden" }}>
    <div style={{ position: "absolute", inset: "0 auto 0 0", width: 3, background: col }} />
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", color: C.dim, fontSize: 10, fontFamily: C.mono, textTransform: "uppercase", letterSpacing: ".1em" }}>{label}<span style={{ color: col }}>{icon}</span></div>
    <div style={{ fontSize: 26, fontWeight: 700, color: C.text, margin: "6px 0 2px", fontVariantNumeric: "tabular-nums" }}>{val}</div>
    <div style={{ color: C.mid, fontSize: 11 }}>{sub}</div>
  </div>);
const Field = ({ label, children, hint }) => (
  <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
    <span style={{ fontSize: 10, color: C.dim, fontFamily: C.mono, textTransform: "uppercase", letterSpacing: ".08em" }}>{label}</span>{children}
    {hint && <span style={{ color: C.dim, fontSize: 11 }}>{hint}</span>}
  </label>);
const Switch = ({ on, onChange, label, disabled }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
    style={{ width: 34, height: 19, borderRadius: 10, border: "none", padding: 2, cursor: disabled ? "default" : "pointer", background: on ? C.teal : C.border, opacity: disabled ? .55 : 1, transition: "background .15s", display: "flex", justifyContent: on ? "flex-end" : "flex-start" }}>
    <span style={{ width: 15, height: 15, borderRadius: "50%", background: "#fff", transition: "transform .15s" }} /></button>);
const OrgMark = ({ name, size = 36 }) => <div aria-hidden="true" style={{ width: size, height: size, borderRadius: size * .24, background: `linear-gradient(135deg, ${C.purple}, ${C.gold})`, color: "#0b0e14", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: size * .36, letterSpacing: "-.02em", flexShrink: 0 }}>{initials(name)}</div>;
const CSS = `@keyframes ecoOrgIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}} .eco-org-sec{animation:ecoOrgIn .22s cubic-bezier(.2,.8,.2,1)} .eco-org-lift{transition:transform .15s ease,border-color .15s ease} .eco-org-lift:hover{transform:translateY(-2px);border-color:${C.borderHi}} .eco-org-row:hover{background:${C.surface}} .eco-org-nav:focus-visible,.eco-org-row button:focus-visible{outline:2px solid ${C.gold};outline-offset:2px} @media (prefers-reduced-motion:reduce){.eco-org-sec{animation:none}.eco-org-lift{transition:none}.eco-org-lift:hover{transform:none}}`;

// ══════════════════════════════════════════════
// ── original banner artwork (SVG): a city at golden hour, hills at dusk, and a data grid ──
const rnd = (seed) => { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; };
function Art({ kind }) {
  const r = rnd(kind === "city" ? 7 : kind === "dusk" ? 11 : 23);
  if (kind === "city") { const blds = []; let x = -20; while (x < 1600) { const w = 40 + r() * 90, h = 90 + r() * 230, hue = [36, 30, 42, 18, 200][Math.floor(r() * 5)], light = 55 + r() * 25; blds.push({ x, w, h, col: `hsl(${hue} ${hue === 200 ? 25 : 55}% ${light}%)` }); x += w - 4; }
    return (<svg viewBox="0 0 1600 360" preserveAspectRatio="xMidYMid slice" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden="true">
      <defs><linearGradient id="skyA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6fa8d6" /><stop offset=".65" stopColor="#f3c98b" /><stop offset="1" stopColor="#f0a35e" /></linearGradient></defs>
      <rect width="1600" height="360" fill="url(#skyA)" />
      {blds.map((b, i) => <g key={i}><rect x={b.x} y={360 - b.h} width={b.w} height={b.h} fill={b.col} />
        {Array.from({ length: Math.floor(b.h / 26) }, (_, j) => Array.from({ length: Math.floor(b.w / 18) }, (_, k) => <rect key={`${j}-${k}`} x={b.x + 6 + k * 18} y={360 - b.h + 10 + j * 26} width="9" height="13" fill={(i + j + k) % 5 ? "#3b3a45" : "#ffe7a8"} opacity=".55" />))}</g>)}
      <rect width="1600" height="360" fill="#000" opacity=".06" /></svg>); }
  if (kind === "dusk") return (<svg viewBox="0 0 1600 360" preserveAspectRatio="xMidYMid slice" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden="true">
    <defs><linearGradient id="skyB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c98a5a" /><stop offset=".55" stopColor="#efa35a" /><stop offset="1" stopColor="#f6c77d" /></linearGradient><radialGradient id="sunB" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fff4d6" /><stop offset="1" stopColor="#fff4d6" stopOpacity="0" /></radialGradient></defs>
    <rect width="1600" height="360" fill="url(#skyB)" /><circle cx="1180" cy="250" r="160" fill="url(#sunB)" /><circle cx="1180" cy="250" r="46" fill="#fff1cf" opacity=".85" />
    <path d="M0 300 C 200 220 380 240 560 280 S 900 230 1100 270 S 1400 240 1600 260 V360 H0Z" fill="#6b3e2e" opacity=".55" />
    <path d="M0 330 C 260 260 420 300 640 310 S 1000 270 1240 320 S 1500 300 1600 310 V360 H0Z" fill="#3a2420" opacity=".8" />
    <path d="M0 250 C 120 180 240 210 330 260 L 0 360Z" fill="#2a1a17" /></svg>);
  const pts = Array.from({ length: 46 }, () => [r() * 1600, 30 + r() * 300]);
  return (<svg viewBox="0 0 1600 360" preserveAspectRatio="xMidYMid slice" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden="true">
    <defs><linearGradient id="skyC" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1f4f66" /><stop offset=".6" stopColor="#2f7d86" /><stop offset="1" stopColor="#79bf96" /></linearGradient></defs>
    <rect width="1600" height="360" fill="url(#skyC)" />
    {Array.from({ length: 33 }, (_, i) => <line key={i} x1={i * 50} y1="0" x2={i * 50} y2="360" stroke="#fff" opacity=".05" />)}{Array.from({ length: 8 }, (_, i) => <line key={i} x1="0" y1={i * 50} x2="1600" y2={i * 50} stroke="#fff" opacity=".05" />)}
    {pts.map((p, i) => { const q = pts[(i * 7 + 3) % pts.length]; return <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke="#cfeee6" opacity=".14" />; })}
    {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={2 + (i % 5) * 1.6} fill={["#f0a654", "#cfeee6", "#79bf96", "#ffffff"][i % 4]} opacity=".7" />)}
    {Array.from({ length: 28 }, (_, i) => { const h = 30 + r() * 120; return <rect key={i} x={40 + i * 56} y={360 - h} width="30" height={h} fill="#ffffff" opacity=".1" rx="3" />; })}</svg>);
}
function Hero({ kind, photo, title, lines, children }) {
  return (<div style={{ position: "relative", minHeight: 300, overflow: "hidden", background: "#334" }}>
    {photo ? <img src={photo} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} /> : <Art kind={kind} />}
    <div style={{ position: "relative", padding: "52px 64px 52px 64px", display: "flex" }}>
      <div className="eco-org-sec" style={{ background: C.card, borderRadius: 22, padding: "30px 34px", maxWidth: 820, width: "100%", boxShadow: "0 12px 40px rgba(0,0,0,.18)" }}>
        <h1 style={{ margin: 0, fontSize: 34, fontWeight: 500, lineHeight: 1.15, letterSpacing: "-.01em", color: C.text }}>{title}</h1>
        <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 8 }}>{lines.filter(Boolean).map((l, i) => <div key={i} style={{ color: C.mid, fontSize: 15, fontWeight: 300 }}>{l}</div>)}</div>
        {children}
      </div>
    </div>
  </div>);
}
// the organisation's own banner photo, fetched with the sign-in token and shown from memory
const useBanner = (version) => { const [url, setUrl] = useState(null);
  useEffect(() => { if (!version) { setUrl(null); return; } let alive = true, u = null;
    fetch(`/api/org/banner?v=${encodeURIComponent(version)}`).then(r => (r.status === 200 ? r.blob() : null)).then(b => { if (alive && b) { u = URL.createObjectURL(b); setUrl(u); } }).catch(() => {});
    return () => { alive = false; if (u) URL.revokeObjectURL(u); }; }, [version]); return url; };

// ══════════════════════════════════════════════
export function OrgApp({ user, onLogout }) {
  const wide = useWide();
  const [me, setMe] = useState(null); const [err, setErr] = useState(""); const [sec, setSec] = useState("home"); const [seenWs, setSeenWs] = useState(false);
  const [toast, setToast] = useState(null); const mainRef = useRef(null);
  const say = useCallback((msg, type = "ok") => { setToast({ msg, type }); setTimeout(() => setToast(null), 3800); }, []);
  const reload = useCallback(async () => { try { await US.orgJoin(); } catch (e) { /* not a member yet */ } const m = await US.me(); if (m) setMe(m); else setErr("Could not load your organisation. Please sign in again."); }, []);
  useEffect(() => { reload(); const t = setInterval(reload, 120000); return () => clearInterval(t); }, [reload]);
  useEffect(() => { if (sec === "workspace") setSeenWs(true); }, [sec]);
  const go = useCallback((s) => { setSec(s); if (mainRef.current) mainRef.current.scrollTo({ top: 0 }); }, []);
  const theme = (me && me.settings && me.settings.theme) || (user.settings && user.settings.theme) || "dark";
  useMemo(() => applyTheme(theme), [theme]);
  const photo = useBanner(me && me.org && me.org.banner);

  if (!wide) return (<div style={{ minHeight: "100vh", background: C.bg, color: C.text, fontFamily: C.font, display: "flex", alignItems: "center", justifyContent: "center", padding: 28 }}>
    <style>{globalCSS()}</style>
    <div style={{ maxWidth: 380, textAlign: "center" }}>
      <div style={{ fontSize: 34, color: C.gold, marginBottom: 12 }}><Ico n="display" /></div>
      <h1 style={{ margin: "0 0 8px", fontSize: 19 }}>Please open this on a computer</h1>
      <p style={{ color: C.mid, fontSize: 13, lineHeight: 1.6, margin: "0 0 18px" }}>Organisation workspaces need a screen at least {MIN_W} pixels wide for the team tables, maps, charts and analysis tools. Sign in again from a laptop or desktop.</p>
      <button onClick={onLogout} style={{ ...btn(), padding: "10px 22px" }}>Sign out</button>
    </div></div>);
  if (!me) return <div role="status" style={{ minHeight: "100vh", background: C.bg, color: C.mid, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: C.font, fontSize: 13 }}><style>{globalCSS()}</style>{err || "Opening your organisation…"}</div>;
  const org = me.org || {}; const role = org.my_role || "viewer"; const isAdmin = role === "owner" || role === "admin";
  const fullUser = { ...user, ...me, account_type: me.account_type, org: me.org, org_access: me.org_access };
  if (org.status !== "active") return <Pending org={org} isAdmin={isAdmin} onLogout={onLogout} onSaved={reload} />;
  const h = HERO[sec];
  const sideBg = C.scheme === "light" ? C.card : C.surface;

  return (
    <div style={{ position: "fixed", inset: 0, display: "flex", background: C.bg, color: C.text, fontFamily: C.font }}>
      <style>{globalCSS()}{CSS}</style>
      <aside aria-label="Organisation navigation" style={{ width: 236, flexShrink: 0, background: sideBg, borderRight: `1px solid ${C.border}`, display: "flex", flexDirection: "column", padding: "26px 16px 18px", gap: 4, boxShadow: C.scheme === "light" ? "2px 0 10px rgba(11,20,36,.04)" : "none" }}>
        <button onClick={() => go("home")} aria-label="Organisation home" style={{ display: "flex", alignItems: "center", gap: 10, background: "none", border: "none", cursor: "pointer", color: C.text, padding: "0 6px 22px", textAlign: "left" }}>
          <OrgMark name={org.name} size={42} />
          <div style={{ minWidth: 0 }}><div style={{ fontWeight: 800, fontSize: 14, lineHeight: 1.15, color: C.scheme === "light" ? "#1b6f7a" : C.cyan, textTransform: "uppercase", letterSpacing: ".02em" }}>{org.name}</div>
            <div style={{ fontSize: 9, color: C.dim, letterSpacing: ".14em", marginTop: 3 }}>ON ECOSCOPE</div></div>
        </button>
        {NAV.map(([k, l, ic], i) => <button key={k} className="eco-org-nav" onClick={() => go(k)} aria-current={sec === k ? "page" : undefined}
          style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 12px", marginTop: i === 7 ? 18 : 0, borderRadius: 8, border: "none", cursor: "pointer", fontSize: 14, textAlign: "left", fontWeight: sec === k ? 600 : 400, background: sec === k ? (C.scheme === "light" ? "#e4f1f2" : `${C.cyan}1c`) : "transparent", color: sec === k ? (C.scheme === "light" ? "#14606a" : C.cyan) : C.mid, transition: "background .15s,color .15s" }}>
          <span style={{ fontSize: 16, width: 18, display: "inline-flex", justifyContent: "center" }}><Ico n={ic} /></span>{l}</button>)}
        <button onClick={onLogout} className="eco-org-nav" style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 12px", borderRadius: 8, border: "none", cursor: "pointer", fontSize: 14, background: "transparent", color: C.mid, textAlign: "left" }}><span style={{ width: 18, textAlign: "center" }}>⇤</span>Log out</button>
        <div style={{ flex: 1 }} />
        <div style={{ display: "flex", alignItems: "center", gap: 9, padding: "10px 8px", borderTop: `1px solid ${C.border}` }}><Avatar name={me.username} size={30} /><div style={{ minWidth: 0 }}><div style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>{me.username}</div><div style={{ fontSize: 10, color: C.dim }}>{role === "owner" ? "Account owner" : role}</div></div></div>
      </aside>
      <div id="org-main" ref={mainRef} style={{ flex: 1, minWidth: 0, overflowY: sec === "workspace" ? "hidden" : "auto", overflowX: "hidden", position: "relative" }}>
        {seenWs && <div style={{ display: sec === "workspace" ? "block" : "none", height: "100%" }}><Dashboard user={fullUser} onLogout={onLogout} orgMode onOrgNav={go} /></div>}
        {sec !== "workspace" && <>
          <Hero kind={h.art} photo={photo} title={h.title(org)} lines={h.lines(org)}>
            {sec === "home" && <div style={{ display: "flex", gap: 10, marginTop: 20, flexWrap: "wrap" }}>
              <button onClick={() => go("insights")} style={{ ...btn(), padding: "10px 18px", fontSize: 13 }}>Explore Insights</button>
              <button onClick={() => go("workspace")} style={{ ...pill(false), padding: "10px 16px", fontSize: 13 }}>Open my tools</button>
              {isAdmin && <button onClick={() => go("team")} style={{ ...pill(false, C.purple), padding: "10px 16px", fontSize: 13 }}>+ Invite a member</button>}</div>}
          </Hero>
          <div style={{ maxWidth: sec === "insights" ? 1340 : 1240, margin: "0 auto", padding: "30px 34px 60px" }}>
            <div key={sec} className="eco-org-sec" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {sec === "home" && <Home me={me} org={org} isAdmin={isAdmin} go={go} />}
              {sec === "insights" && <>
                <div style={{ textAlign: "center", color: C.mid, fontSize: 13, marginBottom: 4 }}>Our interactive tool is <b style={{ color: C.text }}>only available on a computer</b> for the best experience.</div>
                <Insights onOpenWorkspace={() => go("workspace")} /></>}
              {sec === "team" && <Team me={me} isAdmin={isAdmin} say={say} />}
              {sec === "projects" && <Projects role={role} say={say} go={go} />}
              {sec === "activity" && <Activity isAdmin={isAdmin} />}
              {sec === "data" && <DataRules />}
              {sec === "support" && <Support org={org} go={go} />}
              {sec === "profile" && <Profile me={me} org={org} isAdmin={isAdmin} say={say} onSaved={reload} />}
            </div>
          </div>
        </>}
      </div>
      {toast && <div role="status" style={{ position: "fixed", bottom: 22, right: 22, zIndex: 500, background: C.surface, border: `1px solid ${toast.type === "err" ? C.red : C.teal}66`, color: toast.type === "err" ? C.red : C.teal, borderRadius: 8, padding: "10px 16px", fontSize: 12, boxShadow: C.shadow, maxWidth: 420 }}>{toast.msg}</div>}
    </div>);
}

// ── waiting for approval: the owner can complete the profile meanwhile ──
function Pending({ org, isAdmin, onLogout, onSaved }) {
  const blocked = org.status === "suspended" || org.status === "rejected";
  return (<div style={{ position: "fixed", inset: 0, overflowY: "auto", background: C.bg, color: C.text, fontFamily: C.font, display: "flex", justifyContent: "center", padding: "48px 20px" }}>
    <style>{globalCSS()}{CSS}</style>
    <div style={{ width: "100%", maxWidth: 760, display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}><OrgMark name={org.name} size={48} /><div style={{ flex: 1 }}><div style={{ fontSize: 20, fontWeight: 700 }}>{org.name || "Your organisation"}</div><div style={{ color: C.dim, fontSize: 11, fontFamily: C.mono, letterSpacing: ".12em" }}>ORGANISATION ACCOUNT</div></div>
        <button onClick={onLogout} style={{ ...pill(false), padding: "7px 14px" }}>Sign out</button></div>
      <Panel>
        <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
          <div style={{ fontSize: 26, color: blocked ? C.red : C.gold }}><Ico n={blocked ? "lock" : "bell"} /></div>
          <div><div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{blocked ? (org.status === "rejected" ? "The sign-up was not approved" : "This organisation account is suspended") : "Waiting for approval"}</div>
            <div style={{ color: C.mid, fontSize: 13, lineHeight: 1.6 }}>{blocked ? "Contact the EcoScope team through support@ecoscope.app if you think this is a mistake." : "The EcoScope team reviews every new organisation before it goes live. We will email the organisation's address when it is approved. Meanwhile, complete the profile below; it helps us approve you faster."}</div></div>
        </div>
      </Panel>
      {!blocked && <ProfileForm org={org} editable={isAdmin} onSaved={onSaved} />}
    </div></div>);
}

// ── Home ──
function Home({ me, org, isAdmin, go }) {
  const [d, setD] = useState(null); const [days, setDays] = useState(30); const [err, setErr] = useState("");
  useEffect(() => { let alive = true; const load = async () => { try { const r = await US.orgOverview(days); if (alive) { setD(r); setErr(""); } } catch (e) { if (alive) setErr(e.message); } }; load(); const t = setInterval(load, 30000); return () => { alive = false; clearInterval(t); }; }, [days]);
  const missing = !org.country || !org.kind || !org.team_size; const tick = { fill: C.dim, fontSize: 10, fontFamily: C.mono };
  return (<>
    <h2 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{greet()}, {me.username}</h2>
    {isAdmin && missing && <div style={{ background: `${C.gold}12`, border: `1px solid ${C.gold}44`, borderRadius: 8, padding: "10px 14px", fontSize: 12, color: C.gold, display: "flex", justifyContent: "space-between", alignItems: "center" }}>Complete the organisation profile (country, type of organisation, team size).<button onClick={() => go("profile")} style={{ ...pill(false, C.gold), padding: "4px 12px" }}>Complete profile</button></div>}
    {err && <div style={{ color: C.red, fontSize: 12 }}>{err}</div>}
    {!d ? <div role="status" style={{ color: C.mid, fontSize: 13 }}>Loading…</div> : <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 12 }}>
        <Kpi label="Team" val={d.kpis.members} sub={`${d.kpis.seatsLeft} of ${d.seats} seats free`} col={C.purple} icon={<Ico n="users" />} />
        <Kpi label="Active this week" val={d.kpis.active7} sub={`${d.kpis.members ? Math.round(100 * d.kpis.active7 / d.kpis.members) : 0}% of the team`} col={C.teal} icon={<Ico n="sparkle" />} />
        <Kpi label={`Actions, ${days} days`} val={d.kpis.actions.toLocaleString()} sub="analyses, exports, saves" col={C.blue} icon={<Ico n="chart" />} />
        <Kpi label="Team projects" val={d.kpis.teamProjects} sub="shared inside the organisation" col={C.gold} icon={<Ico n="briefcase" />} />
        <Kpi label="Organisation data" val={d.kpis.datasets} sub="Data Vault sets for you" col={C.orange || C.gold} icon={<Ico n="sheet" />} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 12 }}>
        <Panel title="Team usage over time" right={<div style={{ display: "flex", gap: 4 }}>{[7, 30, 90, 180].map(n => <button key={n} onClick={() => setDays(n)} aria-pressed={days === n} style={{ ...pill(days === n), padding: "3px 9px", fontSize: 10 }}>{n}d</button>)}</div>}>
          <div style={{ height: 230 }}><ResponsiveContainer><AreaChart data={d.series} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <defs><linearGradient id="orgArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.purple} stopOpacity={.45} /><stop offset="100%" stopColor={C.purple} stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid stroke={C.border} strokeDasharray="3 3" vertical={false} /><XAxis dataKey="day" tick={tick} tickFormatter={v => v.slice(5)} minTickGap={24} /><YAxis tick={tick} allowDecimals={false} />
            <Tooltip contentStyle={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 11 }} labelStyle={{ color: C.mid }} />
            <Area type="monotone" dataKey="actions" stroke={C.purple} strokeWidth={2} fill="url(#orgArea)" name="Actions" /></AreaChart></ResponsiveContainer></div>
        </Panel>
        <Panel title="What the team does">
          {!d.topActions.length ? <div style={{ color: C.dim, fontSize: 12 }}>No activity in this period yet.</div> :
            <div style={{ height: 230 }}><ResponsiveContainer><BarChart data={d.topActions.slice(0, 8)} layout="vertical" margin={{ top: 0, right: 10, left: 0, bottom: 0 }}>
              <XAxis type="number" hide /><YAxis type="category" dataKey="action" width={130} tick={{ ...tick, fill: C.mid }} />
              <Tooltip contentStyle={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 11 }} cursor={{ fill: `${C.gold}10` }} />
              <Bar dataKey="n" fill={C.teal} radius={[0, 4, 4, 0]} name="Times" /></BarChart></ResponsiveContainer></div>}
        </Panel>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
        <Panel title="Most active">
          {[...d.perMember].sort((a, b) => b.actions - a.actions).slice(0, 6).map(m => { const max = Math.max(1, ...d.perMember.map(x => x.actions));
            return <div key={m.username} style={{ display: "flex", alignItems: "center", gap: 10 }}><Avatar name={m.username} size={22} /><span style={{ width: 100, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>{m.username}</span>
              <div style={{ flex: 1, height: 6, background: C.border, borderRadius: 3, overflow: "hidden" }}><div style={{ width: `${100 * m.actions / max}%`, height: "100%", background: hue(m.username), transition: "width .4s ease" }} /></div>
              <span style={{ width: 34, textAlign: "right", fontSize: 11, color: C.mid, fontFamily: C.mono }}>{m.actions}</span></div>; })}
        </Panel>
        <Panel title="Latest activity" right={<button onClick={() => go("activity")} style={{ ...pill(false), padding: "3px 9px", fontSize: 10 }}>All →</button>}>
          {!d.recent.length ? <div style={{ color: C.dim, fontSize: 12 }}>Nothing yet.</div> : d.recent.slice(0, 6).map((a, i) => <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}><Avatar name={a.username} size={20} /><span style={{ fontWeight: 600 }}>{a.username}</span><span style={{ color: C.mid, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.action}</span><span style={{ color: C.dim, fontSize: 10, fontFamily: C.mono }}>{ago(a.ts)}</span></div>)}
        </Panel>
        <Panel title="Team projects" right={<button onClick={() => go("projects")} style={{ ...pill(false), padding: "3px 9px", fontSize: 10 }}>All →</button>}>
          {!d.teamProjects.length ? <div style={{ color: C.dim, fontSize: 12, lineHeight: 1.5 }}>No shared projects yet. Save a project in the workspace, then share it with the team from Projects.</div> :
            d.teamProjects.slice(0, 5).map(p => <div key={p.id} style={{ fontSize: 12 }}><div style={{ fontWeight: 600 }}>{p.name || "Untitled"}</div><div style={{ color: C.dim, fontSize: 11 }}>{p.owner} · {p.team.length + 1} people · {ago(p.updated_at)}</div></div>)}
        </Panel>
      </div>
    </>}
  </>);
}

// ── Team: members, invitations, roles, titles, feature access ──
function Team({ me, isAdmin, say }) {
  const [t, setT] = useState(null); const [busy, setBusy] = useState(false); const [q, setQ] = useState(""); const [open, setOpen] = useState("");
  const [f, setF] = useState({ email: "", title: "", role: "researcher", access: DEFAULT_ACCESS("researcher") }); const [link, setLink] = useState("");
  const load = useCallback(async () => { try { setT(await US.orgTeam()); } catch (e) { say(e.message, "err"); } }, [say]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn, msg) => { setBusy(true); try { const r = await fn(); if (msg) say(msg); await load(); setBusy(false); return r; } catch (e) { say(e.message, "err"); setBusy(false); return null; } };
  if (!t) return <div role="status" style={{ color: C.mid, fontSize: 13 }}>Loading the team…</div>;
  const feats = Object.entries(t.features || {}); const full = t.used >= t.seats;
  const rows = t.members.filter(m => !q || `${m.username} ${m.email || ""} ${m.title || ""}`.toLowerCase().includes(q.toLowerCase()));
  const invite = async (e) => { e.preventDefault(); if (!f.email.trim()) return; const r = await run(() => US.orgInvite({ ...f, email: f.email.trim() }));
    if (r) { say(r.emailed ? `Invitation emailed to ${f.email.trim()}` : "Invitation created. Email is not set up, so copy the link below and send it yourself."); setLink(r.link || ""); setF({ email: "", title: "", role: "researcher", access: DEFAULT_ACCESS("researcher") }); } };
  return (<>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
      <div><h2 style={{ margin: 0, fontSize: 17 }}>Members and invitations</h2><div style={{ color: C.mid, fontSize: 12, marginTop: 4 }}>Each member has their own organisation login. {isAdmin ? "You decide their role and which tools they can use." : "Organisation admins manage roles and access."}</div></div>
      <div style={{ minWidth: 260 }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: C.mid, marginBottom: 5 }}><span>Seats</span><span style={{ fontFamily: C.mono, color: full ? C.red : C.text }}>{t.used} / {t.seats}</span></div>
        <div style={{ height: 8, background: C.border, borderRadius: 4, overflow: "hidden" }}><div style={{ width: `${Math.min(100, 100 * t.used / t.seats)}%`, height: "100%", background: full ? C.red : `linear-gradient(90deg, ${C.teal}, ${C.purple})`, transition: "width .5s ease" }} /></div>
        <div style={{ color: C.dim, fontSize: 10, marginTop: 4 }}>Members plus open invitations. More seats: ask the EcoScope team.</div>
      </div>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: isAdmin ? "1fr 340px" : "1fr", gap: 14, alignItems: "start" }}>
      <Panel title={`Members (${t.members.length})`} right={<input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, email or title" aria-label="Search members" style={{ ...inp, width: 230, marginBottom: 0, padding: "6px 10px", fontSize: 12 }} />}>
        <div role="table" aria-label="Team members">
          {rows.map(m => { const mine = m.username === me.username; const ro = m.owner ? "owner" : m.role; const exp = open === m.username;
            return (<div key={m.username} role="row" style={{ borderBottom: `1px solid ${C.border}` }}>
              <div className="eco-org-row" style={{ display: "grid", gridTemplateColumns: "minmax(200px,1.6fr) minmax(130px,1fr) 120px 110px auto", gap: 10, alignItems: "center", padding: "9px 6px", borderRadius: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}><Avatar name={m.username} size={30} /><div style={{ minWidth: 0 }}><div style={{ fontWeight: 700, fontSize: 13 }}>{m.username}{mine && <span style={{ color: C.dim, fontWeight: 400 }}> (you)</span>}</div>
                  <div style={{ color: C.dim, fontSize: 11, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{[m.title, isAdmin ? m.email : m.country].filter(Boolean).join(" · ") || "—"}</div></div></div>
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>{feats.map(([k, l]) => <span key={k} title={`${l}: ${m.access[k] ? "on" : "off"}`} style={{ color: m.access[k] ? C.teal : C.dim, opacity: m.access[k] ? 1 : .45, fontSize: 13 }}><Ico n={FEATURE_ICON[k] || "sparkle"} /></span>)}</div>
                <div>{isAdmin && !m.owner && !mine ? <select value={m.role} disabled={busy} aria-label={`Role of ${m.username}`} onChange={e => run(() => US.orgUpdateMember(m.username, { role: e.target.value }), `${m.username} is now ${e.target.value}`)} style={{ ...sel, marginBottom: 0, padding: "4px 6px", fontSize: 11 }}>{Object.keys(ROLE_INFO).map(r => <option key={r}>{r}</option>)}</select> : <RoleTag role={ro} />}</div>
                <div style={{ color: C.mid, fontSize: 11, fontFamily: C.mono }}>{m.status === "suspended" ? <span style={{ color: C.red }}>suspended</span> : ago(m.last_login)}</div>
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>{isAdmin && !m.owner && <button onClick={() => setOpen(exp ? "" : m.username)} aria-expanded={exp} style={{ ...pill(exp), padding: "4px 10px", fontSize: 11 }}>{exp ? "Close" : "Access"}</button>}
                  {isAdmin && !m.owner && !mine && <button disabled={busy} onClick={() => { if (window.confirm(`Remove ${m.username}? Their organisation login is closed at once. Projects they own stay in EcoScope.`)) run(() => US.orgRemoveMember(m.username), `${m.username} removed`); }} style={{ ...pill(false, C.red), color: C.red, padding: "4px 10px", fontSize: 11 }}>Remove</button>}</div>
              </div>
              {exp && <MemberAccess m={m} feats={feats} busy={busy} onSave={(patch) => run(() => US.orgUpdateMember(m.username, patch), `${m.username} updated`)} />}
            </div>); })}
        </div>
        {isAdmin && t.invites.length > 0 && <div style={{ marginTop: 6 }}>
          <div style={{ fontSize: 10, color: C.dim, fontFamily: C.mono, textTransform: "uppercase", letterSpacing: ".1em", margin: "6px 0" }}>Waiting to accept ({t.invites.length})</div>
          {t.invites.map(i => <div key={i.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 6px", fontSize: 12, borderBottom: `1px dashed ${C.border}` }}><span style={{ color: C.mid }}><Ico n="mail" /></span><span style={{ flex: 1 }}>{i.email}{i.title ? <span style={{ color: C.dim }}> · {i.title}</span> : null}</span><RoleTag role={i.role} /><span style={{ color: C.dim, fontSize: 10, fontFamily: C.mono }}>sent {ago(i.sent)}</span>
            <button disabled={busy} onClick={() => run(() => US.orgInvite({ email: i.email, title: i.title, role: i.role, access: i.access }), "Invitation sent again")} style={{ ...pill(false), padding: "3px 9px", fontSize: 10 }}>Resend</button>
            <button disabled={busy} onClick={() => run(() => US.orgCancelInvite(i.key), "Invitation cancelled")} style={{ ...pill(false, C.red), color: C.red, padding: "3px 9px", fontSize: 10 }}>Cancel</button></div>)}
        </div>}
      </Panel>
      {isAdmin && <Panel title="Invite a team member">
        <form onSubmit={invite} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Field label="Work email"><input type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} disabled={full} placeholder="name@organisation.org" style={{ ...inp, marginBottom: 0, fontSize: 12 }} /></Field>
          <Field label="Job title (optional)"><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="e.g. Senior Economist" style={{ ...inp, marginBottom: 0, fontSize: 12 }} /></Field>
          <Field label="Role">
            <div style={{ display: "flex", gap: 6 }}>{Object.keys(ROLE_INFO).map(r => <button type="button" key={r} aria-pressed={f.role === r} onClick={() => setF({ ...f, role: r, access: DEFAULT_ACCESS(r) })} style={{ ...pill(f.role === r, ROLE_COL[r]()), flex: 1, textTransform: "capitalize", padding: "6px" }}>{r}</button>)}</div>
            <span style={{ color: C.dim, fontSize: 11, lineHeight: 1.5 }}>{ROLE_INFO[f.role]}</span>
          </Field>
          <Field label="Tools they can use">
            <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>{feats.map(([k, l]) => <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}><span style={{ color: C.mid, width: 16 }}><Ico n={FEATURE_ICON[k] || "sparkle"} /></span><span style={{ flex: 1 }}>{l}</span><Switch on={f.access[k]} label={l} onChange={v => setF({ ...f, access: { ...f.access, [k]: v } })} /></div>)}</div>
          </Field>
          <button disabled={busy || full || !f.email.trim()} style={{ ...btn(), padding: "10px", fontSize: 13, opacity: full || !f.email.trim() ? .5 : 1 }}>{full ? "All seats are taken" : "Send invitation"}</button>
          {link && <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 6, padding: 8, fontSize: 11, wordBreak: "break-all", fontFamily: C.mono }}>{link}<button type="button" onClick={() => { navigator.clipboard && navigator.clipboard.writeText(link); say("Link copied"); }} style={{ ...pill(false), marginTop: 6, padding: "3px 9px", fontSize: 10, display: "block" }}>Copy link</button></div>}
        </form>
      </Panel>}
    </div>
  </>);
}
function MemberAccess({ m, feats, busy, onSave }) {
  const [a, setA] = useState(m.access); const [title, setTitle] = useState(m.title || ""); const dirty = JSON.stringify(a) !== JSON.stringify(m.access) || title !== (m.title || "");
  return (<div style={{ background: C.surface, borderRadius: 8, padding: 14, margin: "0 6px 10px", display: "grid", gridTemplateColumns: "240px 1fr auto", gap: 18, alignItems: "start" }}>
    <Field label="Job title"><input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Research Analyst" style={{ ...inp, marginBottom: 0, fontSize: 12 }} /></Field>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(170px, 1fr))", gap: "8px 18px" }}>{feats.map(([k, l]) => <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}><Switch on={a[k]} label={l} onChange={v => setA({ ...a, [k]: v })} /><span>{l}</span></div>)}</div>
    <button disabled={!dirty || busy} onClick={() => onSave({ access: a, title })} style={{ ...btn(), padding: "8px 16px", fontSize: 12, opacity: dirty ? 1 : .45 }}>Save</button>
  </div>);
}

// ── Projects ──
function Projects({ role, say, go }) {
  const [d, setD] = useState(null); const [pick, setPick] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setD(await US.orgOverview(30)); } catch (e) { say(e.message, "err"); } }, [say]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <div role="status" style={{ color: C.mid, fontSize: 13 }}>Loading projects…</div>;
  return (<>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 320px", gap: 14, alignItems: "start" }}>
      <Panel title={`Shared inside the organisation (${d.teamProjects.length})`}>
        {!d.teamProjects.length ? <div style={{ color: C.dim, fontSize: 12, padding: "14px 0" }}>Nothing shared yet.</div> :
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 10 }}>{d.teamProjects.map(p => (
            <div key={p.id} className="eco-org-lift" style={{ border: `1px solid ${C.border}`, borderRadius: 8, padding: 12, background: C.surface, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>{p.name || "Untitled project"}</div>
              <div style={{ color: C.mid, fontSize: 11 }}>Owner {p.owner} · updated {ago(p.updated_at)}{p.domain ? ` · ${p.domain}` : ""}</div>
              <div style={{ display: "flex", alignItems: "center" }}>{[{ username: p.owner }, ...p.team].slice(0, 7).map((x, i) => <div key={x.username} title={x.username} style={{ marginLeft: i ? -6 : 0, border: `2px solid ${C.surface}`, borderRadius: "50%" }}><Avatar name={x.username} size={22} /></div>)}</div>
              <button onClick={() => go("workspace")} style={{ ...pill(false, C.gold), alignSelf: "flex-start", padding: "4px 10px", fontSize: 11 }}>Open in the workspace (Projects → Shared with me)</button>
            </div>))}</div>}
      </Panel>
      <Panel title="Share one of your projects">
        {role === "viewer" ? <div style={{ color: C.dim, fontSize: 12 }}>Viewers cannot share projects.</div> : !d.myProjects.length ? <div style={{ color: C.dim, fontSize: 12, lineHeight: 1.5 }}>Save a project in the workspace first (the Project button at the top).</div> : <>
          <select value={pick} onChange={e => setPick(e.target.value)} aria-label="Project to share" style={{ ...sel, marginBottom: 0, fontSize: 12 }}><option value="">Choose a project…</option>{d.myProjects.map(p => <option key={p.id} value={p.id}>{p.name || "Untitled"}</option>)}</select>
          <div style={{ color: C.dim, fontSize: 11, lineHeight: 1.5 }}>Everyone in the team gets access: admins and researchers can edit, viewers read only. You stay the owner.</div>
          <button disabled={!pick || busy} onClick={async () => { setBusy(true); try { const r = await US.orgShareProject(pick); say(`Shared with ${r.added} team members`); setPick(""); await load(); } catch (e) { say(e.message, "err"); } setBusy(false); }} style={{ ...btn(), padding: "9px", fontSize: 12, opacity: pick ? 1 : .5 }}>Share with the team</button></>}
      </Panel>
    </div>
  </>);
}

// ── Activity ──
function Activity({ isAdmin }) {
  const [who, setWho] = useState(""); const [items, setItems] = useState(null); const [q, setQ] = useState(""); const [team, setTeam] = useState([]);
  useEffect(() => { US.orgTeam().then(t => setTeam(t.members || [])).catch(() => {}); }, []);
  useEffect(() => { let alive = true; const load = async () => { try { const r = await US.orgActivity(who); if (alive) setItems(r.items || []); } catch (e) { if (alive) setItems([]); } }; setItems(null); load(); const t = setInterval(load, 20000); return () => { alive = false; clearInterval(t); }; }, [who]);
  const shown = (items || []).filter(a => !q || `${a.action} ${a.detail || ""}`.toLowerCase().includes(q.toLowerCase()));
  const byDay = useMemo(() => { const g = {}; shown.forEach(a => { const k = String(a.ts).slice(0, 10); (g[k] = g[k] || []).push(a); }); return Object.entries(g); }, [shown]);
  return (<>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}><h2 style={{ margin: 0, fontSize: 17 }}>Team activity</h2>
      <div style={{ display: "flex", gap: 8 }}><input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter actions" aria-label="Filter actions" style={{ ...inp, width: 200, marginBottom: 0, padding: "7px 10px", fontSize: 12 }} />
        <select value={who} onChange={e => setWho(e.target.value)} aria-label="Member" style={{ ...sel, width: 180, marginBottom: 0, padding: "7px 8px", fontSize: 12 }}><option value="">Everyone</option>{team.map(m => <option key={m.username}>{m.username}</option>)}</select></div></div>
    <Panel>
      {!isAdmin && <div style={{ color: C.dim, fontSize: 11 }}>Details are shown to organisation admins only.</div>}
      {items === null ? <div role="status" style={{ color: C.mid, fontSize: 12 }}>Loading…</div> : !shown.length ? <div style={{ color: C.dim, fontSize: 12, padding: "14px 0" }}>No activity.</div> :
        byDay.map(([day, list]) => (<div key={day}>
          <div style={{ color: C.dim, fontSize: 10, fontFamily: C.mono, textTransform: "uppercase", letterSpacing: ".1em", padding: "10px 0 4px" }}>{new Date(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" })}</div>
          {list.map((a, i) => (<div key={i} className="eco-org-row" style={{ display: "grid", gridTemplateColumns: "54px 26px 140px 1fr", gap: 10, alignItems: "center", padding: "6px 4px", borderRadius: 6, fontSize: 12 }}>
            <span style={{ color: C.dim, fontFamily: C.mono, fontSize: 10 }}>{new Date(a.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span><Avatar name={a.username} size={22} /><span style={{ fontWeight: 600 }}>{a.username}</span>
            <span style={{ color: C.mid, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.action}{a.detail ? <span style={{ color: C.dim }}> · {a.detail}</span> : null}</span></div>))}
        </div>))}
    </Panel>
  </>);
}

// ── Data & rules ──
function DataRules() {
  const [d, setD] = useState(null); useEffect(() => { US.orgOverview(30).then(setD).catch(() => setD({ datasets: [] })); }, []);
  return (<>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, alignItems: "start" }}>
      <Panel title="Organisation datasets">
        {!d ? <div style={{ color: C.mid, fontSize: 12 }}>Loading…</div> : !d.datasets.length ? <div style={{ color: C.dim, fontSize: 12, lineHeight: 1.6 }}>No Data Vault datasets are assigned to your organisation yet. The EcoScope team can publish datasets for your organisation only; your team then finds them in the workspace under Data Vault.</div> :
          d.datasets.map(x => <div key={x.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "8px 0", borderBottom: `1px solid ${C.border}`, fontSize: 12 }}><div><div style={{ fontWeight: 700 }}>{x.title}</div><div style={{ color: C.dim, fontSize: 11 }}>{x.n_rows ? `${Number(x.n_rows).toLocaleString()} rows · ` : ""}updated {ago(x.updated_at)}</div></div><span style={{ color: x.published ? C.teal : C.gold, fontSize: 10, fontFamily: C.mono }}>{x.published ? "PUBLISHED" : "DRAFT"}</span></div>)}
      </Panel>
      <Panel title="Roles and rules">
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 12, lineHeight: 1.5 }}><RoleTag role="owner" /><span style={{ color: C.mid }}>The account that signed the organisation up. Always an admin with full access; cannot be removed.</span></div>
        {Object.entries(ROLE_INFO).map(([r, t]) => <div key={r} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 12, lineHeight: 1.5 }}><RoleTag role={r} /><span style={{ color: C.mid }}>{t}</span></div>)}
        <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 10, color: C.mid, fontSize: 12, lineHeight: 1.6 }}>
          Organisation logins are separate from personal EcoScope accounts. Admins choose which tools each member can use; the change applies within a minute. Removing a member closes their organisation login at once. Every action is recorded in Activity. Seats and organisation datasets are set with the EcoScope team.</div>
      </Panel>
    </div>
  </>);
}

// ── Profile ──
function ProfileForm({ org, editable, onSaved, say }) {
  const [f, setF] = useState({ name: org.name || "", country: org.country || "", kind: org.kind || "", team_size: org.team_size || "", website: org.website || "", about: org.about || "" }); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const keys = Object.keys(f); const dirty = keys.some(k => (f[k] || "") !== (org[k] || ""));
  const save = async (e) => { e.preventDefault(); setBusy(true); setMsg(""); try { await US.orgSaveProfile(f); (say || setMsg)("Profile saved"); onSaved && onSaved(); } catch (er) { say ? say(er.message, "err") : setMsg(er.message); } setBusy(false); };
  return (<Panel title="Organisation profile">
    <form onSubmit={save} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
      <Field label="Organisation name"><input value={f.name} disabled={!editable} onChange={e => setF({ ...f, name: e.target.value })} style={{ ...inp, marginBottom: 0, fontSize: 13 }} /></Field>
      <Field label="Country"><input list="eco-org-countries" value={f.country} disabled={!editable} onChange={e => setF({ ...f, country: e.target.value })} placeholder="e.g. Ghana" style={{ ...inp, marginBottom: 0, fontSize: 13 }} />
        <datalist id="eco-org-countries">{COUNTRIES.map(c => <option key={c.code} value={c.name} />)}</datalist></Field>
      <Field label="Type of organisation"><select value={f.kind} disabled={!editable} onChange={e => setF({ ...f, kind: e.target.value })} style={{ ...sel, marginBottom: 0, fontSize: 13 }}><option value="">Choose…</option>{KINDS.map(k => <option key={k}>{k}</option>)}</select></Field>
      <Field label="Team size"><div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>{SIZES.map(z => <button type="button" key={z} disabled={!editable} aria-pressed={f.team_size === z} onClick={() => setF({ ...f, team_size: z })} style={{ ...pill(f.team_size === z, C.purple), padding: "6px 10px", fontSize: 12 }}>{z}</button>)}</div></Field>
      <Field label="Website"><input value={f.website} disabled={!editable} onChange={e => setF({ ...f, website: e.target.value })} placeholder="https://" style={{ ...inp, marginBottom: 0, fontSize: 13 }} /></Field>
      <Field label="About (optional)"><input value={f.about} disabled={!editable} onChange={e => setF({ ...f, about: e.target.value })} placeholder="What your team works on" style={{ ...inp, marginBottom: 0, fontSize: 13 }} /></Field>
      <div style={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: 12 }}>
        {editable ? <button disabled={!dirty || busy} style={{ ...btn(), padding: "9px 20px", fontSize: 13, opacity: dirty ? 1 : .5 }}>{busy ? "Saving…" : "Save profile"}</button> : <span style={{ color: C.dim, fontSize: 12 }}>Only organisation admins can change the profile.</span>}
        {msg && <span style={{ color: C.teal, fontSize: 12 }}>{msg}</span>}
      </div>
    </form>
  </Panel>);
}
function Profile({ me, org, isAdmin, say, onSaved }) {
  const [title, setTitle] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { US.orgTeam().then(t => { const m = (t.members || []).find(x => x.username === me.username); setTitle((m && m.title) || ""); }).catch(() => {}); }, [me.username]);
  return (<>
    <ProfileForm org={org} editable={isAdmin} onSaved={onSaved} say={say} />
    {isAdmin && <BannerUpload org={org} say={say} onSaved={onSaved} />}
    <Panel title="You in this organisation">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 14, alignItems: "end" }}>
        <Field label="Login"><div style={{ fontSize: 13, padding: "9px 0" }}>{me.username} · {me.email}</div></Field>
        <Field label="Job title"><input value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. Senior Economist" style={{ ...inp, marginBottom: 0, fontSize: 13 }} /></Field>
        <button disabled={busy} onClick={async () => { setBusy(true); try { await US.orgSetTitle(title); say("Title saved"); } catch (e) { say(e.message, "err"); } setBusy(false); }} style={{ ...btn(), padding: "9px 18px", fontSize: 12 }}>Save</button>
      </div>
      <div style={{ color: C.dim, fontSize: 11 }}>Change your password or appearance in the workspace: your profile menu → Settings.</div>
    </Panel>
    <Panel title="Plan">
      <div style={{ color: C.mid, fontSize: 13, lineHeight: 1.6 }}><b style={{ color: C.text }}>Organisation</b> · {org.seats || 10} seats. Every team member gets the Premium tools their admins allow, inside this workspace.</div>
    </Panel>
  </>);
}

// ── Support ──
function Support({ org, go }) {
  const card = (icon, title, text, action) => (<Panel><div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}><span style={{ fontSize: 22, color: C.gold }}><Ico n={icon} /></span><div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{title}</div><div style={{ color: C.mid, fontSize: 13, lineHeight: 1.6 }}>{text}</div>{action}</div></div></Panel>);
  return (<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 14 }}>
    {card("mail", "Email the EcoScope team", <>Write to <a href={`mailto:support@iesgdi.org?subject=${encodeURIComponent(`EcoScope support: ${org.name || "organisation"}`)}`}>support@iesgdi.org</a> for seats, organisation datasets, invoices or anything that is not working. Please include your organisation's name.</>)}
    {card("message", "Live chat and the help assistant", "Open My tools and press Help (bottom right). The assistant knows every feature and can open the right screen for you; the Support tab inside it reaches the EcoScope team in real time.", <button onClick={() => go("workspace")} style={{ ...pill(false), marginTop: 10, padding: "6px 12px" }}>Open my tools →</button>)}
    {card("book", "How the index is made", "The Insights tab explains the EcoScope Development Index: its pillars, indicators, scaling and tiers.", <button onClick={() => go("insights")} style={{ ...pill(false), marginTop: 10, padding: "6px 12px" }}>Open Insights →</button>)}
    {card("users", "Team access", "Organisation admins manage logins, roles and tools under Team. The account owner always keeps full access.", <button onClick={() => go("team")} style={{ ...pill(false), marginTop: 10, padding: "6px 12px" }}>Open Team →</button>)}
  </div>);
}
function BannerUpload({ org, say, onSaved }) {
  const ref = useRef(null); const [busy, setBusy] = useState(false);
  const upload = async (f) => { if (!f) return; if (f.size > 3 * 1024 * 1024) return say("The picture is larger than 3 MB.", "err"); if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return say("Use a JPEG, PNG or WebP picture.", "err");
    setBusy(true); try { const r = await fetch("/api/org/banner", { method: "POST", headers: { "Content-Type": f.type }, body: f }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Upload failed."); say("Banner updated"); onSaved && onSaved(); } catch (e) { say(e.message, "err"); } setBusy(false); };
  return (<Panel title="Banner photo">
    <div style={{ color: C.mid, fontSize: 12, lineHeight: 1.6 }}>Shown at the top of every page of your workspace. Use a wide photo you have the right to use (for example your campus or city), at least 1600 × 400 pixels, JPEG, PNG or WebP, up to 3 MB. Without one, EcoScope shows its own artwork.</div>
    <div style={{ display: "flex", gap: 8 }}>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e => { upload(e.target.files[0]); e.target.value = ""; }} />
      <button disabled={busy} onClick={() => ref.current && ref.current.click()} style={{ ...btn(), padding: "8px 16px", fontSize: 12 }}>{busy ? "Uploading…" : org.banner ? "Replace the photo" : "Upload a photo"}</button>
      {org.banner && <button disabled={busy} onClick={async () => { setBusy(true); try { await fetch("/api/org/banner", { method: "DELETE" }); say("Banner removed"); onSaved && onSaved(); } catch (e) { say(e.message, "err"); } setBusy(false); }} style={{ ...pill(false, C.red), color: C.red, padding: "8px 14px" }}>Use EcoScope artwork</button>}
    </div>
  </Panel>);
}
