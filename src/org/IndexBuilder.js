// org/IndexBuilder.js — build or change an organisation's own composite index for Insights.
// Indicators can come from: World Bank indicators (computed on the server for every country), the Worldwide Governance
// Indicators, other EcoScope sources that work country by country (fetched here for the chosen countries and stored with
// the index), and the organisation's own CSV files. A draft can arrive from My tools → Composite → "Send to Insights".
import { useEffect, useMemo, useRef, useState } from "react";
import { C, COUNTRIES } from "../core/theme";
import { ALL_SRCS_MAP, fetchData } from "../core/fetch";
import { inp, pill, sel } from "../ui/login";

const WB_LIKE = ["worldbank", "bog", "bis", "unctad", "wbpov", "ilo", "unesco", "environment"];
const BY_COUNTRY = ["imf", "who", "dhs", "unicefdw", "uisapi", "ilostat", "unhcr", "owid", "nasapower", "sdgapi", "comtrade"];
const WGI_LIST = [["VA", "Voice and accountability"], ["PV", "Political stability and absence of violence"], ["GE", "Government effectiveness"], ["RQ", "Regulatory quality"], ["RL", "Rule of law"], ["CC", "Control of corruption"]];
const safeCode = (s) => String(s).replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 60);
// formula names for variables (same rules as formula.js on the server)
const FN_LIST = [["scale(x)", "0-100 over all countries and years; scale(x, lower) when lower is better"], ["rank(x)", "percentile rank among countries in the same year (0-100)"], ["zscore(x)", "standard score among countries in the same year"], ["minmax(x)", "0-100 among countries in the same year"],
  ["mean(a, b, …)", "average, skipping missing values"], ["wmean(a, 2, b, 1)", "weighted average: value, weight, value, weight…"], ["geomean(a, b, …)", "geometric mean (positive values)"], ["sum / min / max / count", "of any number of values"],
  ["growth(x)", "% change on the year before"], ["lag(x, 1)", "value 1 year earlier"], ["log(x) / log10(x) / sqrt(x) / abs(x) / exp(x)", "maths"], ["pow(a, b) / a ^ b", "power"], ["round(x, 1) / clamp(x, 0, 100)", "rounding and limits"], ["fill(x, 0)", "use 0 (or another value) when x is missing"], ["if(x > 50, a, b)", "choose; tests: > < >= <= == != and or not"]];
const RESERVED = new Set(["scale", "rank", "zscore", "minmax", "lag", "growth", "mean", "sum", "min", "max", "count", "geomean", "wmean", "abs", "sqrt", "log", "log10", "exp", "pow", "round", "clamp", "fill", "if", "lower", "higher", "and", "or", "not", "index"]);
const ALIAS_RE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const autoAlias = (name, taken) => { let a = String(name || "x").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").split("_").filter(Boolean).slice(0, 3).join("_") || "x";
  if (/^[0-9]/.test(a)) a = `v_${a}`; if (RESERVED.has(a)) a = `${a}_v`; a = a.slice(0, 32); let b = a, k = 2; while (taken.has(b)) b = `${a}_${k++}`; return b; };
export const aliasesOf = (items) => { const taken = new Set(); return items.map(it => { const a = it.alias && ALIAS_RE.test(it.alias) && !RESERVED.has(it.alias.toLowerCase()) && !taken.has(it.alias) ? it.alias : autoAlias(it.name, taken); taken.add(a); return a; }); };
const NORM_TXT = { pct: "Min-max 0-100, ends at the 2nd and 98th percentile of all countries and years (recommended: one extreme country cannot squash everyone else)", minmax: "Min-max 0-100, ends at the lowest and highest value of all countries and years", zscore: "Z-score, rescaled so the average is 50 and one standard deviation is 10 (kept between 0 and 100)" };
const AGG_TXT = { mean: "Weighted average: strengths can make up for weaknesses", geometric: "Weighted geometric mean: a weak area pulls the score down more (less substitution)" };

// how a workspace variable can be used: on the server (World Bank), fetched here country by country, or not at all
export function resolveVar(sourceId, varCode) {
  if (sourceId === "__imported__") return { kind: "none", why: "a file imported in My tools; upload the same file here with Upload data (CSV)" };
  const src = ALL_SRCS_MAP[sourceId]; if (!src) return { kind: "none", why: "unknown source" }; const vd = (src.vars || []).find(v => v.code === varCode); if (!vd) return { kind: "none", why: "unknown variable" };
  if (src.countryFixed) return { kind: "none", why: `${src.short || src.name} covers one country only` };
  const api = vd.api || sourceId;
  if (api === "worldbank" || (!vd.api && WB_LIKE.includes(sourceId))) return { kind: "wb", code: vd.wbCode || vd.code, name: vd.name, source: "World Bank Open Data" };
  if (BY_COUNTRY.includes(api) || (!vd.api && ["imf", "who"].includes(sourceId))) return { kind: "fetch", code: safeCode(`${sourceId}:${vd.code}`), name: vd.name, source: src.name, from: { sourceId, varCode: vd.code } };
  return { kind: "none", why: `${src.short || src.name} is not organised by country` };
}
// everything that can go into an index, for the search box
const CATALOGUE = (() => { const out = [], seen = new Set();
  WGI_LIST.forEach(([k, n]) => { out.push({ key: `wgi:${k}`, code: `WGI:${k}`, name: `${n} (WGI)`, src: "wgi", source: "Worldwide Governance Indicators", cat: "Governance" }); seen.add(`WGI:${k}`); });
  Object.values(ALL_SRCS_MAP).forEach(s => (s.vars || []).forEach(v => { const r = resolveVar(s.id, v.code); if (r.kind === "none") return; const code = r.code; if (seen.has(code)) return; seen.add(code);
    out.push({ key: `${s.id}:${v.code}`, code, name: v.name, src: r.kind === "wb" ? "wb" : "up", source: r.source, cat: v.cat || "", from: r.from || null, fetch: r.kind === "fetch" }); }));
  return out; })();

