// org/Insights.js — organisation Insights: explore composite indices computed on the server (insights_routes.js).
// The organisation's own indices (built in My tools → Composite → Send to Insights, or with the index builder here) and
// EcoScope's reference index (EDI) share every tab: overview bubbles by tier, about the index, score vs GDP, global map,
// trends, country scorecards, rankings and regional analysis. Maps use public/geo/world.json (Natural Earth, Equal Earth).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { C } from "../core/theme";
import { inp, pill, sel } from "../ui/login";
import { IndexBuilder, blankBuilder, fromDraft, fromSpec } from "./IndexBuilder";

export const DRAFT_KEY = "ecoscope-insights-draft";

const TIER_COL = ["#3f5f8a", "#7f9cc0", "#79bf96", "#c4b94f", "#f0a654", "#e5673f"];
const TIER_NAME = ["Tier 1", "Tier 2", "Tier 3", "Tier 4", "Tier 5", "Tier 6"];
const REGION_COL = { "Sub-Saharan Africa": "#e5673f", "Europe & Central Asia": "#3f5f8a", "East Asia & Pacific": "#79bf96", "Latin America & Caribbean": "#c4b94f", "Middle East & North Africa": "#a67bc4", "North America": "#56a3c7", "South Asia": "#f0a654" };
const regionCol = (r) => REGION_COL[r] || Object.entries(REGION_COL).find(([k]) => String(r).startsWith(k.split(" ")[0]))?.[1] || "#8a94a8";
const f2 = (v) => (v == null ? "—" : Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fnum = (v) => (v == null ? "—" : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }));
const fpop = (v) => (v == null ? "—" : v >= 1e9 ? `${(v / 1e9).toFixed(2)} bn` : v >= 1e6 ? `${(v / 1e6).toFixed(1)} m` : `${Math.round(v / 1e3)} k`);
const PAL = ["#7cbcbc", "#f0a654", "#5aa05a", "#8f7cc4", "#d27a8c", "#56a3c7", "#c4b94f", "#e5673f", "#3f5f8a", "#79bf96", "#a67b5b", "#9aa5b8"];
const TABS = [["overview", "Overview"], ["about", "About the index"], ["gdp", "Score vs GDP"], ["map", "Global view"], ["time", "Over time"], ["profile", "Country profiles"], ["rank", "Rankings"], ["regions", "Regional analysis"], ["data", "Data"]];

// ── data loading, shared and cached for the session ──
const CACHE = {};
const getJSON = async (url) => { if (CACHE[url]) return CACHE[url]; const p = (async () => { // the app-wide fetch wrapper adds the sign-in token to /api calls
  const r = await fetch(url); const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error || `Could not load (${r.status})`); e.retry = !!j.retry; throw e; } return j; })();
  CACHE[url] = p; p.catch(() => { delete CACHE[url]; }); return p; };
const useLoad = (url) => { const [st, setSt] = useState({ data: null, err: null, retry: false });
  useEffect(() => { if (!url) return; let alive = true, timer; const go = () => getJSON(url).then(d => alive && setSt({ data: d, err: null })).catch(e => { if (!alive) return; setSt({ data: null, err: e.message, retry: e.retry }); if (e.retry) timer = setTimeout(go, 12000); });
    setSt(s => ({ ...s, err: null })); go(); return () => { alive = false; clearTimeout(timer); }; }, [url]); return st; };