// ── conversions between the builder's shape (dimensions → indicators with an optional group) and the server's (dimensions → components → indicators) ──
export function fromSpec(spec) {
  return { name: spec.name || "", short: spec.short || "", description: spec.description || "", norm: spec.norm || "pct", agg: spec.agg || "mean", lookback: spec.lookback == null ? 5 : spec.lookback,
    cover: { comp: 0.5, pillar: 0.66, index: 0.66, ...(spec.cover || {}) }, y0: spec.y0 || 2010, y1: spec.y1 || new Date().getFullYear() - 1, countries: Array.isArray(spec.countries) ? spec.countries : "all", origin: spec.origin || null, names: spec.names || {},
    formula: spec.formula || "", useFormula: !!spec.formula, formulaScale: spec.formulaScale || "rescale",
    pillars: (spec.pillars || []).map(p => ({ name: p.name, weight: p.weight || 1, items: (p.components || []).flatMap(c => (c.ind || []).map(i => ({ code: i.code, name: i.name, alias: i.alias || "", dir: i.dir < 0 ? -1 : 1, weight: i.weight || 1, src: i.src || "wb", source: i.source || null, from: i.from || null,
      group: (c.ind || []).length === 1 && c.name === i.name ? "" : c.name, gw: c.weight || 1 }))) })) };
}
function toSpec(b) {
  const al = aliasesOf(b.pillars.flatMap(p => p.items)); let n = 0;
  return { formula: b.useFormula ? b.formula : "", formulaScale: b.formulaScale, name: b.name, short: b.short, description: b.description, norm: b.norm, agg: b.agg, lookback: b.lookback, cover: b.cover, y0: b.y0, y1: b.y1, countries: b.countries, origin: b.origin, names: b.names,
    pillars: b.pillars.map(p => { const comps = []; const by = {};
      p.items.forEach(it => { const ind = { code: it.code, name: it.name, alias: al[n++], dir: it.dir, weight: it.weight, src: it.src, source: it.source, from: it.from };
        const g = (it.group || "").trim(); if (!g) comps.push({ name: it.name, weight: 1, ind: [ind] }); else { if (!by[g]) { by[g] = { name: g, weight: it.gw || 1, ind: [] }; comps.push(by[g]); } by[g].ind.push(ind); } });
      return { name: p.name, weight: p.weight, components: comps }; }) };
}
// a draft sent from My tools → Composite
export function fromDraft(dr) {
  const items = [], skipped = [];
  (dr.items || []).forEach(it => { const r = resolveVar(it.sourceId, it.varCode);
    if (r.kind === "none") { skipped.push(`${it.label}: ${r.why}`); return; }
    items.push({ code: r.code, name: it.label || r.name, dir: 1, weight: dr.agg === "equal_weight" ? 1 : (+it.weight || 1), src: r.kind === "wb" ? "wb" : "up", source: r.source, from: r.from || null, group: "", gw: 1 }); });
  return { b: { formula: "", useFormula: false, formulaScale: "rescale", name: dr.name || "", short: "", description: `Built from a composite in My tools${dr.country ? ` (first made for ${dr.country})` : ""}.`, norm: dr.norm === "zscore" ? "zscore" : dr.norm === "minmax" ? "minmax" : "pct", agg: dr.agg === "geometric" ? "geometric" : "mean",
    lookback: 3, cover: { comp: 0.5, pillar: 0.66, index: 0.66 }, y0: dr.y0 || 2010, y1: dr.y1 || new Date().getFullYear() - 1, countries: "all", origin: "My tools composite", names: {}, pillars: [{ name: "All indicators", weight: 1, items }] }, skipped };
}
export const blankBuilder = () => ({ formula: "", useFormula: false, formulaScale: "rescale", name: "", short: "", description: "", norm: "pct", agg: "mean", lookback: 3, cover: { comp: 0.5, pillar: 0.66, index: 0.66 }, y0: 2010, y1: new Date().getFullYear() - 1, countries: "all", origin: null, names: {}, pillars: [{ name: "Dimension 1", weight: 1, items: [] }] });

// ── CSV: country, year, then one column per indicator (long format); a file without a year column uses the last year ──
function parseCSV(text) { const rows = []; let row = [], f = "", q = false; for (let i = 0; i < text.length; i++) { const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true; else if (ch === "," || ch === ";" || ch === "\t") { row.push(f); f = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; } else f += ch; }
  if (f !== "" || row.length) { row.push(f); rows.push(row); } return rows.filter(r => r.some(x => String(x).trim() !== "")); }

const Section = ({ n, title, hint, children }) => (<div style={{ background: C.scheme === "light" ? "#ffffff" : C.raised, border: `1px solid ${C.border}`, borderRadius: 12, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
  <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}><span style={{ width: 24, height: 24, borderRadius: "50%", background: C.gold, color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 800, flexShrink: 0 }}>{n}</span>
    <div><div style={{ fontWeight: 700, fontSize: 15 }}>{title}</div>{hint && <div style={{ color: C.dim, fontSize: 12, marginTop: 2 }}>{hint}</div>}</div></div>{children}</div>);
const lab = { color: C.mid, fontSize: 11, marginBottom: 4, display: "block" };

export function IndexBuilder({ initial, initialData, skipped: skipped0 = [], countriesRef, editingId, copyOf, onCancel, onSaved }) {
  const [b, setB] = useState(initial); const [data, setData] = useState(initialData || {}); const [err, setErr] = useState(""); const [busy, setBusy] = useState(null); const stop = useRef(false);
  const [pick, setPick] = useState(null); const [q, setQ] = useState(""); const [cq, setCq] = useState(""); const [csvInfo, setCsvInfo] = useState(null); const fileRef = useRef(null); const [skipped, setSkipped] = useState(skipped0);
  const up = (f) => setB(x => ({ ...x, ...f })); const upP = (pk, f) => setB(x => ({ ...x, pillars: x.pillars.map((p, k) => (k === pk ? { ...p, ...f } : p)) }));
  const upI = (pk, ik, f) => setB(x => ({ ...x, pillars: x.pillars.map((p, k) => (k !== pk ? p : { ...p, items: p.items.map((it, j) => (j === ik ? { ...it, ...f } : it)) })) }));
  const all = useMemo(() => b.pillars.flatMap(p => p.items), [b]); const codes = new Set(all.map(i => i.code));
  const ref = countriesRef || []; const iso2of = useMemo(() => Object.fromEntries(ref.map(c => [c.iso3, c.iso2])), [ref]);
  const regions = useMemo(() => [...new Set(ref.map(c => c.region))].sort(), [ref]);
  const chosen = Array.isArray(b.countries) ? new Set(b.countries) : null;
  const hits = useMemo(() => { const t = q.trim().toLowerCase(); if (!t) return CATALOGUE.slice(0, 0); return CATALOGUE.filter(c => !codes.has(c.code) && (c.name.toLowerCase().includes(t) || c.code.toLowerCase().includes(t) || c.source.toLowerCase().includes(t) || c.cat.toLowerCase().includes(t))).slice(0, 40); }, [q, codes]);
  const addItem = (pk, c) => setB(x => ({ ...x, pillars: x.pillars.map((p, k) => (k !== pk ? p : { ...p, items: [...p.items, { code: c.code, name: c.name, dir: 1, weight: 1, src: c.src, source: c.source, from: c.from || null, group: "", gw: 1 }] })) }));
  const rawWb = q.trim().toUpperCase(); const wbCodeOk = /^[A-Z][A-Z0-9_.]{2,40}$/.test(rawWb) && rawWb.includes(".") && !codes.has(rawWb) && !hits.some(h => h.code === rawWb);

  // CSV upload → new indicators with uploaded values
  const onFile = async (file) => { setErr(""); if (!file) return; if (file.size > 8 * 1024 * 1024) return setErr("The file is larger than 8 MB.");
    const rows = parseCSV(await file.text()); if (rows.length < 2) return setErr("The file has no data rows.");
    const head = rows[0].map(h => String(h).trim()); const low = head.map(h => h.toLowerCase());
    const ci = low.findIndex(h => ["iso3", "iso", "iso_code", "code", "country code", "country_code", "countrycode", "country", "country name", "economy", "name"].includes(h)); const yi = low.findIndex(h => ["year", "date", "time", "period"].includes(h));
    if (ci < 0) return setErr("Could not find a country column. Name it country, iso3 or code.");
    const byName = {}; ref.forEach(c => { byName[c.name.toLowerCase()] = c.iso3; if (c.iso2) byName[c.iso2.toLowerCase()] = c.iso3; byName[c.iso3.toLowerCase()] = c.iso3; }); COUNTRIES.forEach(c => { const m = ref.find(r => r.iso2 === c.code); if (m) byName[c.name.toLowerCase()] = m.iso3; });
    const cols = head.map((h, k) => k).filter(k => k !== ci && k !== yi && rows.slice(1).some(r => r[k] !== undefined && String(r[k]).trim() !== "" && isFinite(Number(String(r[k]).replace(/,/g, "")))));
    if (!cols.length) return setErr("No numeric columns were found besides country and year.");
    const unknown = new Set(); const vals = {}; const names = {};
    rows.slice(1).forEach(r => { const raw = String(r[ci] || "").trim(); if (!raw) return; let iso = byName[raw.toLowerCase()]; if (!iso && /^[A-Za-z]{3}$/.test(raw)) { iso = raw.toUpperCase(); names[iso] = names[iso] || raw.toUpperCase(); }
      if (!iso) { unknown.add(raw); return; } const yr = yi >= 0 ? parseInt(String(r[yi]).slice(0, 4)) : b.y1; if (!(yr >= 1960 && yr <= 2100)) return;
      cols.forEach(k => { const v = Number(String(r[k] == null ? "" : r[k]).replace(/,/g, "")); if (String(r[k] == null ? "" : r[k]).trim() === "" || !isFinite(v)) return; ((vals[k] = vals[k] || {})[iso] = (vals[k][iso] || {}))[yr] = v; }); });
    setCsvInfo({ file: file.name, cols: cols.map(k => ({ k, name: head[k], use: true, n: Object.keys(vals[k] || {}).length })), vals, unknown: [...unknown].slice(0, 30), nUnknown: unknown.size, names, pk: 0 }); };
  const addCsv = () => { const ci = csvInfo; const add = ci.cols.filter(c => c.use && ci.vals[c.k]); if (!add.length) return setCsvInfo(null);
    const stem = safeCode(ci.file.replace(/\.[a-z]+$/i, "")).slice(0, 24); const nd = { ...data }; const items = [];
    add.forEach(c => { let code = safeCode(`up:${stem}:${c.name}`); let k = 2; while (codes.has(code) || nd[code]) code = safeCode(`up:${stem}:${c.name}`).slice(0, 56) + `_${k++}`; nd[code] = ci.vals[c.k]; items.push({ code, name: c.name, dir: 1, weight: 1, src: "up", source: ci.file, from: null, group: "", gw: 1 }); });
    setData(nd); setB(x => ({ ...x, names: { ...x.names, ...ci.names }, pillars: x.pillars.map((p, k) => (k !== +ci.pk ? p : { ...p, items: [...p.items, ...items] })) })); setCsvInfo(null); };

  // fetch values for indicators from country-by-country sources, for the chosen countries (or every country)
  const fetchMissing = async (force) => {
    const need = all.filter(it => it.src === "up" && it.from && (force || !data[it.code])); if (!need.length) return data;
    const isos = (chosen ? [...chosen] : ref.map(c => c.iso3)).filter(i => iso2of[i]); if (!isos.length) throw new Error("The country list is still loading. Try again in a minute.");
    const jobs = need.flatMap(it => isos.map(iso => ({ it, iso }))); const nd = { ...data }; need.forEach(it => { nd[it.code] = {}; }); let done = 0; stop.current = false;
    setBusy({ text: `Fetching ${need.length} indicator${need.length > 1 ? "s" : ""} for ${isos.length} countries`, done: 0, total: jobs.length });
    let next = 0; const worker = async () => { while (next < jobs.length && !stop.current) { const { it, iso } = jobs[next++]; const src = ALL_SRCS_MAP[it.from.sourceId]; const vd = src && src.vars.find(v => v.code === it.from.varCode);
      try { const out = vd ? await fetchData(src.id, vd, iso2of[iso], b.y0, b.y1, {}) : []; (out || []).forEach(d => { const y = parseInt(String(d.year).slice(0, 4)); if (d.value != null && isFinite(d.value) && y >= 1960) ((nd[it.code][iso] = nd[it.code][iso] || {})[y] = +d.value); }); } catch (e) { /* that country has no data */ }
      done++; if (done % 5 === 0 || done === jobs.length) setBusy(s => s && { ...s, done }); } };
    await Promise.all(Array.from({ length: 6 }, worker)); if (stop.current) throw new Error("Stopped.");
    const empty = need.filter(it => !Object.keys(nd[it.code]).length); if (empty.length) throw new Error(`No country returned data for: ${empty.map(i => i.name).join(", ")}. Remove ${empty.length > 1 ? "them" : "it"} or try other years.`);
    setData(nd); return nd; };

  // live preview of every country: variables and computed columns (debounced)
  const [preview, setPreview] = useState({ data: null, loading: false, err: "" }); const [pyear, setPyear] = useState(null); const pseq = useRef(0);
  const specNow = useMemo(() => JSON.stringify({ spec: toSpec(b), year: pyear }), [b, pyear]);
  useEffect(() => { if (!all.length) { setPreview({ data: null, loading: false, err: "" }); return; } const my = ++pseq.current; let timer;
    const go = async () => { setPreview(p => ({ ...p, loading: true }));
      try { const used = new Set(all.map(i => i.code)); const send = Object.fromEntries(Object.entries(data).filter(([k]) => used.has(k)));
        const r = await fetch("/api/insights/indices/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...JSON.parse(specNow), data: send }) });
        const j = await r.json().catch(() => ({})); if (my !== pseq.current) return;
        if (!r.ok) { if (j.retry) { setPreview(p => ({ ...p, loading: true, err: "" })); timer = setTimeout(go, 5000); return; } setPreview({ data: null, loading: false, err: j.error || `Preview failed (${r.status}).` }); return; }
        setPreview({ data: j, loading: false, err: "" }); } catch (e) { if (my === pseq.current) setPreview({ data: null, loading: false, err: "Could not reach the server for a preview." }); } };
    timer = setTimeout(go, 700); return () => clearTimeout(timer); }, [specNow, data, all.length]);
  const save = async (force) => { setErr("");
    if (b.name.trim().length < 3) return setErr("Give the index a name (section 1).");
    if (all.length < (b.useFormula ? 1 : 2)) return setErr(b.useFormula ? "Add at least one indicator for the formula to use (section 2)." : "Add at least two indicators (section 2).");
    if (b.useFormula && !b.formula.trim()) return setErr("Write your formula in section 5, or switch back to the weights method.");
    if (b.useFormula && preview.data && preview.data.errors && preview.data.errors.length) { const e0 = preview.data.errors[0]; return setErr(`Fix the formula first (section 5, line ${e0.line}): ${e0.msg}`); }
    if (chosen && chosen.size < 3) return setErr("Choose at least three countries, or use every country (section 3).");
    try { const nd = await fetchMissing(force); setBusy({ text: "Saving and computing the index…" });
      const used = new Set(all.map(i => i.code)); const send = Object.fromEntries(Object.entries(nd).filter(([k]) => used.has(k)));
      const r = await fetch(editingId ? `/api/insights/indices/${editingId}` : "/api/insights/indices", { method: editingId ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spec: toSpec(b), data: send }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Could not save (${r.status}).`); setBusy(null); onSaved(j.id || editingId); }
    catch (e) { setBusy(null); setErr(e.message); } };

  const dirBtn = (pk, ik, it) => <button onClick={() => upI(pk, ik, { dir: -it.dir })} title="Click to switch" style={{ ...pill(it.dir < 0, C.red), padding: "3px 8px", fontSize: 11, whiteSpace: "nowrap" }}>{it.dir < 0 ? "Lower is better" : "Higher is better"}</button>;
  const totalW = b.pillars.reduce((a, p) => a + (+p.weight || 0), 0) || 1;
  return (<div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <h2 style={{ margin: "0 auto 0 0", fontSize: 20 }}>{editingId ? `Change “${initial.name}”` : copyOf ? `New index from ${copyOf}` : "New index"}</h2>
      <button onClick={onCancel} disabled={!!busy} style={{ ...pill(false), padding: "8px 14px" }}>Cancel</button>
      <button onClick={() => save(false)} disabled={!!busy} style={{ background: C.gold, color: "#fff", border: "none", borderRadius: 8, padding: "9px 18px", fontWeight: 700, cursor: "pointer", fontSize: 13 }}>{editingId ? "Save and recompute" : "Create the index"}</button>
    </div>
    {skipped.length > 0 && <div role="status" style={{ background: `${C.gold}18`, border: `1px solid ${C.gold}55`, borderRadius: 8, padding: "8px 12px", fontSize: 12, color: C.text }}>Not brought over from My tools: {skipped.join("; ")}. <button onClick={() => setSkipped([])} style={{ border: "none", background: "none", color: C.mid, cursor: "pointer", textDecoration: "underline" }}>Dismiss</button></div>}
    {err && <div role="alert" style={{ background: `${C.red}14`, border: `1px solid ${C.red}55`, color: C.red, borderRadius: 8, padding: "8px 12px", fontSize: 13 }}>{err}</div>}
    {busy && <div role="status" style={{ background: C.scheme === "light" ? "#ffffff" : C.raised, border: `1px solid ${C.border}`, borderRadius: 10, padding: "12px 14px", fontSize: 13, display: "flex", alignItems: "center", gap: 12 }}>
      <span style={{ width: 18, height: 18, border: `3px solid ${C.border}`, borderTopColor: C.gold, borderRadius: "50%", animation: "spin .9s linear infinite", flexShrink: 0 }} />
      <div style={{ flex: 1 }}>{busy.text}{busy.total ? ` · ${busy.done} of ${busy.total}` : ""}{busy.total ? <div style={{ height: 5, background: C.border, borderRadius: 3, marginTop: 6, overflow: "hidden" }}><div style={{ width: `${(busy.done / busy.total) * 100}%`, height: "100%", background: C.gold, transition: "width .3s" }} /></div> : null}</div>
      {busy.total ? <button onClick={() => { stop.current = true; }} style={{ ...pill(false), padding: "4px 10px" }}>Stop</button> : null}</div>}

    <Section n={1} title="Name and purpose" hint="Shown at the top of every Insights tab and in the About tab.">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 160px", gap: 10 }}>
        <label><span style={lab}>Name of the index</span><input value={b.name} onChange={e => up({ name: e.target.value })} maxLength={120} placeholder="e.g. West Africa Financial Inclusion Index" style={{ ...inp, marginBottom: 0 }} /></label>
        <label><span style={lab}>Short name</span><input value={b.short} onChange={e => up({ short: e.target.value })} maxLength={12} placeholder="e.g. WAFII" style={{ ...inp, marginBottom: 0 }} /></label>
      </div>
      <label><span style={lab}>What it measures and why (optional)</span><textarea value={b.description} onChange={e => up({ description: e.target.value })} maxLength={1500} rows={3} style={{ ...inp, marginBottom: 0, resize: "vertical", fontFamily: C.font }} /></label>
    </Section>

    <Section n={2} title="Dimensions and indicators" hint="Group indicators into dimensions (pillars). Inside a dimension, indicators with the same group name are averaged first. Choose whether higher or lower values are better.">
      {b.pillars.map((p, pk) => (<div key={pk} style={{ border: `1px solid ${C.border}`, borderRadius: 10, padding: 12, background: C.scheme === "light" ? "#f8fafc" : C.card }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
          <input aria-label="Dimension name" value={p.name} onChange={e => upP(pk, { name: e.target.value })} maxLength={80} style={{ ...inp, marginBottom: 0, fontWeight: 700, maxWidth: 340 }} />
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: C.mid }}>Weight<input type="number" min={0.1} max={100} step={0.1} value={p.weight} onChange={e => upP(pk, { weight: e.target.value })} style={{ ...inp, marginBottom: 0, width: 70, padding: "5px 8px" }} /></label>
          {b.pillars.length > 1 && <span style={{ color: C.dim, fontSize: 11 }}>{Math.round(((+p.weight || 0) / totalW) * 100)}% of the index</span>}
          <span style={{ flex: 1 }} />
          {b.pillars.length > 1 && <button onClick={() => setB(x => ({ ...x, pillars: x.pillars.filter((_, k) => k !== pk) }))} style={{ ...pill(false, C.red), color: C.red, padding: "4px 10px" }}>Remove dimension</button>}
        </div>
        {p.items.length > 0 && <div style={{ overflowX: "auto" }}><table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
          <thead><tr style={{ color: C.dim, textAlign: "left" }}><th style={{ padding: "4px 6px", fontWeight: 500 }}>Indicator</th><th style={{ padding: "4px 6px", fontWeight: 500 }}>Source</th><th style={{ padding: "4px 6px", fontWeight: 500 }}>Direction</th><th style={{ padding: "4px 6px", fontWeight: 500 }}>Weight</th><th style={{ padding: "4px 6px", fontWeight: 500 }}>Group (optional)</th><th /></tr></thead>
          <tbody>{p.items.map((it, ik) => <tr key={it.code} style={{ borderTop: `1px solid ${C.border}` }}>
            <td style={{ padding: "4px 6px", minWidth: 220 }}><input aria-label="Indicator name" value={it.name} onChange={e => upI(pk, ik, { name: e.target.value })} maxLength={140} style={{ ...inp, marginBottom: 0, padding: "4px 8px", fontSize: 12 }} /><div style={{ color: C.dim, fontSize: 10, marginTop: 2, fontFamily: C.mono }}>{it.code.startsWith("up:") ? "uploaded" : it.code}</div></td>
            <td style={{ padding: "4px 6px", color: C.mid, maxWidth: 170 }}>{it.src === "wb" ? "World Bank (all countries)" : it.src === "wgi" ? "WGI (all countries)" : it.from ? <>{it.source}<div style={{ color: data[it.code] ? C.teal : C.gold, fontSize: 10 }}>{data[it.code] ? `${Object.keys(data[it.code]).length} countries fetched` : "fetched when you save"}</div></> : <>{it.source || "Uploaded"}<div style={{ color: C.teal, fontSize: 10 }}>{data[it.code] ? `${Object.keys(data[it.code]).length} countries` : ""}</div></>}</td>
            <td style={{ padding: "4px 6px" }}>{dirBtn(pk, ik, it)}</td>
            <td style={{ padding: "4px 6px" }}><input aria-label="Indicator weight" type="number" min={0.1} max={100} step={0.1} value={it.weight} onChange={e => upI(pk, ik, { weight: e.target.value })} style={{ ...inp, marginBottom: 0, width: 64, padding: "4px 6px", fontSize: 12 }} /></td>
            <td style={{ padding: "4px 6px" }}><input aria-label="Group" value={it.group} onChange={e => upI(pk, ik, { group: e.target.value })} maxLength={100} placeholder="none" list={`grp-${pk}`} style={{ ...inp, marginBottom: 0, width: 150, padding: "4px 8px", fontSize: 12 }} /></td>
            <td style={{ padding: "4px 6px", whiteSpace: "nowrap" }}>
              {b.pillars.length > 1 && <select aria-label="Move to dimension" value={pk} onChange={e => { const to = +e.target.value; setB(x => ({ ...x, pillars: x.pillars.map((pp, k) => (k === pk ? { ...pp, items: pp.items.filter((_, j) => j !== ik) } : k === to ? { ...pp, items: [...pp.items, it] } : pp)) })); }} style={{ ...sel, marginBottom: 0, width: 110, padding: "3px 6px", fontSize: 11 }}>{b.pillars.map((pp, k) => <option key={k} value={k}>{k === pk ? "Move to…" : pp.name}</option>)}</select>}
              <button aria-label={`Remove ${it.name}`} onClick={() => setB(x => ({ ...x, pillars: x.pillars.map((pp, k) => (k !== pk ? pp : { ...pp, items: pp.items.filter((_, j) => j !== ik) })) }))} style={{ border: "none", background: "none", color: C.dim, cursor: "pointer", fontSize: 16, marginLeft: 4 }}>×</button></td>
          </tr>)}</tbody></table>
          <datalist id={`grp-${pk}`}>{[...new Set(p.items.map(i => i.group).filter(Boolean))].map(g => <option key={g} value={g} />)}</datalist></div>}
        {!p.items.length && <div style={{ color: C.dim, fontSize: 12, padding: "4px 0 8px" }}>No indicators yet.</div>}
        {pick === pk ? (<div style={{ marginTop: 8, position: "relative" }}>
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search EcoScope indicators (e.g. electricity, inflation, school, WHO), or type a World Bank code" aria-label="Search indicators" style={{ ...inp, marginBottom: 0 }} />
          {(hits.length > 0 || wbCodeOk) && <div style={{ maxHeight: 260, overflowY: "auto", border: `1px solid ${C.borderHi}`, borderRadius: 8, marginTop: 4, background: C.surface }}>
            {wbCodeOk && <button onClick={() => { addItem(pk, { code: rawWb, name: (CATALOGUE.find(c => c.code === rawWb) || {}).name || rawWb, src: "wb", source: "World Bank Open Data" }); setQ(""); }} style={{ display: "block", width: "100%", textAlign: "left", padding: "7px 10px", border: "none", borderBottom: `1px solid ${C.border}`, background: "none", color: C.text, fontSize: 12, cursor: "pointer" }}>Add World Bank indicator <b style={{ fontFamily: C.mono }}>{rawWb}</b> (name it afterwards)</button>}
            {hits.map(c => <button key={c.key} onClick={() => addItem(pk, c)} style={{ display: "flex", gap: 10, width: "100%", textAlign: "left", padding: "6px 10px", border: "none", borderBottom: `1px solid ${C.border}`, background: "none", color: C.text, fontSize: 12, cursor: "pointer" }}>
              <span style={{ flex: 1 }}>{c.name}<span style={{ color: C.dim, fontSize: 10, marginLeft: 6, fontFamily: C.mono }}>{c.code.includes(":") && c.src !== "wgi" ? "" : c.code}</span></span><span style={{ color: c.fetch ? C.gold : C.teal, fontSize: 11 }}>{c.source}{c.fetch ? " · fetched per country" : ""}</span></button>)}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 6 }}><button onClick={() => { setPick(null); setQ(""); }} style={{ ...pill(false), padding: "4px 10px" }}>Done</button><span style={{ color: C.dim, fontSize: 11, alignSelf: "center" }}>World Bank and WGI indicators are computed for every country on the server. Others are fetched country by country when you save.</span></div>
        </div>) : (<div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <button onClick={() => { setPick(pk); setQ(""); }} style={{ ...pill(false, C.teal), padding: "6px 12px" }}>+ Add indicators</button>
          <button onClick={() => { setCsvInfo(null); fileRef.current.dataset.pk = pk; fileRef.current.click(); }} style={{ ...pill(false), padding: "6px 12px" }}>Upload data (CSV)</button></div>)}
      </div>))}
      <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={e => { const pk = +(e.target.dataset.pk || 0); onFile(e.target.files[0]).then(() => setCsvInfo(ci => ci && { ...ci, pk })); e.target.value = ""; }} />
      {csvInfo && <div style={{ border: `1px solid ${C.teal}66`, borderRadius: 10, padding: 12, fontSize: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        <b>From {csvInfo.file}: choose the columns to add as indicators</b>
        {csvInfo.cols.map((c, k) => <label key={c.k} style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={c.use} onChange={e => setCsvInfo(ci => ({ ...ci, cols: ci.cols.map((x, j) => (j === k ? { ...x, use: e.target.checked } : x)) }))} />{c.name}<span style={{ color: C.dim }}>{c.n} countries</span></label>)}
        {csvInfo.nUnknown > 0 && <div style={{ color: C.gold }}>Countries not recognised and skipped ({csvInfo.nUnknown}): {csvInfo.unknown.join(", ")}{csvInfo.nUnknown > 30 ? "…" : ""}. Use ISO3 codes (GHA, NGA) to be safe.</div>}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>Add to <select value={csvInfo.pk} onChange={e => setCsvInfo(ci => ({ ...ci, pk: +e.target.value }))} style={{ ...sel, marginBottom: 0, width: 220, padding: "4px 8px", fontSize: 12 }}>{b.pillars.map((p, k) => <option key={k} value={k}>{p.name}</option>)}</select>
          <button onClick={addCsv} style={{ ...pill(true, C.teal), padding: "5px 12px" }}>Add columns</button><button onClick={() => setCsvInfo(null)} style={{ ...pill(false), padding: "5px 12px" }}>Cancel</button></div>
        <div style={{ color: C.dim }}>Format: one row per country and year, with columns country (ISO3, ISO2 or name), year, and one column per indicator.</div>
      </div>}
      <div><button onClick={() => setB(x => ({ ...x, pillars: [...x.pillars, { name: `Dimension ${x.pillars.length + 1}`, weight: 1, items: [] }] }))} style={{ ...pill(false, C.purple), padding: "6px 12px" }}>+ Add a dimension</button>
        <span style={{ color: C.dim, fontSize: 12, marginLeft: 10 }}>{all.length} indicator{all.length === 1 ? "" : "s"} in {b.pillars.length} dimension{b.pillars.length === 1 ? "" : "s"}</span></div>
    </Section>

    <Section n={3} title="Countries and years" hint="World Bank indicators cover about 217 economies. Countries that appear only in your uploaded data are added too.">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button onClick={() => up({ countries: "all" })} aria-pressed={!chosen} style={{ ...pill(!chosen), padding: "6px 12px" }}>Every country with data</button>
        <button onClick={() => up({ countries: chosen ? b.countries : [] })} aria-pressed={!!chosen} style={{ ...pill(!!chosen), padding: "6px 12px" }}>Only countries I choose{chosen ? ` (${chosen.size})` : ""}</button>
      </div>
      {chosen && <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {!ref.length && <div style={{ color: C.dim, fontSize: 12 }}>Loading the country list…</div>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{regions.map(g => { const isos = ref.filter(c => c.region === g).map(c => c.iso3); const on = isos.every(i => chosen.has(i));
          return <button key={g} onClick={() => up({ countries: on ? b.countries.filter(i => !isos.includes(i)) : [...new Set([...b.countries, ...isos])] })} style={{ ...pill(on, C.teal), padding: "4px 10px", fontSize: 11 }}>{on ? "✓ " : "+ "}{g}</button>; })}
          {chosen.size > 0 && <button onClick={() => up({ countries: [] })} style={{ ...pill(false, C.red), color: C.red, padding: "4px 10px", fontSize: 11 }}>Clear</button>}</div>
        <input value={cq} onChange={e => setCq(e.target.value)} placeholder="Search a country to add or remove" aria-label="Search countries" style={{ ...inp, marginBottom: 0, maxWidth: 320 }} />
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap", maxHeight: 150, overflowY: "auto" }}>
          {ref.filter(c => (cq ? c.name.toLowerCase().includes(cq.toLowerCase()) : chosen.has(c.iso3))).slice(0, 80).map(c => <button key={c.iso3} onClick={() => up({ countries: chosen.has(c.iso3) ? b.countries.filter(i => i !== c.iso3) : [...b.countries, c.iso3] })} style={{ ...pill(chosen.has(c.iso3), C.teal), padding: "3px 9px", fontSize: 11 }}>{chosen.has(c.iso3) ? "✓ " : ""}{c.name}</button>)}</div>
      </div>}
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12, color: C.mid }}>Years from
        <input type="number" min={1990} max={2100} value={b.y0} onChange={e => up({ y0: +e.target.value })} aria-label="First year" style={{ ...inp, marginBottom: 0, width: 90, padding: "5px 8px" }} />to
        <input type="number" min={1990} max={2100} value={b.y1} onChange={e => up({ y1: +e.target.value })} aria-label="Last year" style={{ ...inp, marginBottom: 0, width: 90, padding: "5px 8px" }} />
        <span style={{ color: C.dim }}>Uploaded data outside this range extends it.</span></div>
    </Section>

    <Section n={4} title="Method" hint="How values become scores and how scores are combined.">
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <label><span style={lab}>Scaling each indicator</span><select value={b.norm} onChange={e => up({ norm: e.target.value })} style={{ ...sel, marginBottom: 4 }}><option value="pct">Min-max, 2nd–98th percentile</option><option value="minmax">Min-max, lowest to highest</option><option value="zscore">Z-score</option></select><span style={{ color: C.dim, fontSize: 11 }}>{NORM_TXT[b.norm]}</span></label>
        <label><span style={lab}>Combining scores</span><select value={b.agg} onChange={e => up({ agg: e.target.value })} style={{ ...sel, marginBottom: 4 }}><option value="mean">Weighted average</option><option value="geometric">Weighted geometric mean</option></select><span style={{ color: C.dim, fontSize: 11 }}>{AGG_TXT[b.agg]}</span></label>
        <label><span style={lab}>Missing years: use the latest value from up to <b>{b.lookback}</b> year{b.lookback === 1 ? "" : "s"} earlier</span><input type="range" min={0} max={10} value={b.lookback} onChange={e => up({ lookback: +e.target.value })} style={{ width: "100%", accentColor: C.gold }} /><span style={{ color: C.dim, fontSize: 11 }}>Filled values are marked as estimated in the scorecards. 0 means only values from that year.</span></label>
        <div><span style={lab}>Minimum data needed (share of the weights present)</span>
          {[["comp", "for a group"], ["pillar", "for a dimension"], ["index", "for the index"]].map(([k, l]) => <label key={k} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: C.mid, marginBottom: 4 }}><input type="range" min={10} max={100} step={5} value={Math.round(b.cover[k] * 100)} onChange={e => up({ cover: { ...b.cover, [k]: +e.target.value / 100 } })} style={{ flex: 1, accentColor: C.gold }} /><span style={{ width: 130 }}>{Math.round(b.cover[k] * 100)}% {l}</span></label>)}
          <span style={{ color: C.dim, fontSize: 11 }}>A country without enough data gets no score at that level rather than a misleading one.</span></div>
      </div>
    </Section>
    <Section n={5} title="Data, your own formula and preview" hint="Every chosen country and variable on one screen. Keep the weights method above, or write your own formula; the table recalculates as you type.">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button onClick={() => up({ useFormula: false })} aria-pressed={!b.useFormula} style={{ ...pill(!b.useFormula), padding: "6px 12px" }}>Use the weights and method above</button>
        <button onClick={() => up({ useFormula: true, formula: b.formula || starter(b) })} aria-pressed={!!b.useFormula} style={{ ...pill(!!b.useFormula, C.purple), padding: "6px 12px" }}>Write my own formula</button>
      </div>
      {b.useFormula && <FormulaEditor b={b} setB={setB} errors={(preview.data && preview.data.errors) || []} />}
      <DataGrid preview={preview} setYear={setPyear} formula={b.useFormula} aliases={aliasesOf(all)} items={all} />
    </Section>
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
      {editingId && all.some(i => i.from) && <button onClick={() => save(true)} disabled={!!busy} style={{ ...pill(false), padding: "8px 14px" }}>Fetch the source data again and save</button>}
      <button onClick={onCancel} disabled={!!busy} style={{ ...pill(false), padding: "8px 14px" }}>Cancel</button>
      <button onClick={() => save(false)} disabled={!!busy} style={{ background: C.gold, color: "#fff", border: "none", borderRadius: 8, padding: "9px 18px", fontWeight: 700, cursor: "pointer", fontSize: 13 }}>{editingId ? "Save and recompute" : "Create the index"}</button>
    </div>
  </div>);
}

// a first formula from the dimensions already set up: each dimension is the average of its scaled indicators
function starter(b) {
  const al = aliasesOf(b.pillars.flatMap(p => p.items)); let n = 0; const lines = ["# One definition per line: Name = expression. Lines can use the lines above them.", "# scale(x) turns a variable into 0-100; add lower when lower values are better."];
  const dims = [];
  b.pillars.forEach(p => { const parts = p.items.map(it => { const a = al[n++]; return it.dir < 0 ? `scale(${a}, lower)` : `scale(${a})`; }); if (!parts.length) return;
    let nm = autoAlias(p.name, new Set([...al, ...dims])); if (nm === "index") nm = "index_part"; dims.push(nm); lines.push(`${nm} = mean(${parts.join(", ")})`); });
  lines.push(dims.length > 1 ? `index = mean(${dims.join(", ")})` : dims.length ? `index = ${dims[0]}` : "index = 0");
  return lines.join("\n");
}

function FormulaEditor({ b, setB, errors }) {
  const ta = useRef(null); const gut = useRef(null); const items = b.pillars.flatMap(p => p.items); const al = aliasesOf(items);
  const insert = (txt) => { const el = ta.current; if (!el) return; const st = el.selectionStart ?? b.formula.length, en = el.selectionEnd ?? st; const v = b.formula.slice(0, st) + txt + b.formula.slice(en);
    setB(x => ({ ...x, formula: v })); setTimeout(() => { el.focus(); const pos = st + txt.length; el.setSelectionRange(pos, pos); }, 0); };
  const setAlias = (code, a) => setB(x => ({ ...x, pillars: x.pillars.map(p => ({ ...p, items: p.items.map(it => (it.code === code ? { ...it, alias: a.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40) } : it)) })) }));
  const nLines = Math.max(8, b.formula.split("\n").length); const bad = new Set(errors.map(e => e.line));
  return (<div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 14, alignItems: "start" }}>
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ border: `1px solid ${C.border}`, borderRadius: 10, padding: 10 }}>
        <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 6 }}>Your variables <span style={{ color: C.dim, fontWeight: 400 }}>(click to insert; rename freely)</span></div>
        {!items.length && <div style={{ color: C.dim, fontSize: 12 }}>Add indicators in section 2.</div>}
        {items.map((it, k) => <div key={it.code} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
          <input aria-label={`Formula name for ${it.name}`} value={it.alias || al[k]} onChange={e => setAlias(it.code, e.target.value)} style={{ ...inp, marginBottom: 0, width: 120, padding: "3px 6px", fontSize: 11, fontFamily: C.mono, color: al[k] !== (it.alias || al[k]) ? C.red : C.text }} title={al[k] !== (it.alias || al[k]) ? `Not usable; ${al[k]} will be used` : ""} />
          <button onClick={() => insert(al[k])} title={`Insert ${al[k]}`} style={{ flex: 1, minWidth: 0, textAlign: "left", border: "none", background: "none", color: C.mid, fontSize: 11, cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.name}</button></div>)}
      </div>
      <details style={{ border: `1px solid ${C.border}`, borderRadius: 10, padding: 10 }} open>
        <summary style={{ fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Functions</summary>
        <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 3 }}>{FN_LIST.map(([f, d]) => <button key={f} onClick={() => insert(f.split(" / ")[0].replace(/…/g, "").replace(/, *\)/, ")"))} title="Insert" style={{ textAlign: "left", border: "none", background: "none", color: C.text, fontSize: 11, cursor: "pointer", padding: "2px 0" }}><code style={{ fontFamily: C.mono, color: C.purple }}>{f}</code><div style={{ color: C.dim, fontSize: 10 }}>{d}</div></button>)}</div>
      </details>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", border: `1px solid ${errors.length ? C.red : C.borderHi}`, borderRadius: 10, overflow: "hidden", background: C.inputBg || C.card }}>
        <div ref={gut} aria-hidden="true" style={{ padding: "10px 6px", textAlign: "right", fontFamily: C.mono, fontSize: 12.5, lineHeight: "20px", color: C.dim, background: C.scheme === "light" ? "#eef1f5" : C.surface, userSelect: "none", overflow: "hidden", height: 300, minWidth: 34 }}>
          {Array.from({ length: nLines }, (_, k) => <div key={k} style={{ color: bad.has(k + 1) ? C.red : undefined, fontWeight: bad.has(k + 1) ? 800 : 400 }}>{k + 1}</div>)}</div>
        <textarea ref={ta} value={b.formula} spellCheck={false} aria-label="Formula" onChange={e => setB(x => ({ ...x, formula: e.target.value.slice(0, 4000) }))} onScroll={e => { if (gut.current) gut.current.scrollTop = e.target.scrollTop; }}
          onKeyDown={e => { if (e.key === "Tab") { e.preventDefault(); insert("  "); } }}
          style={{ flex: 1, height: 300, border: "none", outline: "none", resize: "none", padding: "10px 12px", fontFamily: C.mono, fontSize: 12.5, lineHeight: "20px", background: "transparent", color: C.text, whiteSpace: "pre", overflow: "auto" }} />
      </div>
      {errors.length ? <div role="alert" style={{ fontSize: 12, color: C.red, display: "flex", flexDirection: "column", gap: 2 }}>{errors.slice(0, 5).map((e, k) => <div key={k}><b>Line {e.line}</b>{e.col > 1 ? `, position ${e.col}` : ""}: {e.msg}</div>)}</div>
        : <div style={{ fontSize: 12, color: C.teal }}>{b.formula.trim() ? "The formula reads correctly." : ""}</div>}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", fontSize: 12, color: C.mid }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}><input type="checkbox" checked={b.formulaScale !== "none"} onChange={e => setB(x => ({ ...x, formulaScale: e.target.checked ? "rescale" : "none" }))} />Show results on a 0–100 scale (recommended for maps and tiers)</label>
        <button onClick={() => { if (!b.formula.trim() || window.confirm("Replace your formula with a starter built from your dimensions?")) setB(x => ({ ...x, formula: starter(x) })); }} style={{ ...pill(false), padding: "4px 10px" }}>Starter formula</button>
      </div>
      <div style={{ color: C.dim, fontSize: 11, lineHeight: 1.6 }}>One definition per line: <code style={{ fontFamily: C.mono }}>Name = expression</code>. The line named <code style={{ fontFamily: C.mono }}>index</code> (or the last line) is the index; the other lines become its dimensions in every tab. Start a name with _ for a helper line that is not shown. # starts a comment. Missing values make a result missing, except in mean, sum, min, max, count and wmean, which skip them.</div>
    </div>
  </div>);
}

// every country × variable, with the computed dimensions and index, for one year
function DataGrid({ preview, setYear, formula, aliases, items }) {
  const d = preview.data; const [q, setQ] = useState(""); const [sort, setSort] = useState(["score", -1]);
  if (!items.length) return <div style={{ color: C.dim, fontSize: 12 }}>Add indicators in section 2 to see the data here.</div>;
  if (!d) return <div role="status" style={{ color: preview.err ? C.red : C.mid, fontSize: 12, padding: "10px 0" }}>{preview.err || "Loading every country's data… The first time a World Bank indicator is used it can take up to a minute."}</div>;
  const cols = [...d.vars.map((v, k) => ({ key: `v${k}`, label: v.alias, title: v.name, get: r => r.raw[k], est: r => r.est[k], kind: "var" })), ...d.lines.map((l, k) => ({ key: `p${k}`, label: l, get: r => r.pil[k], kind: "dim" })), { key: "score", label: "Index", get: r => r.score, kind: "idx" }, { key: "rank", label: "Rank", get: r => r.rank, kind: "rank" }];
  const val = (r, k) => (k === "name" ? r.name : (cols.find(c => c.key === k) || { get: () => null }).get(r));
  const rows = d.rows.filter(r => !q || r.name.toLowerCase().includes(q.toLowerCase()) || r.iso3.toLowerCase() === q.toLowerCase())
    .sort((a, b2) => { const A = val(a, sort[0]), B = val(b2, sort[0]); if (A == null && B == null) return 0; if (A == null) return 1; if (B == null) return -1; return (typeof A === "string" ? A.localeCompare(B) : A - B) * sort[1]; });
  const scored = d.rows.filter(r => r.score != null).length; const fmt = (v) => (v == null ? "—" : Math.abs(v) >= 1e5 ? Math.round(v).toLocaleString() : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }));
  const head = (key, label, title, kind) => <th key={key} scope="col" title={title || label} onClick={() => setSort(s => [key, s[0] === key ? -s[1] : (key === "name" || key === "rank" ? 1 : -1)])} style={{ position: "sticky", top: 0, zIndex: key === "name" ? 3 : 2, left: key === "name" ? 0 : undefined, background: kind === "idx" ? (C.scheme === "light" ? "#fff4e0" : "#3a2f1a") : kind === "dim" ? (C.scheme === "light" ? "#f1ecfb" : "#2a2440") : (C.scheme === "light" ? "#eef1f5" : C.surface), padding: "7px 9px", textAlign: key === "name" ? "left" : "right", fontSize: 11, color: C.text, cursor: "pointer", whiteSpace: "nowrap", borderBottom: `2px solid ${C.border}`, fontFamily: kind === "var" ? C.mono : C.font, fontWeight: 700 }}>{label}{sort[0] === key ? (sort[1] > 0 ? " ▲" : " ▼") : ""}</th>;
  return (<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12, color: C.mid }}>
      <label style={{ display: "flex", alignItems: "center", gap: 6 }}>Year<select value={d.year} onChange={e => setYear(+e.target.value)} aria-label="Preview year" style={{ ...sel, marginBottom: 0, width: 90, padding: "4px 8px", fontSize: 12 }}>{[...d.years].reverse().map(y => <option key={y} value={y}>{y}</option>)}</select></label>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a country" aria-label="Find a country" style={{ ...inp, marginBottom: 0, width: 180, padding: "4px 8px", fontSize: 12 }} />
      <span><b style={{ color: C.text }}>{d.rows.length}</b> countries · <b style={{ color: C.text }}>{scored}</b> with an index in {d.year}{d.formula ? " (your formula)" : formula ? "" : " (weights method)"}</span>
      {formula && !d.formula && <span style={{ color: C.red }}>The formula has an error, so the table shows the weights method until it is fixed.</span>}
      {preview.loading && <span style={{ color: C.gold }}>Recalculating…</span>}
      {d.missing && d.missing.length > 0 && <span style={{ color: C.red }}>Not found at the World Bank: {d.missing.join(", ")}</span>}
      <span style={{ flex: 1 }} /><span style={{ color: C.dim }}>Grey italic = carried forward from an earlier year. Click a heading to sort.</span>
    </div>
    <div style={{ maxHeight: 520, overflow: "auto", border: `1px solid ${C.border}`, borderRadius: 10 }}>
      <table style={{ borderCollapse: "separate", borderSpacing: 0, fontSize: 12, minWidth: "100%" }}>
        <thead><tr>{head("name", "Country")}{cols.map(c => head(c.key, c.label, c.title, c.kind))}</tr></thead>
        <tbody>{rows.map(r => <tr key={r.iso3} className="eco-org-row">
          <td style={{ position: "sticky", left: 0, background: C.scheme === "light" ? "#ffffff" : C.card, padding: "5px 9px", whiteSpace: "nowrap", borderBottom: `1px solid ${C.border}`, zIndex: 1 }}><b style={{ fontWeight: 600 }}>{r.name}</b> <span style={{ color: C.dim, fontSize: 10 }}>{r.iso3}</span></td>
          {cols.map(c => { const v = c.get(r); const est = c.est && c.est(r); return <td key={c.key} title={est ? `from ${est}` : undefined} style={{ padding: "5px 9px", textAlign: "right", fontVariantNumeric: "tabular-nums", borderBottom: `1px solid ${C.border}`, color: est ? C.dim : c.kind === "idx" ? C.text : C.mid, fontStyle: est ? "italic" : "normal", fontWeight: c.kind === "idx" ? 700 : 400, whiteSpace: "nowrap" }}>{c.kind === "rank" ? (v || "—") : fmt(v)}</td>; })}
        </tr>)}</tbody>
      </table>
    </div>
    <div style={{ color: C.dim, fontSize: 11 }}>Column names in this table are the names you use in the formula{aliases.length ? ` (${aliases.slice(0, 6).join(", ")}${aliases.length > 6 ? ", …" : ""})` : ""}. Hover a name for the full indicator.</div>
  </div>);
}