const csv = (rows, name) => { const esc = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(["﻿" + rows.map(r => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };

// panel colours derived from the active theme: a soft frame around a light inner card, like a printed report
const frame = () => ({ background: C.scheme === "light" ? "#cfe4e6" : `${C.cyan}22`, borderRadius: 14, padding: 10 });
const inner = () => ({ background: C.scheme === "light" ? "#f4fafa" : C.card, borderRadius: 12, padding: "18px 20px", border: `1px solid ${C.scheme === "light" ? "#e1eeef" : C.border}` });
const Dot = ({ kind, size = 11 }) => { const col = kind === "up" ? C.teal : kind === "down" ? C.red : kind === "mid" ? "#d6a733" : C.dim; return <span aria-hidden="true" style={{ display: "inline-block", width: size, height: size, borderRadius: "50%", background: kind === "old" ? "transparent" : col, border: `2px solid ${col}`, flexShrink: 0 }} />; };
const Spinner = ({ text }) => <div role="status" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "60px 20px", color: C.mid, fontSize: 13, textAlign: "center" }}><span style={{ width: 26, height: 26, border: `3px solid ${C.border}`, borderTopColor: C.gold, borderRadius: "50%", animation: "spin .9s linear infinite" }} />{text}</div>;

export function Insights({ onOpenWorkspace }) {
  const [listV, setListV] = useState(0); const list = useLoad(`/api/insights/indices?l=${listV}`); const ediMeta = useLoad("/api/insights/i/edi/meta");
  const [id, setId] = useState(null); const [mode, setMode] = useState(null); const [note, setNote] = useState("");
  const L = list.data; const mine = (L && L.indices) || []; const canEdit = !!(L && L.canEdit);
  // a composite sent from My tools opens the builder straight away
  useEffect(() => { const take = () => { let dr = null; try { dr = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "null"); sessionStorage.removeItem(DRAFT_KEY); } catch (e) { /* storage blocked */ }
      if (dr) { const { b, skipped } = fromDraft(dr); setMode({ kind: "new", initial: b, data: {}, skipped }); } };
    take(); window.addEventListener("ecoscope-insights-draft", take); return () => window.removeEventListener("ecoscope-insights-draft", take); }, []);
  useEffect(() => { if (!id && L) setId(mine.length ? mine[0].id : "edi"); }, [L, id, mine]);
  const cur = mine.find(x => x.id === id); const ver = cur ? cur.updated_at : "ref";
  const openEdit = async (copy) => { setNote(""); try { const r = await fetch(`/api/insights/indices/${id}`); const j = await r.json(); if (!r.ok) throw new Error(j.error || "Could not open the index.");
      const b = fromSpec(j.spec); if (copy) { b.name = `${j.spec.name} (our version)`; b.short = ""; b.origin = `copy of ${j.spec.short || j.spec.name}`; }
      setMode({ kind: copy ? "new" : "edit", initial: b, data: j.data || {}, copyOf: copy ? j.spec.name : null }); } catch (e) { setNote(e.message); } };
  const del = async () => { if (!cur || !window.confirm(`Delete the index “${cur.name}” for everyone in your organisation? This cannot be undone.`)) return;
    const r = await fetch(`/api/insights/indices/${cur.id}`, { method: "DELETE" }); const j = await r.json().catch(() => ({})); if (!r.ok) return setNote(j.error || "Could not delete."); setId(null); setListV(v => v + 1); };
  const saved = (nid) => { Object.keys(CACHE).forEach(k => { if (k.includes(`/i/${nid}/`)) delete CACHE[k]; }); setMode(null); setId(nid); setListV(v => v + 1); };
  if (mode) return (<div style={{ ...frame() }}><div className="eco-org-sec" style={inner()}>
    <IndexBuilder initial={mode.initial} initialData={mode.data} skipped={mode.skipped} copyOf={mode.copyOf} editingId={mode.kind === "edit" ? id : null} countriesRef={ediMeta.data ? ediMeta.data.countries : []} onCancel={() => setMode(null)} onSaved={saved} />
  </div></div>);
  return (<div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: C.scheme === "light" ? "#ffffff" : C.raised, border: `1px solid ${C.border}`, borderRadius: 12, padding: "10px 14px" }}>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600 }}>Index
        <select value={id || ""} onChange={e => { setId(e.target.value); setNote(""); }} aria-label="Choose an index" style={{ ...sel, marginBottom: 0, width: 340, padding: "6px 10px", fontSize: 13 }}>
          {mine.length > 0 && <optgroup label="Your organisation's indices">{mine.map(x => <option key={x.id} value={x.id}>{x.name}{x.short ? ` (${x.short})` : ""}</option>)}</optgroup>}
          <optgroup label="EcoScope reference"><option value="edi">EcoScope Development Index (EDI)</option></optgroup>
        </select></label>
      {cur && <span style={{ color: C.dim, fontSize: 11 }}>{cur.n_ind} indicators · {cur.n_dim} dimension{cur.n_dim === 1 ? "" : "s"} · changed by {cur.updated_by} on {new Date(cur.updated_at).toLocaleDateString()}</span>}
      <span style={{ flex: 1 }} />
      {canEdit && <>
        {cur && <button onClick={() => openEdit(false)} style={{ ...pill(false), padding: "6px 12px" }}>Edit</button>}
        <button onClick={() => openEdit(true)} disabled={!id} style={{ ...pill(false), padding: "6px 12px" }}>{id === "edi" ? "Make our own version" : "Duplicate"}</button>
        {cur && <button onClick={del} style={{ ...pill(false, C.red), color: C.red, padding: "6px 12px" }}>Delete</button>}
        <button onClick={() => { setNote(""); setMode({ kind: "new", initial: blankBuilder(), data: {} }); }} style={{ background: C.gold, color: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", fontWeight: 700, cursor: "pointer", fontSize: 12 }}>+ New index</button></>}
    </div>
    {note && <div role="alert" style={{ color: C.red, fontSize: 12 }}>{note}</div>}
    {L && !mine.length && <div style={{ background: `${C.teal}12`, border: `1px solid ${C.teal}44`, borderRadius: 10, padding: "10px 14px", fontSize: 13, color: C.text, lineHeight: 1.6 }}>
      <b>Make Insights your own.</b> Build a composite index in <b>My tools</b> (choose variables, open the <b>Composite</b> tab, then <b>Send to Insights</b>){canEdit ? <>, start one here with <b>+ New index</b>, or copy the reference index with <b>Make our own version</b></> : ""}. Every tab below then shows your index for every country, with your own data, weights and countries. Until then you are looking at EcoScope's reference index.</div>}
    {list.err && !list.retry && <div style={{ color: C.red, fontSize: 12 }}>{list.err}</div>}
    {id ? <IndexView key={`${id}:${ver}`} base={`/api/insights/i/${id}`} ver={ver} onOpenWorkspace={onOpenWorkspace} /> : <div style={frame()}><div style={inner()}><Spinner text="Loading your indices…" /></div></div>}
  </div>);
}

function IndexView({ base, ver, onOpenWorkspace }) {
  const v = `?v=${encodeURIComponent(ver)}`;
  const meta = useLoad(`${base}/meta${v}`); const [year, setYear] = useState(null); const [tab, setTab] = useState("overview"); const [country, setCountry] = useState(null); const [regionFilter, setRegionFilter] = useState("");
  const y = year || (meta.data && meta.data.latest); const yr = useLoad(y ? `${base}/year/${y}${v}` : null); const world = useLoad("/geo/world.json");
  const m = meta.data, d = yr.data;
  const byIso = useMemo(() => { const o = {}; if (m && d) d.rows.forEach(r => { const c = m.countries.find(x => x.iso3 === r.iso3); o[r.iso3] = { ...c, ...r }; }); return o; }, [m, d]);
  const openCountry = useCallback((iso) => { setCountry(iso); setTab("profile"); }, []);
  useEffect(() => { if (!country && d) { const gh = d.rows.find(r => r.iso3 === "GHA" && r.score != null); setCountry(gh ? "GHA" : (d.rows.find(r => r.rank === 1) || {}).iso3); } }, [d, country]);
  if (meta.err) return <div style={frame()}><div style={inner()}>{meta.retry ? <Spinner text={<>Computing the index for every country. The first time takes a minute or two while the World Bank data load; this page retries by itself.</>} /> : <div style={{ color: C.red, fontSize: 13 }}>{meta.err}</div>}</div></div>;
  if (!m) return <div style={frame()}><div style={inner()}><Spinner text="Loading the index…" /></div></div>;
  const S = m.short || "Index";
  return (<div>
    <div role="tablist" aria-label="Insights" style={{ display: "flex", flexWrap: "wrap", gap: 0, background: C.scheme === "light" ? "#eef1f4" : C.surface, border: `1px solid ${C.border}`, borderBottom: "none", borderRadius: "10px 10px 0 0", padding: "0 8px", alignItems: "stretch" }}>
      {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} style={{ padding: "10px 14px", border: "none", borderBottom: `3px solid ${tab === k ? C.gold : "transparent"}`, background: "transparent", color: tab === k ? C.text : C.mid, fontWeight: tab === k ? 700 : 500, fontSize: 13, cursor: "pointer", transition: "color .15s,border-color .15s" }}>{k === "overview" ? `${y} ${S}` : l}</button>)}
      <div style={{ flex: 1 }} />
      <label style={{ display: "flex", alignItems: "center", gap: 8, color: C.mid, fontSize: 12 }}>Year
        <select value={y} onChange={e => setYear(+e.target.value)} style={{ ...sel, width: 90, marginBottom: 0, padding: "4px 8px", fontSize: 12 }} aria-label="Year">{[...m.years].reverse().map(v2 => <option key={v2} value={v2}>{v2}</option>)}</select></label>
    </div>
    <div style={{ ...frame(), borderRadius: "0 0 14px 14px" }}>
      <div key={tab} className="eco-org-sec" style={inner()}>
        {d && d.scored === 0 && <div role="status" style={{ background: `${C.gold}18`, border: `1px solid ${C.gold}66`, borderRadius: 8, padding: "10px 14px", fontSize: 13, marginBottom: 14, lineHeight: 1.6 }}>
          <b>No country has enough data for a score in {y}.</b> {m.years.length > 1 ? "Try another year. " : ""}Each indicator needs values for at least two countries, and a country needs enough of the weights covered (see About the index). An editor can lower the minimum data needed, fill more missing years, add countries, or add indicators with wider coverage under <b>Edit</b>.</div>}
        {yr.err ? (yr.retry ? <Spinner text="Computing…" /> : <div style={{ color: C.red, fontSize: 13 }}>{yr.err}</div>) : !d ? <Spinner text={`Loading ${y}…`} /> : <>
          {tab === "overview" && <Overview m={m} d={d} y={y} setYear={setYear} byIso={byIso} onPick={openCountry} />}
          {tab === "about" && <About m={m} d={d} />}
          {tab === "gdp" && <VsGdp m={m} d={d} byIso={byIso} onPick={openCountry} sel={country} />}
          {tab === "map" && <MapTab m={m} world={world.data} byIso={byIso} onPick={openCountry} />}
          {tab === "time" && <Trends m={m} base={base} v={v} byIso={byIso} start={country} />}
          {tab === "profile" && <Profile m={m} d={d} y={y} byIso={byIso} iso={country} setIso={setCountry} />}
          {tab === "rank" && <Rankings m={m} d={d} y={y} byIso={byIso} onPick={openCountry} region={regionFilter} setRegion={setRegionFilter} />}
          {tab === "data" && <DataTab m={m} d={d} y={y} byIso={byIso} onPick={openCountry} />}
          {tab === "regions" && <Regions m={m} d={d} world={world.data} byIso={byIso} onRegion={(r) => { setRegionFilter(r); setTab("rank"); }} onPick={openCountry} />}
        </>}
      </div>
    </div>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "8px 4px", color: C.dim, fontSize: 11, flexWrap: "wrap" }}>
      <span>Data: {m.sources.join("; ")}. GDP and population: World Bank. Computed by EcoScope on {new Date(m.built).toLocaleDateString()}. Map: Natural Earth.</span>
      <span style={{ display: "flex", gap: 8 }}>
        {d && <button onClick={() => csv([["iso3", "country", "region", "income", "year", S, "rank", "tier", ...m.pillars.map(p => p.name), "GDP per capita PPP", "population"], ...d.rows.map(r => { const c = byIso[r.iso3] || {}; return [r.iso3, c.name, c.region, c.income, y, r.score, r.rank, r.tier, ...r.pil, r.gdp, r.pop]; })], `${fileStem(S)}_${y}.csv`)} style={{ ...pill(false), padding: "4px 10px" }}>Download {y} data (CSV)</button>}
        {onOpenWorkspace && <button onClick={onOpenWorkspace} style={{ ...pill(false), padding: "4px 10px" }}>Analyse in My tools →</button>}
      </span>
    </div>
  </div>);
}
const fileStem = (s) => String(s).replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 30) || "index";
const pilCol = (k) => PAL[k % PAL.length];
// formula indices may keep their own units: map a value onto 0-100 for colours and bars
const isStd = (r) => !r || (r[0] === 0 && r[1] === 100);
const pct = (v, r) => (v == null ? null : isStd(r) ? v : r[1] > r[0] ? Math.max(0, Math.min(100, (v - r[0]) / (r[1] - r[0]) * 100)) : 50);
// index of the single indicator of a group that has only one (shown as the group row itself), or -1
const soloInd = (m, cp) => { const ks = m.indicators.map((x, k) => (x.comp === cp.id ? k : -1)).filter(k => k >= 0); return ks.length === 1 && m.indicators[ks[0]].name === cp.name ? ks[0] : -1; };

// ══ Overview: bubbles clustered by tier, sized by population ══
function packBubbles(rows, W, H) {
  const maxPop = Math.max(...rows.map(r => r.pop || 0), 1); const R = (p) => 3 + 34 * Math.sqrt((p || 0) / maxPop);
  const nodes = rows.map((r, i) => ({ id: r.iso3, r: R(r.pop), cx: ((6 - r.tier) + 0.5) / 6 * W, cy: H / 2, x: ((6 - r.tier) + 0.5) / 6 * W + ((i * 37) % 23 - 11), y: H / 2 + ((i * 53) % 41 - 20) }));
  for (let it = 0; it < 220; it++) {
    const a = 0.06 * (1 - it / 260); nodes.forEach(n => { n.x += (n.cx - n.x) * a; n.y += (n.cy - n.y) * a * 0.7; });
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) { const p = nodes[i], q = nodes[j]; let dx = q.x - p.x, dy = q.y - p.y; const dist = Math.hypot(dx, dy) || 0.01, min = p.r + q.r + 1.2;
      if (dist < min) { const push = (min - dist) / dist / 2; dx *= push; dy *= push; p.x -= dx; p.y -= dy; q.x += dx; q.y += dy; } }
    nodes.forEach(n => { n.x = Math.max(n.r, Math.min(W - n.r, n.x)); n.y = Math.max(n.r, Math.min(H - n.r, n.y)); });
  }
  return Object.fromEntries(nodes.map(n => [n.id, n]));
}
function Overview({ m, d, y, setYear, byIso, onPick }) {
  const W = 940, H = 420; const rows = useMemo(() => d.rows.filter(r => r.score != null && r.tier), [d]);
  const pos = useMemo(() => packBubbles(rows, W, H), [rows]); const [hover, setHover] = useState(null);
  const labels = useMemo(() => new Set([...rows].sort((a, b) => (b.pop || 0) - (a.pop || 0)).slice(0, 18).map(r => r.iso3).concat(rows.filter(r => r.rank === 1 || r.iso3 === "GHA").map(r => r.iso3))), [rows]);
  const i = m.years.indexOf(y); const h = hover && byIso[hover];
  return (<div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <div style={{ textAlign: "center", background: C.scheme === "light" ? "#ffffff" : C.raised, borderRadius: 12, padding: "16px 24px" }}>
      <h2 style={{ margin: 0, fontSize: 26, fontWeight: 600 }}>{y} {m.name}</h2>
      <p style={{ color: C.mid, fontSize: 14, lineHeight: 1.6, margin: "10px auto 0", maxWidth: 860 }}><b style={{ color: C.text }}>{d.scored} countries</b> scored{m.pillars.length > 1 ? <> on {m.pillars.length} dimensions ({m.pillars.map(p => p.name).join(", ")})</> : ""}, from {m.indicators.length} indicators over {m.years.length} year{m.years.length === 1 ? "" : "s"}. Compare countries and regions, and see where each country is strong or weak against peers with a similar income.</p>
      {d.world && <div style={{ display: "flex", justifyContent: "center", gap: 28, marginTop: 12, flexWrap: "wrap" }}>{[[`World ${m.short}`, f2(d.world.score)], ...(m.pillars.length > 1 ? m.pillars.map((p, k) => [p.name, f2(d.world.pil[k])]) : [])].map(([l, v]) => <div key={l}><div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{v}</div><div style={{ color: C.dim, fontSize: 11 }}>{l}</div></div>)}</div>}
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "190px 1fr", gap: 14 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14, fontSize: 12 }}>
        <div><div style={{ color: C.mid, marginBottom: 5 }}>Select year</div>
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}><button aria-label="Previous year" disabled={i <= 0} onClick={() => setYear(m.years[i - 1])} style={{ ...pill(false), padding: "3px 8px" }}>‹</button>
            <input type="range" min={0} max={m.years.length - 1} value={i} onChange={e => setYear(m.years[+e.target.value])} aria-label="Year" style={{ flex: 1, accentColor: C.gold }} />
            <button aria-label="Next year" disabled={i >= m.years.length - 1} onClick={() => setYear(m.years[i + 1])} style={{ ...pill(false), padding: "3px 8px" }}>›</button></div>
          <div style={{ fontWeight: 700, fontSize: 18, marginTop: 4 }}>{y}</div></div>
        <div style={{ color: C.dim, lineHeight: 1.5 }}>Bubble size shows population. Hover for details; click a country to open its scorecard.</div>
        <div><div style={{ color: C.mid, marginBottom: 6 }}>Tiers</div>{TIER_NAME.map((t, k) => <div key={t} style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 4 }}><span style={{ width: 13, height: 13, borderRadius: 3, background: TIER_COL[k] }} />{t}<span style={{ color: C.dim, marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>{k === 0 ? `≥ ${f2(m.tiers[0])}` : k === 5 ? `< ${f2(m.tiers[4])}` : `${f2(m.tiers[k])}–${f2(m.tiers[k - 1])}`}</span></div>)}</div>
      </div>
      <div style={{ position: "relative" }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label={`Countries by tier in ${y}`}>
          {[0, 1, 2, 3, 4, 5].map(k => <text key={k} x={(k + 0.5) / 6 * W} y={14} textAnchor="middle" fontSize="11" fill={C.dim}>{TIER_NAME[5 - k]}</text>)}
          {rows.map(r => { const p = pos[r.iso3]; if (!p) return null; const on = hover === r.iso3;
            return <g key={r.iso3} style={{ transform: `translate(${p.x}px,${p.y}px)`, transition: "transform .6s cubic-bezier(.2,.8,.2,1)", cursor: "pointer" }} onMouseEnter={() => setHover(r.iso3)} onMouseLeave={() => setHover(null)} onClick={() => onPick(r.iso3)}>
              <circle r={p.r} fill={TIER_COL[r.tier - 1]} fillOpacity={on ? 0.95 : 0.72} stroke={on ? C.text : TIER_COL[r.tier - 1]} strokeWidth={on ? 2 : 1} />
              {labels.has(r.iso3) && <text textAnchor="middle" dy="0.35em" fontSize={p.r > 18 ? 11 : 9} fill={C.scheme === "light" ? "#1b2433" : "#0b0e14"} style={{ pointerEvents: "none", fontWeight: 600 }}>{(byIso[r.iso3] || {}).name?.split(/[ ,(]/)[0]}</text>}
            </g>; })}
        </svg>
        {h && pos[hover] && <div style={{ position: "absolute", left: `${pos[hover].x / W * 100}%`, top: `${pos[hover].y / H * 100}%`, transform: "translate(-50%, calc(-100% - 14px))", background: C.surface, border: `1px solid ${C.borderHi}`, borderRadius: 8, padding: "8px 12px", fontSize: 12, boxShadow: C.shadow, pointerEvents: "none", whiteSpace: "nowrap", zIndex: 2 }}>
          <div style={{ fontWeight: 700 }}>{h.name}</div><div>{m.short} <b>{f2(h.score)}</b> · rank {h.rank} of {d.scored} · {TIER_NAME[h.tier - 1]}</div><div style={{ color: C.dim }}>{h.region} · population {fpop(h.pop)}</div></div>}
      </div>
    </div>
  </div>);
}

// ══ About ══
const NORM_ABOUT = { pct: "scaled from 0 to 100, using the 2nd and 98th percentiles of all countries and years as the ends, so scores compare across years and one extreme value cannot squash the rest", minmax: "scaled from 0 to 100 between the lowest and highest value of all countries and years", zscore: "standardised over all countries and years and rescaled so that the average is 50 and one standard deviation is 10 (kept between 0 and 100)" };
function About({ m, d }) {
  const mt = m.method; const pc = (x) => `${Math.round(x * 100)}%`; const tw = m.pillars.reduce((a, p) => a + p.weight, 0) || 1;
  return (<div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 22, fontSize: 13, lineHeight: 1.65 }}>
    <div>
      <h2 style={{ fontSize: 20, margin: "0 0 10px" }}>About the {m.name}</h2>
      {m.description && <p style={{ color: C.mid }}>{m.description}</p>}
      {!m.builtin && <p style={{ color: C.dim, fontSize: 12 }}>Built by your organisation{m.origin ? ` (${m.origin})` : ""}. Only members of your organisation can see it.</p>}
      <h3 style={{ fontSize: 14, margin: "14px 0 6px" }}>How scores are made</h3>
      {mt.formula && <div style={{ marginBottom: 10 }}>
        <div style={{ color: C.mid, marginBottom: 6 }}>This index uses its own formula{mt.formulaScale !== "none" ? "; each dimension and the index are then put on a 0–100 scale over all countries and years" : `; results keep the formula's own units (index from ${f2(m.range[0])} to ${f2(m.range[1])})`}:</div>
        <pre style={{ margin: 0, padding: "10px 12px", background: C.scheme === "light" ? "#f2f4f8" : C.surface, border: `1px solid ${C.border}`, borderRadius: 8, fontFamily: C.mono, fontSize: 12, lineHeight: 1.6, whiteSpace: "pre-wrap", color: C.text }}>{mt.formula}</pre>
        <div style={{ color: C.dim, fontSize: 11, marginTop: 4 }}>{m.indicators.map(i => `${i.alias} = ${i.name}`).join(" · ")}</div></div>}
      <ul style={{ color: C.mid, paddingLeft: 18, display: mt.formula ? "none" : "flex", flexDirection: "column", gap: 4 }}>
        <li>Each indicator is {NORM_ABOUT[mt.norm] || NORM_ABOUT.pct}. Where lower is better, the scale is reversed.</li>
        <li>{mt.lookback ? `When a year is missing, the latest value from up to ${mt.lookback} year${mt.lookback === 1 ? "" : "s"} earlier is used and marked as estimated.` : "Only values from the year itself are used; missing years are not filled."}</li>
        <li>{m.components.length > m.indicators.length - 1 && m.pillars.length === 1 ? "The index" : "Groups, dimensions and the index"} {mt.agg === "geometric" ? "use a weighted geometric mean, so a weak area pulls the score down more than a strong one lifts it" : "are weighted averages of the level below"}. A score needs at least {pc(mt.cover.comp)} of the weights for a group, {pc(mt.cover.pillar)} for a dimension and {pc(mt.cover.index)} for the index; otherwise it is left blank.</li>
        <li>Regional and world figures are weighted by population.</li>
        <li>Tiers are the six equal groups of the {m.latest} scores (cut points {m.tiers.map(f2).join(", ")}), kept fixed across years.</li>
        <li>Scorecard dots compare a country with the 15 countries closest to it in GDP per person: a green dot is at least 5 points better than their median, red is 5 points worse, yellow is in between.</li>
      </ul>
      {mt.formula && <ul style={{ color: C.mid, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
        <li>scale() uses the index's scaling ({mt.norm === "zscore" ? "z-score" : mt.norm === "minmax" ? "lowest to highest" : "2nd to 98th percentile"}) over all countries and years. {mt.lookback ? `Missing years take the latest value from up to ${mt.lookback} years earlier (marked as estimated).` : "Missing years are not filled."}</li>
        <li>Regional and world figures are weighted by population. Tiers are the six equal groups of the {m.latest} scores, kept fixed across years.</li>
        <li>Scorecard dots compare a country with the 15 countries closest to it in GDP per person.</li></ul>}
      <p style={{ color: C.dim, marginTop: 10, fontSize: 12 }}>Data: {m.sources.join("; ")}. {m.missing.length ? `Not available at the last update: ${m.missing.join(", ")}.` : "All indicators were available at the last update."} {d.scored} countries have a score in {d.year}.</p>
    </div>
    <div>{m.pillars.map((p, pk) => <div key={p.id} style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 14, borderBottom: `3px solid ${pilCol(pk)}`, paddingBottom: 4, marginBottom: 6 }}><span>{p.name}</span>{m.pillars.length > 1 && !mt.formula && <span style={{ color: C.dim, fontWeight: 500, fontSize: 11 }}>{Math.round(p.weight / tw * 100)}% of the index</span>}{mt.formula && <span style={{ color: C.dim, fontWeight: 500, fontSize: 11 }}>a line of the formula</span>}</div>
      {m.components.filter(c => c.pillar === p.id).map(c => { const inds = m.indicators.filter(i => i.comp === c.id); const solo = inds.length === 1 && inds[0].name === c.name;
        return <div key={c.id} style={{ display: "grid", gridTemplateColumns: solo ? "1fr" : "200px 1fr", gap: 10, padding: "4px 0", borderBottom: `1px dashed ${C.border}` }}>
          {!solo && <div style={{ fontWeight: 600 }}>{c.name}</div>}
          <div style={{ color: C.mid, fontSize: 12 }}>{inds.map(i => <div key={i.code}>{i.name}{i.dir < 0 ? " (lower is better)" : ""}{i.weight !== 1 ? ` · weight ${i.weight}` : ""}<span style={{ color: C.dim }}> · {i.src === "up" ? i.source || "uploaded" : i.src === "wgi" ? "WGI" : "World Bank"}</span></div>)}</div></div>; })}</div>)}</div>
  </div>);
}

// ══ Score vs GDP ══
function VsGdp({ m, d, byIso, onPick, sel: picked }) {
  const pts = d.rows.filter(r => r.score != null && r.gdp).map(r => ({ x: r.gdp, y: r.score, z: r.pop || 1, iso: r.iso3, name: (byIso[r.iso3] || {}).name, region: (byIso[r.iso3] || {}).region }));
  const regions = [...new Set(pts.map(p => p.region))].sort();
  const fit = useMemo(() => { const n = pts.length; if (n < 10) return []; const xs = pts.map(p => Math.log(p.x)), ys = pts.map(p => p.y); const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    const b = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0); const a = my - b * mx; const lo = Math.min(...pts.map(p => p.x)), hi = Math.max(...pts.map(p => p.x));
    return Array.from({ length: 30 }, (_, k) => { const x = lo * Math.pow(hi / lo, k / 29); return { x, y: a + b * Math.log(x) }; }); }, [pts]);
  const tip = ({ active, payload }) => { if (!active || !payload || !payload[0] || !payload[0].payload.iso) return null; const p = payload[0].payload; return <div style={{ background: C.surface, border: `1px solid ${C.borderHi}`, borderRadius: 8, padding: "8px 12px", fontSize: 12 }}><b>{p.name}</b><div>{m.short} {f2(p.y)} · GDP per person ${fnum(p.x)} (PPP)</div><div style={{ color: C.dim }}>{p.region} · population {fpop(p.z)}</div></div>; };
  return (<div>
    <h2 style={{ fontSize: 18, margin: "0 0 4px" }}>{m.short} and GDP per person</h2>
    <p style={{ color: C.mid, fontSize: 12, margin: "0 0 10px" }}>Each dot is a country. Countries above the curve score better than their income predicts; those below score worse. GDP per person is in constant international dollars (PPP), on a log scale.</p>
    <div style={{ height: 470 }}><ResponsiveContainer><ScatterChart margin={{ top: 10, right: 20, bottom: 20, left: 0 }}>
      <CartesianGrid stroke={C.border} strokeDasharray="3 3" />
      <XAxis type="number" dataKey="x" scale="log" domain={[500, 150000]} ticks={[500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]} allowDataOverflow tick={{ fill: C.dim, fontSize: 11 }} tickFormatter={v => `$${v >= 1000 ? `${Math.round(v / 1000)}k` : Math.round(v)}`} name="GDP per person" label={{ value: "GDP per person (PPP, log scale)", position: "insideBottom", offset: -10, fill: C.mid, fontSize: 11 }} />
      <YAxis type="number" dataKey="y" domain={isStd(m.range) ? [0, 100] : ["auto", "auto"]} ticks={isStd(m.range) ? [0, 20, 40, 60, 80, 100] : undefined} allowDataOverflow={isStd(m.range)} width={44} tick={{ fill: C.dim, fontSize: 11 }} name={m.short} />
      <ZAxis type="number" dataKey="z" range={[18, 900]} />
      <Tooltip content={tip} cursor={{ strokeDasharray: "3 3" }} />
      <Legend verticalAlign="top" height={30} wrapperStyle={{ fontSize: 11 }} />
      {regions.map(g => <Scatter key={g} name={g} data={pts.filter(p => p.region === g)} fill={regionCol(g)} fillOpacity={0.7} stroke={regionCol(g)} onClick={(p) => onPick(p.iso)} style={{ cursor: "pointer" }} />)}
      {picked && pts.find(p => p.iso === picked) && <Scatter name={(byIso[picked] || {}).name} data={pts.filter(p => p.iso === picked)} fill="transparent" stroke={C.text} strokeWidth={2.5} legendType="circle" />}
      <Scatter name="Expected for income" data={fit} line={{ stroke: C.mid, strokeDasharray: "5 4", strokeWidth: 1.5 }} shape={() => null} legendType="line" />
    </ScatterChart></ResponsiveContainer></div>
  </div>);
}

// ══ Map ══
const seqCol = (v) => { if (v == null) return null; const t = Math.max(0, Math.min(1, v / 100)); const stops = [[229, 103, 63], [240, 166, 84], [196, 185, 79], [121, 191, 150], [127, 156, 192], [63, 95, 138]]; const x = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i; const c = stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * f)); return `rgb(${c.join(",")})`; };
function WorldMap({ world, fill, onPick, onHover, viewBox, isos, stroke = 0.4, height }) {
  if (!world) return <Spinner text="Loading the map…" />;
  const list = isos ? isos.filter(i => world.c[i]) : Object.keys(world.c);
  return (<svg viewBox={viewBox || `0 0 ${world.w} ${world.h}`} style={{ width: "100%", height: height || "auto", display: "block" }} role="img" aria-label="Map">
    {!isos && <path d={world.sphere} fill={C.scheme === "light" ? "#eaf3f6" : "rgba(255,255,255,.03)"} stroke={C.border} strokeWidth={0.6} />}
    {list.map(iso => { const f = fill(iso); return <path key={iso} d={world.c[iso].d} fill={f || (C.scheme === "light" ? "#d9dee6" : "#2a3242")} stroke={C.scheme === "light" ? "#ffffff" : "#0b0e14"} strokeWidth={stroke} vectorEffect="non-scaling-stroke"
      style={{ cursor: f && onPick ? "pointer" : "default", transition: "fill .3s ease, opacity .15s" }} onMouseEnter={(e) => onHover && onHover(iso, e)} onMouseMove={(e) => onHover && onHover(iso, e)} onMouseLeave={() => onHover && onHover(null)} onClick={() => f && onPick && onPick(iso)} />; })}
  </svg>);
}
function MapTab({ m, world, byIso, onPick }) {
  const [metric, setMetric] = useState("score"); const [tip, setTip] = useState(null); const box = useRef(null);
  const val = (r) => (!r ? null : metric === "score" ? r.score : metric.startsWith("p") ? r.pil[+metric.slice(1)] : metric.startsWith("v") ? r.raw[+metric.slice(1)] : r.comp[+metric.slice(1)]);
  const vr = useMemo(() => { if (!metric.startsWith("v")) return null; const k = +metric.slice(1); const vs = Object.values(byIso).map(r => r.raw && r.raw[k]).filter(v => v != null); return vs.length ? [Math.min(...vs), Math.max(...vs)] : null; }, [metric, byIso]);
  const toPct = (v) => (metric.startsWith("p") ? pct(v, m.pilRange && m.pilRange[+metric.slice(1)]) : metric.startsWith("v") ? (vr && vr[1] > vr[0] ? ((m.indicators[+metric.slice(1)].dir < 0 ? vr[1] - v : v - vr[0]) / (vr[1] - vr[0])) * 100 : 50) : v);
  const fill = (iso) => { const r = byIso[iso]; const v = val(r); if (v == null) return null; return metric === "score" ? TIER_COL[r.tier - 1] : seqCol(toPct(v)); };
  const hover = (iso, e) => { if (!iso || !byIso[iso]) return setTip(null); const b = box.current.getBoundingClientRect(); setTip({ iso, x: e.clientX - b.left, y: e.clientY - b.top }); };
  const t = tip && byIso[tip.iso]; const label = metric === "score" ? m.short : metric.startsWith("p") ? m.pillars[+metric.slice(1)].name : metric.startsWith("v") ? m.indicators[+metric.slice(1)].name : m.components[+metric.slice(1)].name;
  return (<div>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>Global view: {label}</h2>
      <select value={metric} onChange={e => setMetric(e.target.value)} aria-label="Measure" style={{ ...sel, width: 300, marginBottom: 0, fontSize: 12 }}>
        <option value="score">{m.name} (by tier)</option>
        {m.pillars.length > 1 && <optgroup label="Dimensions">{m.pillars.map((p, k) => <option key={p.id} value={`p${k}`}>{p.name}</option>)}</optgroup>}
        {m.components.length > 0 && <optgroup label="Groups">{m.components.map((c, k) => <option key={c.id} value={`c${k}`}>{c.name}</option>)}</optgroup>}
        <optgroup label="Variables (actual values)">{m.indicators.map((c, k) => <option key={c.code} value={`v${k}`}>{c.name}</option>)}</optgroup>
      </select>
    </div>
    <div ref={box} style={{ position: "relative" }}>
      <WorldMap world={world} fill={fill} onPick={onPick} onHover={hover} />
      {t && <div style={{ position: "absolute", left: tip.x + 14, top: tip.y + 10, background: C.surface, border: `1px solid ${C.borderHi}`, borderRadius: 8, padding: "8px 12px", fontSize: 12, boxShadow: C.shadow, pointerEvents: "none", whiteSpace: "nowrap" }}>
        <b>{t.name}</b><div>{label}: <b>{metric.startsWith("v") ? fnum(val(t)) : f2(val(t))}</b>{metric === "score" && t.rank ? ` · rank ${t.rank} · ${TIER_NAME[t.tier - 1]}` : ""}</div></div>}
    </div>
    <div style={{ display: "flex", gap: 14, justifyContent: "center", marginTop: 8, fontSize: 11, color: C.mid, flexWrap: "wrap" }}>
      {metric === "score" ? TIER_NAME.map((n, k) => <span key={n} style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: TIER_COL[k] }} />{n}</span>)
        : <span style={{ display: "flex", alignItems: "center", gap: 8 }}>{metric.startsWith("v") ? "Worst" : "Low"}<span style={{ width: 220, height: 10, borderRadius: 5, background: `linear-gradient(90deg, ${[0, 20, 40, 60, 80, 100].map(seqCol).join(",")})` }} />{metric.startsWith("v") ? "Best" : "High"}</span>}
      <span style={{ display: "flex", alignItems: "center", gap: 5 }}><span style={{ width: 12, height: 12, borderRadius: 3, background: C.scheme === "light" ? "#d9dee6" : "#2a3242" }} />No data</span>
    </div>
  </div>);
}

// ══ Over time ══
function Trends({ m, base, v, byIso, start }) {
  const ser = useLoad(`${base}/series${v}`); const [picked, setPicked] = useState(() => [...new Set([start, "GHA", "NGA", "KEN", "ZAF"].filter(x => x && m.countries.some(c => c.iso3 === x)))].slice(0, 4)); const [measure, setMeasure] = useState(1); const [q, setQ] = useState("");
  useEffect(() => { if (start) setPicked(p => (p.includes(start) ? p : [start, ...p].slice(0, 6))); }, [start]);
  if (ser.err) return ser.retry ? <Spinner text="Preparing the data…" /> : <div style={{ color: C.red }}>{ser.err}</div>; if (!ser.data) return <Spinner text="Loading trends…" />;
  const S = ser.data.series; const cols = ["#3f5f8a", "#e5673f", "#79bf96", "#c4b94f", "#a67bc4", "#56a3c7"];
  const data = m.years.map(y => { const o = { year: y }; picked.forEach(iso => { const row = (S[iso] || []).find(a => a[0] === y); o[iso] = row ? row[measure] : null; }); if (measure === 1) { const w = ser.data.world.find(a => a[0] === y); o.WORLD = w ? w[1] : null; } return o; });
  const opts = m.countries.filter(c => S[c.iso3] && !picked.includes(c.iso3) && (!q || c.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 8);
  return (<div>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
      <h2 style={{ fontSize: 18, margin: 0 }}>Over time</h2>
      <div style={{ display: "flex", gap: 6 }}>{[[1, m.short], ...(m.pillars.length > 1 ? m.pillars.map((p, k) => [k + 2, p.name]) : [])].map(([k, l]) => <button key={k} onClick={() => setMeasure(k)} aria-pressed={measure === k} style={{ ...pill(measure === k), padding: "5px 10px" }}>{l}</button>)}</div>
    </div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
      {picked.map((iso, k) => <span key={iso} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 6px 4px 10px", borderRadius: 14, border: `1px solid ${cols[k]}`, fontSize: 12 }}><span style={{ width: 9, height: 9, borderRadius: "50%", background: cols[k] }} />{(byIso[iso] || m.countries.find(c => c.iso3 === iso) || {}).name}
        <button aria-label="Remove" onClick={() => setPicked(p => p.filter(x => x !== iso))} style={{ border: "none", background: "none", color: C.dim, cursor: "pointer", fontSize: 13 }}>×</button></span>)}
      {picked.length < 6 && <div style={{ position: "relative" }}><input value={q} onChange={e => setQ(e.target.value)} placeholder="+ Add a country" aria-label="Add a country" style={{ ...inp, width: 180, marginBottom: 0, padding: "5px 10px", fontSize: 12 }} />
        {q && <div style={{ position: "absolute", top: "100%", left: 0, zIndex: 5, background: C.surface, border: `1px solid ${C.borderHi}`, borderRadius: 6, boxShadow: C.shadow, minWidth: 200 }}>{opts.map(c => <button key={c.iso3} onClick={() => { setPicked(p => [...p, c.iso3]); setQ(""); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "6px 10px", border: "none", background: "none", color: C.text, fontSize: 12, cursor: "pointer" }}>{c.name}</button>)}{!opts.length && <div style={{ padding: "6px 10px", color: C.dim, fontSize: 12 }}>No match</div>}</div>}</div>}
    </div>
    <div style={{ height: 400 }}><ResponsiveContainer><LineChart data={data} margin={{ top: 10, right: 20, bottom: 0, left: -10 }}>
      <CartesianGrid stroke={C.border} strokeDasharray="3 3" /><XAxis dataKey="year" tick={{ fill: C.dim, fontSize: 11 }} /><YAxis domain={["auto", "auto"]} tick={{ fill: C.dim, fontSize: 11 }} />
      <Tooltip contentStyle={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 6, fontSize: 12 }} formatter={(v, k) => [f2(v), k === "WORLD" ? "World" : (byIso[k] || {}).name || k]} />
      {picked.map((iso, k) => <Line key={iso} dataKey={iso} stroke={cols[k]} strokeWidth={2.4} dot={{ r: 2.5 }} connectNulls isAnimationActive />)}
      {measure === 1 && <Line dataKey="WORLD" stroke={C.mid} strokeDasharray="5 4" strokeWidth={1.5} dot={false} name="World" />}
    </LineChart></ResponsiveContainer></div>
    <div style={{ color: C.dim, fontSize: 11 }}>{measure === 1 ? "Dashed line: world average, weighted by population." : ""}</div>
  </div>);
}

// ══ Country profiles: scorecard ══
function Profile({ m, d, y, byIso, iso, setIso }) {
  const c = byIso[iso]; const [q, setQ] = useState("");
  const peers = useMemo(() => { if (!c || !c.gdp) return []; return d.rows.filter(r => r.iso3 !== iso && r.gdp && r.score != null).sort((a, b) => Math.abs(Math.log(a.gdp) - Math.log(c.gdp)) - Math.abs(Math.log(b.gdp) - Math.log(c.gdp))).slice(0, 15); }, [d, iso, c]);
  const med = (vals) => { const v = vals.filter(x => x != null).sort((a, b) => a - b); if (!v.length) return null; const k = Math.floor(v.length / 2); return v.length % 2 ? v[k] : (v[k - 1] + v[k]) / 2; };
  const kind = (mine, get) => { if (mine == null || !peers.length) return "none"; const p = med(peers.map(get)); if (p == null) return "none"; return mine - p >= 5 ? "up" : mine - p <= -5 ? "down" : "mid"; };
  const gdpRank = useMemo(() => { const v = d.rows.filter(r => r.gdp).sort((a, b) => b.gdp - a.gdp); return { r: v.findIndex(r => r.iso3 === iso) + 1, n: v.length }; }, [d, iso]);
  const opts = m.countries.filter(x => byIso[x.iso3] && (!q || x.name.toLowerCase().includes(q.toLowerCase())));
  if (!c) return <div style={{ color: C.mid }}>Choose a country.</div>;
  return (<div>
    <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto auto", gap: "6px 28px", alignItems: "center", marginBottom: 18 }}>
      <div style={{ fontSize: 22, fontWeight: 700, color: c.tier ? TIER_COL[c.tier - 1] : C.text, gridRow: "span 2" }}>{c.name}<div style={{ fontSize: 12, color: C.dim, fontWeight: 400 }}>{c.region} · {c.income}</div></div>
      <div style={{ fontWeight: 600, fontSize: 15 }}>{m.name}</div><div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{f2(c.score)}{isStd(m.range) ? " / 100" : ""}</div><div style={{ fontSize: 20, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{c.rank ? `${c.rank} / ${d.scored}` : "—"}</div>
      <div style={{ gridRow: "span 2", display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
        {c.tier && <div title={TIER_NAME[c.tier - 1]} style={{ width: 54, height: 54, borderRadius: "50%", background: TIER_COL[c.tier - 1], display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontWeight: 800, fontSize: 13 }}>T{c.tier}</div>}
        <div style={{ position: "relative" }}><select value={iso} onChange={e => setIso(e.target.value)} aria-label="Select country" style={{ ...sel, width: 200, marginBottom: 0, padding: "4px 8px", fontSize: 12 }}>{opts.map(x => <option key={x.iso3} value={x.iso3}>{x.name}</option>)}</select></div>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter the list" aria-label="Filter countries" style={{ ...inp, width: 200, marginBottom: 0, padding: "3px 8px", fontSize: 11 }} />
      </div>
      <div style={{ fontWeight: 600, fontSize: 15 }}>GDP per person (PPP)</div><div style={{ fontSize: 20, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{c.gdp ? `$${fnum(c.gdp)}` : "—"}</div><div style={{ fontSize: 20, fontWeight: 600 }}>{gdpRank.r ? `${gdpRank.r} / ${gdpRank.n}` : "—"}</div>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(3, m.pillars.length)}, minmax(0, 1fr))`, gap: 26 }}>
      {m.pillars.map((p, pk) => <div key={p.id}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 58px 40px 18px", gap: 8, alignItems: "end", fontSize: 11, color: C.dim }}><span /><span style={{ textAlign: "right" }}>Score</span><span style={{ textAlign: "right" }}>Rank</span><span /></div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 58px 40px 18px", gap: 8, alignItems: "center", padding: "6px 4px", borderBottom: `3px solid ${pilCol(pk)}`, fontWeight: 700, fontSize: 14 }}>
          <span>{p.name}</span><span style={{ textAlign: "right" }}>{f2(c.pil[pk])}</span><span style={{ textAlign: "right" }}>{c.pilRank[pk] || "—"}</span><Dot kind={kind(c.pil[pk], r => r.pil[pk])} size={15} /></div>
        {m.components.map((cp, ck) => cp.pillar !== p.id ? null : <div key={cp.id} style={{ marginTop: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 58px 40px 18px", gap: 8, alignItems: "center", padding: "4px", fontWeight: 600, fontSize: 13 }}>
            <span title={(() => { const k = soloInd(m, cp); return k >= 0 ? `${m.indicators[k].name}: ${c.raw[k] == null ? "no data" : fnum(c.raw[k])}${c.est[k] ? ` (from ${c.est[k]})` : ""}` : undefined; })()}>{cp.name}</span><span style={{ textAlign: "right" }}>{f2(c.comp[ck])}</span><span style={{ textAlign: "right" }}>{c.compRank[ck] || "—"}</span><Dot kind={(() => { const k = soloInd(m, cp); return c.comp[ck] == null ? "none" : k >= 0 && c.est[k] ? "old" : kind(c.comp[ck], r => r.comp[ck]); })()} size={13} /></div>
          {m.indicators.map((ind, ik) => ind.comp !== cp.id || (ind.name === cp.name && m.indicators.filter(x => x.comp === cp.id).length === 1) ? null : <div key={ind.code} className="eco-org-row" title={`${ind.name}: ${c.raw[ik] == null ? "no data" : fnum(c.raw[ik])}${c.est[ik] ? ` (from ${c.est[ik]})` : ""}`}
            style={{ display: "grid", gridTemplateColumns: "1fr 58px 40px 18px", gap: 8, alignItems: "center", padding: "3px 4px", fontSize: 12, color: C.mid, borderRadius: 4 }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ind.name.replace(/ \(.*\)$/, "")}</span><span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{f2(c.isc[ik])}</span><span style={{ textAlign: "right" }}>{c.indRank[ik] || "—"}</span>
            <Dot kind={c.isc[ik] == null ? "none" : c.est[ik] ? "old" : kind(c.isc[ik], r => r.isc[ik])} size={9} /></div>)}
        </div>)}
      </div>)}
    </div>
    {m.method.formula && <div style={{ marginTop: 18 }}>
      <div style={{ fontWeight: 700, fontSize: 14, borderBottom: `3px solid ${C.border}`, paddingBottom: 4, marginBottom: 4 }}>Variables in the formula</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", columnGap: 26 }}>{m.indicators.map((ind, ik) => <div key={ind.code} className="eco-org-row" style={{ display: "grid", gridTemplateColumns: "1fr 90px 40px 18px", gap: 8, alignItems: "center", padding: "4px", fontSize: 12, color: C.mid, borderBottom: `1px dashed ${C.border}` }}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={ind.name}><code style={{ fontFamily: C.mono, color: C.purple, fontSize: 11 }}>{ind.alias}</code> {ind.name}</span><span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", color: C.text }}>{fnum(c.raw[ik])}</span><span style={{ textAlign: "right" }}>{c.indRank[ik] || "—"}</span>
        <Dot kind={c.raw[ik] == null ? "none" : c.est[ik] ? "old" : kind(c.isc[ik], r => r.isc[ik])} size={9} /></div>)}</div>
      <div style={{ color: C.dim, fontSize: 11, marginTop: 4 }}>Actual values in {y}; rank among all countries, best first (taking “lower is better” into account).</div></div>}
    <div style={{ display: "flex", gap: 18, flexWrap: "wrap", marginTop: 18, paddingTop: 10, borderTop: `1px solid ${C.border}`, fontSize: 11, color: C.mid, alignItems: "center" }}>
      <span style={{ display: "flex", gap: 6, alignItems: "center" }}><Dot kind="up" /> Strength against 15 income peers</span><span style={{ display: "flex", gap: 6, alignItems: "center" }}><Dot kind="mid" /> Similar to peers</span>
      <span style={{ display: "flex", gap: 6, alignItems: "center" }}><Dot kind="down" /> Weakness against peers</span><span style={{ display: "flex", gap: 6, alignItems: "center" }}><Dot kind="old" /> Estimated from an earlier year</span>
      <span style={{ flex: 1 }} />
      <span>Peers: {peers.map(r => (byIso[r.iso3] || {}).name).slice(0, 6).join(", ")}{peers.length > 6 ? "…" : ""}</span>
      <button onClick={() => csv([["Level", "Name", "Score", "Rank", "Value", "Year of value"], ["Index", m.short, c.score, c.rank, "", y], ...m.pillars.flatMap((p, pk) => [["Pillar", p.name, c.pil[pk], c.pilRank[pk], "", y], ...m.components.flatMap((cp, ck) => cp.pillar !== p.id ? [] : [["Component", cp.name, c.comp[ck], c.compRank[ck], "", y], ...m.indicators.flatMap((ind, ik) => ind.comp !== cp.id ? [] : [["Indicator", ind.name, c.isc[ik], c.indRank[ik], c.raw[ik], c.est[ik] || y]])])])], `${fileStem(m.short)}_${c.iso3}_${y}.csv`)} style={{ ...pill(false), padding: "4px 10px" }}>Download scorecard (CSV)</button>
    </div>
  </div>);
}

// ══ Rankings ══
function Rankings({ m, d, y, byIso, onPick, region, setRegion }) {
  const [sort, setSort] = useState(["rank", 1]); const [q, setQ] = useState(""); const [income, setIncome] = useState("");
  const incomes = [...new Set(m.countries.map(c => c.income).filter(Boolean))];
  const val = (r, k) => (k === "rank" ? r.rank ?? 1e9 : k === "name" ? (byIso[r.iso3] || {}).name : k === "score" ? r.score : k === "gdp" ? r.gdp : r.pil[+k.slice(1)]);
  const rows = d.rows.filter(r => { const c = byIso[r.iso3] || {}; return (!region || c.region === region) && (!income || c.income === income) && (!q || (c.name || "").toLowerCase().includes(q.toLowerCase())); })
    .sort((a, b) => { const A = val(a, sort[0]), B = val(b, sort[0]); if (A == null) return 1; if (B == null) return -1; return (typeof A === "string" ? A.localeCompare(B) : A - B) * sort[1]; });
  const H = ({ k, l, right }) => <th scope="col" aria-sort={sort[0] === k ? (sort[1] > 0 ? "ascending" : "descending") : "none"} style={{ textAlign: right ? "right" : "left", padding: "8px 10px", fontSize: 11, color: C.mid, borderBottom: `2px solid ${C.border}`, cursor: "pointer", whiteSpace: "nowrap", position: "sticky", top: 0, background: C.scheme === "light" ? "#f4fafa" : C.card }} onClick={() => setSort(s => [k, s[0] === k ? -s[1] : (k === "name" || k === "rank" ? 1 : -1)])}>{l}{sort[0] === k ? (sort[1] > 0 ? " ▲" : " ▼") : ""}</th>;
  return (<div>
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
      <h2 style={{ fontSize: 18, margin: "0 auto 0 0" }}>Rankings {y}</h2>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a country" aria-label="Search" style={{ ...inp, width: 180, marginBottom: 0, padding: "6px 10px", fontSize: 12 }} />
      <select value={region} onChange={e => setRegion(e.target.value)} aria-label="Region" style={{ ...sel, width: 220, marginBottom: 0, fontSize: 12, padding: "6px 8px" }}><option value="">All regions</option>{m.regions.map(r => <option key={r}>{r}</option>)}</select>
      <select value={income} onChange={e => setIncome(e.target.value)} aria-label="Income group" style={{ ...sel, width: 180, marginBottom: 0, fontSize: 12, padding: "6px 8px" }}><option value="">All income groups</option>{incomes.map(r => <option key={r}>{r}</option>)}</select>
      <button onClick={() => csv([["Rank", "Country", "Region", "Income", m.short, ...m.pillars.map(p => p.name), "Tier", "GDP per person PPP"], ...rows.map(r => { const c = byIso[r.iso3] || {}; return [r.rank, c.name, c.region, c.income, r.score, ...r.pil, r.tier, r.gdp]; })], `${fileStem(m.short)}_rankings_${y}.csv`)} style={{ ...pill(false), padding: "6px 10px" }}>CSV</button>
    </div>
    <div style={{ maxHeight: 560, overflow: "auto", border: `1px solid ${C.border}`, borderRadius: 8 }}>
      <table style={{ width: "100%", fontSize: 12 }}>
        <thead><tr><H k="rank" l="Rank" /><H k="name" l="Country" /><H k="score" l={m.short} right />{m.pillars.length > 1 && m.pillars.slice(0, 6).map((p, k) => <H key={p.id} k={`p${k}`} l={p.name} right />)}<H k="gdp" l="GDP per person" right /></tr></thead>
        <tbody>{rows.map(r => { const c = byIso[r.iso3] || {}; return (<tr key={r.iso3} onClick={() => onPick(r.iso3)} style={{ cursor: "pointer", borderBottom: `1px solid ${C.border}` }}>
          <td style={{ padding: "6px 10px", color: C.mid }}>{r.rank || "—"}</td>
          <td style={{ padding: "6px 10px" }}><span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span style={{ width: 10, height: 10, borderRadius: 2, background: r.tier ? TIER_COL[r.tier - 1] : C.border }} /><b style={{ fontWeight: 600 }}>{c.name}</b><span style={{ color: C.dim, fontSize: 11 }}>{c.region}</span></span></td>
          <td style={{ padding: "6px 10px", textAlign: "right", fontWeight: 700 }}>{f2(r.score)}</td>
          {m.pillars.length > 1 && r.pil.slice(0, 6).map((v, k) => { const q = pct(v, m.pilRange && m.pilRange[k]); return <td key={k} style={{ padding: "6px 10px", textAlign: "right" }}><span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 40, height: 5, borderRadius: 3, background: C.border, overflow: "hidden" }}><span style={{ display: "block", width: `${q || 0}%`, height: "100%", background: seqCol(q) || "transparent" }} /></span>{f2(v)}</span></td>; })}
          <td style={{ padding: "6px 10px", textAlign: "right", color: C.mid }}>{r.gdp ? `$${fnum(r.gdp)}` : "—"}</td></tr>); })}</tbody>
      </table>
    </div>
    <div style={{ color: C.dim, fontSize: 11, marginTop: 6 }}>{rows.length} countries. Click a row for the scorecard; click a heading to sort.</div>
  </div>);
}

// ══ Regional analysis ══
function Regions({ m, d, world, byIso, onRegion, onPick }) {
  const W = d.world ? d.world.score : null; const [hover, setHover] = useState(null);
  const box = (isos) => { if (!world) return null; const bs = isos.map(i => world.c[i]).filter(Boolean).map(c => c.b); const small = bs.filter(b => b[1][0] - b[0][0] < 220); const use = small.length ? small : bs; if (!use.length) return null;
    const x0 = Math.min(...use.map(b => b[0][0])), y0 = Math.min(...use.map(b => b[0][1])), x1 = Math.max(...use.map(b => b[1][0])), y1 = Math.max(...use.map(b => b[1][1])); const pad = 6; const w = x1 - x0 + pad * 2, h = y1 - y0 + pad * 2, s = Math.max(w, h);
    return `${x0 - pad - (s - w) / 2} ${y0 - pad - (s - h) / 2} ${s} ${s}`; };
  return (<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: 16 }}>
    {m.regions.map(g => { const a = d.regions[g]; const isos = m.countries.filter(c => c.region === g).map(c => c.iso3);
      return (<div key={g} className="eco-org-lift" style={{ background: C.scheme === "light" ? "#ffffff" : C.raised, borderRadius: 14, padding: 14, display: "flex", flexDirection: "column", gap: 8, border: `1px solid ${C.border}` }}>
        <button onClick={() => onRegion(g)} style={{ border: "none", background: "none", color: C.text, fontSize: 14, textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer", textAlign: "left", padding: 0 }}>{g}</button>
        <div style={{ position: "relative", aspectRatio: "1 / 0.72", borderRadius: "50%/40%", background: C.scheme === "light" ? "#f2f7f8" : "rgba(255,255,255,.03)", overflow: "hidden" }}>
          {world && <WorldMap world={world} isos={isos} viewBox={box(isos)} stroke={0.6} height="100%" fill={(iso) => { const r = byIso[iso]; return r && r.tier ? TIER_COL[r.tier - 1] : null; }} onPick={onPick} onHover={(iso) => setHover(iso && byIso[iso] ? iso : null)} />}
        </div>
        <div style={{ color: C.dim, fontSize: 11, minHeight: 16 }}>{hover && isos.includes(hover) ? `${byIso[hover].name}: ${f2(byIso[hover].score)}` : `${a ? a.n : 0} countries scored`}</div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}><span style={{ color: C.dim, fontSize: 11 }}>Region {m.short}</span><span style={{ fontSize: 26, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{a ? f2(a.score) : "—"}</span></div>
        <div style={{ position: "relative", height: 22, background: C.scheme === "light" ? "#eef1f4" : C.surface, borderRadius: 11, fontSize: 10, color: C.dim }} aria-label={`Region ${a ? f2(a.score) : "no data"} against world ${f2(W)}`}>
          <span style={{ position: "absolute", left: 8, top: 4 }}>{isStd(m.range) ? 0 : f2(m.range[0])}</span><span style={{ position: "absolute", right: 8, top: 4 }}>{isStd(m.range) ? 100 : f2(m.range[1])}</span>
          {W != null && <span style={{ position: "absolute", left: `${pct(W, m.range)}%`, top: -2, bottom: -2, borderLeft: `1.5px dashed ${C.mid}` }} />}
          {a && a.score != null && <span style={{ position: "absolute", left: `${pct(a.score, m.range)}%`, top: -4, bottom: -4, width: 3, marginLeft: -1.5, background: C.text, borderRadius: 2, transition: "left .5s ease" }} />}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: C.dim }}><span>World average {f2(W)} (dashed)</span><span style={{ color: a && W != null ? (a.score >= W ? C.teal : C.red) : C.dim, fontWeight: 600 }}>{a && W != null ? `${a.score >= W ? "+" : ""}${f2(a.score - W)}` : ""}</span></div>
      </div>); })}
  </div>);
}

// ══ Data: every country and every number behind the index for one year ══
function DataTab({ m, d, y, byIso, onPick }) {
  const [q, setQ] = useState(""); const [sort, setSort] = useState(["score", -1]); const [region, setRegion] = useState(""); const [show, setShow] = useState("raw");
  const cols = [{ key: "score", label: m.short, get: r => r.score, kind: "idx" }, { key: "rank", label: "Rank", get: r => r.rank, kind: "rank" }, ...m.pillars.map((p, k) => ({ key: `p${k}`, label: p.name, get: r => r.pil[k], kind: "dim" })),
    ...m.indicators.map((ind, k) => ({ key: `v${k}`, label: m.method.formula ? ind.alias : ind.name.replace(/ \(.*\)$/, ""), title: `${ind.name}${ind.dir < 0 ? " (lower is better)" : ""}`, get: r => (show === "raw" ? r.raw[k] : r.isc[k]), est: r => r.est[k], kind: "var" })),
    { key: "gdp", label: "GDP per person", get: r => r.gdp, kind: "ctx" }, { key: "pop", label: "Population", get: r => r.pop, kind: "ctx" }];
  const val = (r, k) => (k === "name" ? (byIso[r.iso3] || {}).name : (cols.find(c => c.key === k) || { get: () => null }).get(r));
  const rows = d.rows.filter(r => { const c = byIso[r.iso3] || {}; return (!region || c.region === region) && (!q || (c.name || "").toLowerCase().includes(q.toLowerCase())); })
    .sort((a, b) => { const A = val(a, sort[0]), B = val(b, sort[0]); if (A == null && B == null) return 0; if (A == null) return 1; if (B == null) return -1; return (typeof A === "string" ? A.localeCompare(B) : A - B) * sort[1]; });
  const fmt = (v, c) => (v == null ? "—" : c.kind === "rank" ? v : c.key === "pop" ? fpop(v) : c.key === "gdp" ? `$${fnum(v)}` : c.kind === "var" && show === "raw" ? fnum(v) : f2(v));
  const bg = (kind) => (kind === "idx" ? (C.scheme === "light" ? "#fff4e0" : "#3a2f1a") : kind === "dim" ? (C.scheme === "light" ? "#f1ecfb" : "#2a2440") : (C.scheme === "light" ? "#eef1f5" : C.surface));
  const H = (key, label, title, kind) => <th key={key} scope="col" title={title || label} aria-sort={sort[0] === key ? (sort[1] > 0 ? "ascending" : "descending") : "none"} onClick={() => setSort(s => [key, s[0] === key ? -s[1] : (key === "name" || key === "rank" ? 1 : -1)])}
    style={{ position: "sticky", top: 0, left: key === "name" ? 0 : undefined, zIndex: key === "name" ? 3 : 2, background: bg(kind), padding: "8px 10px", textAlign: key === "name" ? "left" : "right", fontSize: 11, cursor: "pointer", whiteSpace: "nowrap", borderBottom: `2px solid ${C.border}`, fontFamily: kind === "var" && m.method.formula ? C.mono : C.font, maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis" }}>{label}{sort[0] === key ? (sort[1] > 0 ? " ▲" : " ▼") : ""}</th>;
  return (<div>
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
      <h2 style={{ fontSize: 18, margin: "0 auto 0 0" }}>All data, {y}</h2>
      <div style={{ display: "flex", gap: 4 }}>{[["raw", "Actual values"], ["score", "Scaled 0–100"]].map(([k, l]) => <button key={k} onClick={() => setShow(k)} aria-pressed={show === k} style={{ ...pill(show === k), padding: "5px 10px" }}>{l}</button>)}</div>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a country" aria-label="Search" style={{ ...inp, width: 170, marginBottom: 0, padding: "6px 10px", fontSize: 12 }} />
      <select value={region} onChange={e => setRegion(e.target.value)} aria-label="Region" style={{ ...sel, width: 200, marginBottom: 0, fontSize: 12, padding: "6px 8px" }}><option value="">All regions</option>{m.regions.map(r => <option key={r}>{r}</option>)}</select>
      <button onClick={() => csv([["iso3", "country", "region", ...cols.map(c => (c.kind === "var" ? `${c.title} [${show === "raw" ? "value" : "scaled"}]` : c.label)), ...m.indicators.map(i => `${i.name} [year of value]`)], ...rows.map(r => { const c = byIso[r.iso3] || {}; return [r.iso3, c.name, c.region, ...cols.map(cc => cc.get(r)), ...r.est.map(e => e || y)]; })], `${fileStem(m.short)}_data_${y}.csv`)} style={{ ...pill(false), padding: "6px 10px" }}>CSV</button>
    </div>
    <div style={{ maxHeight: 600, overflow: "auto", border: `1px solid ${C.border}`, borderRadius: 8 }}>
      <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 12, minWidth: "100%" }}>
        <thead><tr>{H("name", "Country")}{cols.map(c => H(c.key, c.label, c.title, c.kind))}</tr></thead>
        <tbody>{rows.map(r => { const c = byIso[r.iso3] || {}; return <tr key={r.iso3} className="eco-org-row" onClick={() => onPick(r.iso3)} style={{ cursor: "pointer" }}>
          <td style={{ position: "sticky", left: 0, zIndex: 1, background: C.scheme === "light" ? "#ffffff" : C.card, padding: "6px 10px", whiteSpace: "nowrap", borderBottom: `1px solid ${C.border}` }}><span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: r.tier ? TIER_COL[r.tier - 1] : C.border, marginRight: 7 }} /><b style={{ fontWeight: 600 }}>{c.name}</b></td>
          {cols.map(cc => { const v = cc.get(r); const est = cc.est && cc.est(r); return <td key={cc.key} title={est ? `value from ${est}` : undefined} style={{ padding: "6px 10px", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums", borderBottom: `1px solid ${C.border}`, color: est ? C.dim : cc.kind === "idx" ? C.text : C.mid, fontStyle: est ? "italic" : "normal", fontWeight: cc.kind === "idx" ? 700 : 400 }}>{fmt(v, cc)}</td>; })}
        </tr>; })}</tbody>
      </table>
    </div>
    <div style={{ color: C.dim, fontSize: 11, marginTop: 6 }}>{rows.length} countries. Grey italic values are carried forward from an earlier year. Click a heading to sort, a row for the scorecard.</div>
  </div>);
}
