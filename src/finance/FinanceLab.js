// finance/FinanceLab.js — Financial Engineering Lab: 38 estimation methods for financial data, grouped in seven sections.
// Free: returns and performance. Pro: risk, volatility, asset pricing, portfolio, time series, credit and tail risk. Premium: options, bonds, yield curves, portfolio monitor.
import React, { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from "recharts";
import { C, Ico } from "../core/theme";
import { fetchData, useIsMobile } from "../core/fetch";
import { btn, inp, parseCSV, pill, sel } from "../ui/login";
import { LabField, LabNote, LabSec, thS, tdS, tdN } from "../impact/estimators";
import { labExport } from "../workbench/export";
import { rng, normalGen } from "./fe-core";
import { periodsPerYear, freqName, toReturns, cumulative, drawdowns, performance, varES, varBacktest, ewmaVol, garchFit, realizedVol } from "./fe-risk";
import { capm, factorModel, famaMacBeth, eventStudy, efficientFrontier, riskParity, blackLitterman, brinson, contributions } from "./fe-assets";
import { adf, kpss, pp, arima, autoArima, varFit, varSelect, granger, engleGranger, johansen, pairsTrade, chow, baiPerron, markovSwitch, kalmanBeta, diff } from "./fe-ts";
import { bs, impliedVol, binomial, monteCarlo, bondRisk, bondYield, fitCurve, merton, binaryModel, evtPOT, copulaFit } from "./fe-deriv";

// ── which plan opens which section ──
const FE_TABS = [
  { k: "data", l: "Data", need: "free" }, { k: "perf", l: "Returns & risk", need: "free" }, { k: "vol", l: "Volatility", need: "pro" },
  { k: "price", l: "Asset pricing", need: "pro" }, { k: "port", l: "Portfolio", need: "pro" }, { k: "ts", l: "Time series", need: "pro" },
  { k: "deriv", l: "Options & bonds", need: "premium" }, { k: "credit", l: "Credit & tail risk", need: "pro" }, { k: "guide", l: "Methods guide", need: "free" }];
const RANK = { free: 0, pro: 1, premium: 2 };
const allowed = (tier, need) => (RANK[tier] ?? 0) >= RANK[need];
const PLAN_NAME = { free: "Free", pro: "Pro", premium: "Premium" };

// ── formatting ──
const fx = (v, d = 4) => { if (v == null || !isFinite(v)) return "—"; if (v === 0) return "0"; if (Number.isInteger(v) && Math.abs(v) < 1e12) return v.toLocaleString(); const a = Math.abs(v); if (a >= 1e6 || a < 1e-3) return Number(v).toExponential(3); return Number(v).toFixed(d); };
const pc = (v, d = 2) => (v == null || !isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);
const PALETTE = ["#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#76b7b2", "#edc948", "#b07aa1", "#ff9da7"];
const colr = (i) => PALETTE[i % PALETTE.length];

// ── small UI pieces ──
const Tbl = ({ rows, fmt = {}, max = 400, caption }) => { if (!rows || !rows.length) return null; const cols = Object.keys(rows[0]);
  return (<div style={{ overflowX: "auto", maxHeight: 420, border: `1px solid ${C.border}`, borderRadius: 6, marginTop: 8 }}>
    <table style={{ width: "100%", borderCollapse: "collapse" }}>{caption && <caption style={{ textAlign: "left", fontSize: 11, color: C.mid, padding: "6px 10px" }}>{caption}</caption>}
      <thead><tr>{cols.map(c => <th key={c} scope="col" style={typeof rows[0][c] === "number" ? { ...thS, textAlign: "right" } : thS}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(0, max).map((r, i) => <tr key={i}>{cols.map(c => { const v = r[c]; const isN = typeof v === "number"; return <td key={c} style={isN ? tdN : tdS}>{isN ? (fmt[c] ? fmt[c](v) : fx(v)) : v == null ? "—" : String(v)}</td>; })}</tr>)}</tbody></table></div>); };
const ExportBar = ({ title, tables, onSave, saveTable }) => { const [msg, setMsg] = useState(""); const ok = tables && tables.some(t => t.rows && t.rows.length);
  if (!ok) return null; const go = async (f) => { try { setMsg(await labExport(f, title, tables)); } catch (e) { setMsg("Export failed: " + e.message); } };
  return (<div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
    <span style={{ fontSize: 11, color: C.dim }}>Export</span>{[["csv", "CSV"], ["xlsx", "Excel"], ["docx", "Word"], ["pptx", "PowerPoint"]].map(([f, l]) => <button key={f} type="button" onClick={() => go(f)} style={{ ...pill(false), fontSize: 11 }}>{l}</button>)}
    {onSave && saveTable && <button type="button" onClick={() => { onSave(saveTable.table, saveTable.name); setMsg(`Saved "${saveTable.name}" in your Data Workbench.`); }} style={{ ...pill(false, C.teal), fontSize: 11 }}>Save series to Workbench</button>}
    {msg && <span role="status" style={{ fontSize: 11, color: C.mid }}>{msg}</span>}</div>); };
const Run = ({ onClick, children = "Run", busy }) => <button type="button" disabled={busy} onClick={onClick} style={{ ...btn(), padding: "8px 16px", fontSize: 12, opacity: busy ? 0.6 : 1 }}>{busy ? "Working…" : children}</button>;
const Num = ({ label, value, onChange, step = "any", hint, min }) => <LabField label={label} hint={hint}><input type="number" step={step} min={min} value={value} onChange={e => onChange(e.target.value === "" ? "" : Number(e.target.value))} style={{ ...inp, width: "100%" }} /></LabField>;
const Pick = ({ label, value, onChange, options, hint }) => <LabField label={label} hint={hint}><select value={value} onChange={e => onChange(e.target.value)} style={{ ...sel, width: "100%" }}>{options.map(o => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>)}</select></LabField>;
const Multi = ({ label, names, value, onChange, hint }) => <LabField label={label} hint={hint} group><div style={{ display: "flex", flexWrap: "wrap", gap: 4, maxHeight: 120, overflowY: "auto" }}>{names.length ? names.map(n => { const on = value.includes(n); return <button key={n} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter(x => x !== n) : [...value, n])} style={{ ...pill(on), fontSize: 11 }}>{n}</button>; }) : <span style={{ fontSize: 12, color: C.dim }}>Add series in the Data tab first.</span>}</div></LabField>;
const Grid = ({ children, cols = 4 }) => { const m = useIsMobile(); return <div style={{ display: "grid", gridTemplateColumns: m ? "1fr 1fr" : `repeat(${cols}, minmax(0,1fr))`, gap: "0 12px" }}>{children}</div>; };
const Err = ({ e }) => (e ? <div style={{ marginTop: 8 }}><LabNote tone="bad">{e}</LabNote></div> : null);
const Lines = ({ data, x = "x", ys, height = 260, refY }) => (!data || !data.length ? null : <div style={{ width: "100%", height, marginTop: 10 }}><ResponsiveContainer><LineChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 4 }}>
  <CartesianGrid stroke={C.border} strokeDasharray="3 3" /><XAxis dataKey={x} tick={{ fontSize: 10, fill: C.mid }} minTickGap={30} /><YAxis tick={{ fontSize: 10, fill: C.mid }} width={60} tickFormatter={v => fx(v, 3)} />
  <Tooltip contentStyle={{ background: C.card, border: `1px solid ${C.border}`, fontSize: 11 }} formatter={v => fx(v, 5)} /><Legend wrapperStyle={{ fontSize: 11 }} />
  {refY != null && <ReferenceLine y={refY} stroke={C.dim} />}{ys.map((y, i) => <Line key={y.key} dataKey={y.key} name={y.name || y.key} stroke={y.color || colr(i)} dot={false} strokeWidth={1.6} isAnimationActive={false} connectNulls strokeDasharray={y.dash} />)}</LineChart></ResponsiveContainer></div>);
const Locked = ({ need, onUpgrade, what }) => (<LabSec title={`${what} needs the ${PLAN_NAME[need]} plan`} sub={need === "premium" ? "Premium is for organisations: options, bonds, yield curves and the portfolio monitor, with the organisation console." : "Pro opens risk, volatility, asset pricing, portfolio, time-series, credit and tail-risk methods."}>
  <button type="button" onClick={() => onUpgrade && onUpgrade(what, need)} style={{ ...btn(), padding: "8px 16px", fontSize: 12 }}>Request {PLAN_NAME[need]}</button></LabSec>);
const safe = (fn, setErr) => { try { setErr(""); return fn(); } catch (e) { console.error(e); setErr("That did not work: " + (e.message || e)); return null; } };

// ── data pool: named series with dates ──
const POOL_KEY = "eco_fe_pool_v1";
const loadPool = () => { try { const j = JSON.parse(localStorage.getItem(POOL_KEY) || "{}"); return j && typeof j === "object" ? j : {}; } catch { return {}; } };
const savePool = (p) => { try { const s = JSON.stringify(p); if (s.length < 4e6) localStorage.setItem(POOL_KEY, s); } catch { /* storage full or blocked */ } };
// align several series on common dates
const align = (pool, names) => { const S = names.map(n => pool[n]).filter(Boolean); if (!S.length) return { dates: [], cols: [] };
  const maps = S.map(s => new Map(s.dates.map((d, i) => [String(d), s.values[i]]))); const dates = S[0].dates.map(String).filter(d => maps.every(m => isFinite(m.get(d)))).sort();
  return { dates, cols: maps.map(m => dates.map(d => m.get(d))) }; };
// returns of a series on its own dates (prices → returns; returns pass through; levels → changes)
const retOf = (s, kind = "simple") => { if (!s) return { dates: [], r: [] }; if (s.type === "return") return { dates: s.dates, r: s.values.map(Number) };
  if (s.type === "level") return { dates: s.dates.slice(1), r: diff(s.values) }; return { dates: s.dates.slice(1), r: toReturns(s.values, kind) }; };
const alignedReturns = (pool, names, kind = "simple") => { const R = names.map(n => retOf(pool[n], kind)); const maps = R.map(x => new Map(x.dates.map((d, i) => [String(d), x.r[i]])));
  const dates = R.length ? R[0].dates.map(String).filter(d => maps.every(m => isFinite(m.get(d)))).sort() : []; return { dates, cols: maps.map(m => dates.map(d => m.get(d))) }; };
const demoPool = () => { const g = normalGen(rng(2026)); const n = 1260; const d0 = Date.UTC(2021, 0, 4); const dates = []; let t = d0; while (dates.length < n) { const day = new Date(t).getUTCDay(); if (day > 0 && day < 6) dates.push(new Date(t).toISOString().slice(0, 10)); t += 864e5; }
  let v = 1e-4; const mkt = []; for (let i = 0; i < n; i++) { const e = Math.sqrt(v) * g(); mkt.push(0.0004 + e); v = 2e-6 + 0.09 * e * e + 0.89 * v; }
  const px = (rets, p0) => { let p = p0; return rets.map(r => (p *= 1 + r)); }; const asset = (b, a, s) => mkt.map(m => a + b * m + s * g());
  const smb = mkt.map(() => 0.0001 + 0.004 * g()), hml = mkt.map(() => 0.00005 + 0.004 * g()); const A = asset(1.2, 0.0002, 0.01).map((r, i) => r + 0.3 * smb[i]), B = asset(0.8, 0.0001, 0.008).map((r, i) => r + 0.5 * hml[i]), Cc = asset(1.0, 0, 0.012);
  const pA = px(A, 50); const pB = pA.map((p, i) => 0.6 * p + 5 + 0.8 * g()); // cointegrated with A
  const mk = (name, values, type, note) => [name, { name, dates, values, type, source: "Demo (simulated)", note }];
  return Object.fromEntries([mk("DEMO_MKT", px(mkt, 100), "price"), mk("DEMO_A", pA, "price"), mk("DEMO_B", px(B, 30), "price"), mk("DEMO_C", px(Cc, 80), "price"), mk("DEMO_PAIR", pB, "price"),
    mk("SMB", smb, "return"), mk("HML", hml, "return"), mk("RF", mkt.map(() => 0.04 / 252), "return")]); };

// ════════════════ DATA TAB ════════════════
function DataTab({ pool, setPool, datasets, basket }) {
  const [tick, setTick] = useState("^GSPC, AAPL, MSFT"); const [intv, setIntv] = useState("1d"); const [y0, setY0] = useState(new Date().getFullYear() - 5); const [y1, setY1] = useState(new Date().getFullYear());
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const dsList = Object.values(datasets || {});
  const [dsId, setDsId] = useState(""); const ds = (datasets || {})[dsId]; const [dCol, setDCol] = useState(""); const [vCols, setVCols] = useState([]); const [vType, setVType] = useState("price"); const [paste, setPaste] = useState("");
  const add = (entries) => { setPool(p => { const n = { ...p }; entries.forEach(e => { n[e.name] = e; }); return n; }); };
  const fetchY = async () => { setBusy(true); setMsg(""); const tk = tick.split(/[,\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean).slice(0, 15); const got = [], miss = [];
    for (const t of tk) { const r = await fetchData("yahoo", { code: t, api: "yahoo" }, "US", Number(y0), Number(y1), { yahooInterval: intv }); if (r && r.length > 5) got.push({ name: t, dates: r.map(x => String(x.year)), values: r.map(x => x.value), type: "price", source: `Yahoo Finance (${intv})` }); else miss.push(t); }
    add(got); setBusy(false); setMsg(`${got.length} series added${miss.length ? `; no data for ${miss.join(", ")}` : ""}.`); };
  const fromDs = () => { if (!ds || !dCol || !vCols.length) { setMsg("Choose a dataset, its date column and at least one value column."); return; } const hi = ds.headers.indexOf(dCol);
    const rows = ds.rows.filter(r => r[hi] != null && r[hi] !== "").sort((a, b) => String(a[hi]).localeCompare(String(b[hi])));
    add(vCols.map(c => { const ci = ds.headers.indexOf(c); const pr = rows.map(r => [String(r[hi]), parseFloat(r[ci])]).filter(x => isFinite(x[1])); return { name: `${c}`, dates: pr.map(x => x[0]), values: pr.map(x => x[1]), type: vType, source: `Dataset: ${ds.name}` }; }));
    setMsg(`${vCols.length} series added from ${ds.name}.`); };
  const fromPaste = () => { const t = parseCSV(paste); if (!t || !t.headers || t.headers.length < 2) { setMsg("Paste a table with a date column first, then one or more value columns."); return; }
    const rows = [...t.rows].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    add(t.headers.slice(1).map((h, j) => { const pr = rows.map(r => [String(r[0]), parseFloat(r[j + 1])]).filter(x => isFinite(x[1])); return { name: h, dates: pr.map(x => x[0]), values: pr.map(x => x[1]), type: vType, source: "Pasted" }; })); setMsg(`${t.headers.length - 1} series added.`); };
  const fromBasket = () => { const e = (basket || []).filter(b => b.data && b.data.length > 3).map(b => ({ name: b.name.slice(0, 40), dates: b.data.filter(d => d.value != null).map(d => String(d.year)), values: b.data.filter(d => d.value != null).map(d => d.value), type: /yahoo/i.test(b.source || "") ? "price" : "level", source: `Chart: ${b.source || ""}` })); add(e); setMsg(e.length ? `${e.length} series added from the chart.` : "The chart has no series yet."); };
  const names = Object.keys(pool);
  return (<div style={{ display: "grid", gap: 14 }}>
    <LabNote>Add the series you want to study. Prices are turned into returns automatically. Each method then lets you pick from this list. Your list is kept on this device.</LabNote>
    <LabSec title="Market prices (Yahoo Finance)" sub="Stocks, indices (^GSPC, ^IXIC), ETFs, currencies (GHS=X, EURUSD=X), crypto (BTC-USD), futures (CL=F, GC=F)">
      <Grid><LabField label="Tickers" hint="comma separated"><input value={tick} onChange={e => setTick(e.target.value)} style={{ ...inp, width: "100%" }} /></LabField>
        <Pick label="Frequency" value={intv} onChange={setIntv} options={[["1d", "Daily"], ["1wk", "Weekly"], ["1mo", "Monthly"]]} /><Num label="From year" value={y0} onChange={setY0} /><Num label="To year" value={y1} onChange={setY1} /></Grid>
      <Run busy={busy} onClick={fetchY}>Fetch prices</Run></LabSec>
    <LabSec title="From your datasets" sub="Any table in your Data Workbench with a date column">
      <Grid><Pick label="Dataset" value={dsId} onChange={(v) => { setDsId(v); setDCol(""); setVCols([]); }} options={[["", dsList.length ? "Choose…" : "No datasets yet"], ...dsList.map(d => [d.id, d.name])]} />
        {ds && <Pick label="Date column" value={dCol} onChange={setDCol} options={[["", "Choose…"], ...ds.headers.map(h => [h, h])]} />}
        <Pick label="Values are" value={vType} onChange={setVType} options={[["price", "Prices"], ["return", "Returns (decimals)"], ["level", "Levels (rates, spreads)"]]} /></Grid>
      {ds && <Multi label="Value columns" names={ds.headers.filter(h => h !== dCol)} value={vCols} onChange={setVCols} />}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><Run onClick={fromDs}>Add columns</Run><button type="button" onClick={fromBasket} style={{ ...pill(false), fontSize: 12 }}>Add the series on the main chart</button></div></LabSec>
    <LabSec title="Paste a table" sub="First column dates, then one column per series (CSV or tab separated, with a header row)">
      <textarea aria-label="Pasted table" value={paste} onChange={e => setPaste(e.target.value)} rows={4} placeholder={"date,BOND_A,BOND_B\n2024-01-31,98.2,101.5"} style={{ ...inp, width: "100%", fontFamily: C.mono, fontSize: 12 }} />
      <Run onClick={fromPaste}>Add pasted series</Run></LabSec>
    <LabSec title={`Your series (${names.length})`} right={<div style={{ display: "flex", gap: 6 }}><button type="button" onClick={() => setPool(p => ({ ...p, ...demoPool() }))} style={{ ...pill(false, C.teal), fontSize: 11 }}>Add demo market data</button>{names.length > 0 && <button type="button" onClick={() => { if (window.confirm("Remove every series from this list?")) setPool({}); }} style={{ ...pill(false, C.red), fontSize: 11 }}>Clear all</button>}</div>}>
      {msg && <div role="status" style={{ fontSize: 12, color: C.mid, marginBottom: 6 }}>{msg}</div>}
      {names.length ? <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse" }}><thead><tr>{["Series", "Type", "Observations", "From", "To", "Frequency", "Source", ""].map(h => <th key={h} scope="col" style={thS}>{h}</th>)}</tr></thead>
        <tbody>{names.map(n => { const s = pool[n]; return <tr key={n}><td style={tdS}>{n}</td><td style={tdS}><select aria-label={`Type of ${n}`} value={s.type} onChange={e => setPool(p => ({ ...p, [n]: { ...s, type: e.target.value } }))} style={{ ...sel, padding: "2px 4px", fontSize: 11 }}><option value="price">Price</option><option value="return">Return</option><option value="level">Level</option></select></td>
          <td style={tdN}>{s.values.length}</td><td style={tdS}>{s.dates[0]}</td><td style={tdS}>{s.dates[s.dates.length - 1]}</td><td style={tdS}>{freqName(periodsPerYear(s.dates))}</td><td style={tdS}>{s.source}</td>
          <td style={tdS}><button type="button" aria-label={`Remove ${n}`} onClick={() => setPool(p => { const q = { ...p }; delete q[n]; return q; })} style={{ background: "none", border: "none", color: C.red, cursor: "pointer" }}>✕</button></td></tr>; })}</tbody></table></div>
        : <div style={{ fontSize: 12, color: C.dim }}>No series yet. Fetch prices above, or press Add demo market data to try every method.</div>}</LabSec></div>);
}

// ════════════════ RETURNS & RISK (1–7) ════════════════
function PerfTab({ pool, tier, onUpgrade, onSave }) {
  const names = Object.keys(pool); const [sel1, setSel1] = useState([]); const [bench, setBench] = useState(""); const [rf, setRf] = useState(0.04); const [kind, setKind] = useState("simple"); const [err, setErr] = useState("");
  const [res, setRes] = useState(null); const [lvl, setLvl] = useState(0.99); const [hor, setHor] = useState(1); const [win, setWin] = useState(250); const [vr, setVr] = useState(null); const [vs, setVs] = useState("");
  useEffect(() => { if (!sel1.length && names.length) setSel1(names.slice(0, Math.min(3, names.length))); if (!vs && names.length) setVs(names[0]); }, [names.join("|")]);
  const run = () => safe(() => { const rows = [], cum = new Map(), dds = []; let ddFirst = null;
    for (const n of sel1) { const { dates, r } = retOf(pool[n], kind); const ppy = periodsPerYear(pool[n].dates); let b = null; if (bench && bench !== n) { const a = alignedReturns(pool, [n, bench], kind); b = { r: a.cols[0], b: a.cols[1] }; }
      const p = performance(b ? b.r : r, { ppy, rf, bench: b ? b.b : null }); if (!p) continue;
      rows.push({ Series: n, Frequency: freqName(ppy), Obs: p.n, "Total return": p.totalReturn, CAGR: p.cagr, "Annual vol": p.vol, Sharpe: p.sharpe, Sortino: p.sortino, Calmar: p.calmar, "Max drawdown": p.maxDD, Skew: p.skew, "Excess kurtosis": p.exKurt, "Best period": p.best, "Worst period": p.worst, "Hit rate": p.hitRate, ...(b ? { "Information ratio": p.informationRatio, "Tracking error": p.trackingError } : {}) });
      const c = cumulative(r, kind); dates.forEach((d, i) => { const o = cum.get(d) || { x: d }; o[n] = c[i]; cum.set(d, o); });
      const D = drawdowns([1, ...c.map(v => 1 + v)], [pool[n].dates[0], ...dates]); dds.push({ Series: n, "Max drawdown": D.maxDD, Peak: D.peak, Trough: D.trough, Recovered: D.recovery || "not yet", "Periods to trough": D.periodsToTrough, "Periods to recover": D.periodsToRecover ?? "—" }); if (!ddFirst) ddFirst = { n, D, dates: [pool[n].dates[0], ...dates] }; }
    setRes({ rows, cum: [...cum.values()].sort((a, b) => String(a.x).localeCompare(String(b.x))), dds, ddFirst }); }, setErr);
  const runVaR = () => safe(() => { const { r } = retOf(pool[vs], kind); const methods = ["historical", "parametric", "cornish-fisher", "montecarlo"]; const tab = []; for (const L of [0.95, 0.99, Number(lvl)].filter((v, i, a) => a.indexOf(v) === i)) for (const m of methods) { const q = varES(r, { level: L, method: m, horizon: Number(hor) || 1 }); tab.push({ Confidence: pc(L, 1), Method: m, VaR: q.VaR, "Expected shortfall": q.ES }); }
    const bt = varBacktest(r, { level: Number(lvl), window: Number(win) }); setVr({ tab, bt, n: vs }); }, setErr);
  const pfmt = { "Total return": pc, CAGR: pc, "Annual vol": pc, "Max drawdown": pc, "Best period": pc, "Worst period": pc, "Hit rate": pc, "Tracking error": pc };
  return (<div style={{ display: "grid", gap: 14 }}>
    <LabSec title="Performance, risk-adjusted ratios and drawdowns" sub="Methods 1–4: returns, annualised volatility, Sharpe, Sortino, Calmar, information ratio, maximum drawdown and recovery">
      <Multi label="Series" names={names} value={sel1} onChange={setSel1} />
      <Grid><Pick label="Benchmark (optional)" value={bench} onChange={setBench} options={[["", "None"], ...names.map(n => [n, n])]} /><Num label="Risk-free rate (annual)" value={rf} onChange={setRf} hint="0.04 = 4%" />
        <Pick label="Returns" value={kind} onChange={setKind} options={[["simple", "Simple"], ["log", "Log"]]} /></Grid>
      <Run onClick={run}>Calculate</Run><Err e={err} />
      {res && <><Tbl rows={res.rows} fmt={pfmt} /><Lines data={res.cum} ys={sel1.map(n => ({ key: n }))} refY={0} />
        <div style={{ fontSize: 12, color: C.mid, marginTop: 10 }}>Drawdowns</div><Tbl rows={res.dds} fmt={{ "Max drawdown": pc }} />
        {res.ddFirst && <><Lines data={res.ddFirst.D.series.map((v, i) => ({ x: res.ddFirst.dates[i], drawdown: v }))} ys={[{ key: "drawdown", name: `Drawdown of ${res.ddFirst.n}`, color: C.red }]} height={180} />
          <Tbl caption={`Five deepest drawdowns of ${res.ddFirst.n}`} rows={res.ddFirst.D.episodes.map(e => ({ Start: e.start, Trough: e.trough, End: e.end, Depth: e.depth, Periods: e.length }))} fmt={{ Depth: pc }} /></>}
        <ExportBar title="Performance" tables={[{ name: "Performance", rows: res.rows }, { name: "Drawdowns", rows: res.dds }]} onSave={onSave} saveTable={{ name: "Cumulative returns", table: { headers: ["date", ...sel1], rows: res.cum.map(r => [r.x, ...sel1.map(n => r[n] ?? "")]) } }} /></>}
    </LabSec>
    {!allowed(tier, "pro") ? <Locked need="pro" what="Value at Risk and backtesting" onUpgrade={onUpgrade} /> :
      <LabSec title="Value at Risk and Expected Shortfall" sub="Methods 5–7: historical, parametric (normal), Cornish-Fisher and Monte Carlo VaR; Expected Shortfall; Kupiec and Christoffersen backtests">
        <Grid><Pick label="Series" value={vs} onChange={setVs} options={names} /><Num label="Confidence" value={lvl} onChange={setLvl} hint="0.99" /><Num label="Horizon (periods)" value={hor} onChange={setHor} hint="√t scaling" /><Num label="Backtest window" value={win} onChange={setWin} /></Grid>
        <Run onClick={runVaR}>Estimate VaR</Run>
        {vr && <><LabNote>Losses are shown as positive numbers, as a share of the position for {vr.n}. A 1-period 99% VaR of 3% means the loss should exceed 3% in only 1 period out of 100.</LabNote><Tbl rows={vr.tab} fmt={{ VaR: pc, "Expected shortfall": pc }} />
          {vr.bt && <><Tbl caption={`Backtest of rolling ${vr.bt.method} VaR (${vr.bt.window} periods, ${pc(vr.bt.level, 0)})`} rows={[{ "Test periods": vr.bt.T, Violations: vr.bt.violations, Expected: vr.bt.expected, "Violation rate": vr.bt.rate, "Kupiec LR": vr.bt.LRuc, "Kupiec p": vr.bt.pUC, "Independence p": vr.bt.pInd, "Conditional coverage p": vr.bt.pCC }]} fmt={{ "Violation rate": pc }} />
            <LabNote tone={vr.bt.pCC < 0.05 ? "warn" : "info"}>{vr.bt.pCC < 0.05 ? "The VaR model fails the backtest at 5%: violations are too many, too few or come in clusters. Consider a GARCH-based VaR (Volatility tab)." : "The VaR model passes the backtest at 5%: the number and timing of violations are consistent with the chosen confidence."}</LabNote>
            <Lines data={vr.bt.path.map(p => ({ x: pool[vs].dates[p.t + 1] || p.t, return: p.ret, "−VaR": p.VaR }))} ys={[{ key: "return", color: C.mid }, { key: "−VaR", color: C.red }]} height={200} /></>}
          <ExportBar title="Value at Risk" tables={[{ name: "VaR and ES", rows: vr.tab }]} /></>}</LabSec>}</div>);
}

// ════════════════ VOLATILITY (8–11) ════════════════
function VolTab({ pool, onSave }) {
  const names = Object.keys(pool); const [s, setS] = useState(names[0] || ""); const [lam, setLam] = useState(0.94); const [mods, setMods] = useState(["garch", "gjr", "egarch"]); const [win, setWin] = useState(21); const [h, setH] = useState(20); const [res, setRes] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!s && names.length) setS(names[0]); }, [names.join("|")]);
  const run = () => { setBusy(true); setTimeout(() => { safe(() => { const { dates, r } = retOf(pool[s], "log"); const ppy = periodsPerYear(pool[s].dates); const ew = ewmaVol(r, { lambda: Number(lam), ppy });
    const fits = mods.map(m => garchFit(r, { model: m, ppy, horizon: Number(h) })); const rv = realizedVol(r, dates, { window: Number(win), ppy }); const rvMap = new Map(rv.map(x => [String(x.date), x.rv]));
    const chart = dates.map((d, i) => ({ x: d, EWMA: ew.annualVol[i], ...Object.fromEntries(fits.map(f => [f.model.toUpperCase(), f.condVol[i]])), Realised: rvMap.get(String(d)) ?? null }));
    const fc = Array.from({ length: Number(h) }, (_, i) => ({ "Periods ahead": i + 1, ...Object.fromEntries(fits.map(f => [f.model.toUpperCase(), f.forecast[i]])), EWMA: ew.next }));
    setRes({ fits, chart, fc, ew, ppy }); }, setErr); setBusy(false); }, 30); };
  return (<LabSec title="Volatility models" sub="Methods 8–11: EWMA (RiskMetrics), GARCH(1,1), GJR-GARCH and EGARCH by maximum likelihood, and realised volatility">
    <Grid><Pick label="Series" value={s} onChange={setS} options={names} /><Num label="EWMA λ" value={lam} onChange={setLam} hint="0.94 daily" /><Num label="Realised-vol window" value={win} onChange={setWin} /><Num label="Forecast horizon" value={h} onChange={setH} /></Grid>
    <Multi label="GARCH models" names={["garch", "gjr", "egarch"]} value={mods} onChange={setMods} />
    <Run busy={busy} onClick={run}>Fit models</Run><Err e={err} />
    {res && <><Tbl rows={res.fits.map(f => ({ Model: f.model.toUpperCase(), ...Object.fromEntries(f.params.map(p => [p.name, p.value])), Persistence: f.persistence, "Half-life (periods)": f.halfLife, "Long-run vol (annual)": f.longRunVol, "Log-likelihood": f.ll, AIC: f.aic, BIC: f.bic }))} fmt={{ "Long-run vol (annual)": pc, omega: v => fx(v, 7) }} />
      <Tbl caption="Standard errors and t-statistics" rows={res.fits.flatMap(f => f.params.map(p => ({ Model: f.model.toUpperCase(), Parameter: p.name, Estimate: p.value, "Std. error": p.se, t: p.t })))} fmt={{ Estimate: v => fx(v, 6) }} />
      <LabNote>Best fit by AIC: <strong>{res.fits.length ? res.fits.reduce((b, f) => (f.aic < b.aic ? f : b)).model.toUpperCase() : "—"}</strong>. In GJR a positive gamma, and in EGARCH a negative gamma, mean bad news raises volatility more than good news. Volatility is annualised ({freqName(res.ppy)} data).</LabNote>
      <Lines data={res.chart} ys={[...res.fits.map(f => ({ key: f.model.toUpperCase() })), { key: "EWMA", dash: "4 3" }, { key: "Realised", color: C.dim }]} />
      <Tbl caption="Volatility forecasts (annualised)" rows={res.fc} fmt={Object.fromEntries(["GARCH", "GJR", "EGARCH", "EWMA"].map(k => [k, pc]))} max={60} />
      <ExportBar title="Volatility" tables={[{ name: "Models", rows: res.fits.map(f => ({ model: f.model, ...Object.fromEntries(f.params.map(p => [p.name, p.value])), persistence: f.persistence, aic: f.aic })) }, { name: "Forecasts", rows: res.fc }]} onSave={onSave} saveTable={{ name: `Volatility ${s}`, table: { headers: Object.keys(res.chart[0]), rows: res.chart.map(r => Object.values(r).map(v => v ?? "")) } }} /></>}</LabSec>);
}

// ════════════════ ASSET PRICING (12–15) ════════════════
function PriceTab({ pool }) {
  const names = Object.keys(pool); const [a, setA] = useState(""); const [m, setM] = useState(""); const [rfS, setRfS] = useState(""); const [rfC, setRfC] = useState(0.04); const [win, setWin] = useState(60); const [se, setSe] = useState("nw"); const [cap, setCap] = useState(null); const [err, setErr] = useState("");
  const [facs, setFacs] = useState([]); const [fm, setFm] = useState(null); const [assets, setAssets] = useState([]); const [fmb, setFmb] = useState(null); const [ev, setEv] = useState(""); const [est, setEst] = useState("-250,-11"); const [ew, setEw] = useState("-5,5"); const [es, setEs] = useState(null);
  useEffect(() => { if (names.length && !a) { setA(names.find(n => !/MKT|\^/.test(n)) || names[0]); setM(names.find(n => /MKT|\^GSPC|SPY/.test(n)) || names[0]); } }, [names.join("|")]);
  const runCapm = () => safe(() => { const nm = [a, m, ...(rfS ? [rfS] : [])]; const al = alignedReturns(pool, nm); const ppy = periodsPerYear(al.dates); const rf = rfS ? al.cols[2] : al.cols[0].map(() => Number(rfC) / ppy);
    const r = capm(al.cols[0], al.cols[1], { rf, ppy, se, window: Number(win), dates: al.dates }); if (!r) throw new Error("not enough overlapping data"); setCap({ r, ppy }); }, setErr);
  const runFm = () => safe(() => { if (!facs.length) throw new Error("choose at least one factor"); const nm = [a, ...facs, ...(rfS ? [rfS] : [])]; const al = alignedReturns(pool, nm); const ppy = periodsPerYear(al.dates); const rf = rfS ? al.cols[al.cols.length - 1] : al.cols[0].map(() => Number(rfC) / ppy);
    const y = al.cols[0].map((v, i) => v - rf[i]); const X = al.cols.slice(1, 1 + facs.length).map((c, j) => (/MKT|\^|SPY/.test(facs[j]) ? c.map((v, i) => v - rf[i]) : c)); const r = factorModel(y, X, facs, { se }); if (!r) throw new Error("estimation failed"); setFm({ r, ppy }); }, setErr);
  const runFmb = () => safe(() => { if (assets.length < 3 || !facs.length) throw new Error("choose at least three assets and one factor"); const al = alignedReturns(pool, [...assets, ...facs]); const r = famaMacBeth(assets.map((n, i) => ({ name: n, ret: al.cols[i] })), al.cols.slice(assets.length), facs, { nwLags: 3 }); if (r.error) throw new Error(r.error); setFmb(r); }, setErr);
  const runEs = () => safe(() => { const al = alignedReturns(pool, [a, m]); const evs = ev.split(/[,\s;]+/).map(s => s.trim()).filter(Boolean); if (!evs.length) throw new Error("type at least one event date"); const p = (s) => s.split(",").map(Number);
    setEs(eventStudy(al.cols[0], al.cols[1], al.dates, evs, { est: p(est), win: p(ew) })); }, setErr);
  return (<div style={{ display: "grid", gap: 14 }}>
    <LabSec title="CAPM: beta, alpha and rolling beta" sub="Method 12. Excess returns of the asset on excess market returns; Newey-West standard errors by default">
      <Grid><Pick label="Asset" value={a} onChange={setA} options={names} /><Pick label="Market" value={m} onChange={setM} options={names} /><Pick label="Risk-free series" value={rfS} onChange={setRfS} options={[["", "Use a constant"], ...names.map(n => [n, n])]} />{!rfS && <Num label="Risk-free rate (annual)" value={rfC} onChange={setRfC} />}
        <Num label="Rolling window" value={win} onChange={setWin} hint="0 = off" /><Pick label="Standard errors" value={se} onChange={setSe} options={[["nw", "Newey-West"], ["hc1", "Robust (HC1)"], ["classic", "Classical"]]} /></Grid>
      <Run onClick={runCapm}>Estimate CAPM</Run><Err e={err} />
      {cap && <><Tbl rows={cap.r.model.names.map((n, i) => ({ Term: n, Estimate: cap.r.model.b[i], "Std. error": cap.r.model.se[i], t: cap.r.model.t[i], p: cap.r.model.p[i] }))} />
        <Tbl rows={[{ "Beta": cap.r.beta, "Alpha (annual)": cap.r.alphaAnnual, "R²": cap.r.r2, "Treynor ratio": cap.r.treynor, "Systematic share of risk": cap.r.systematicShare, "Idiosyncratic vol": cap.r.idioVol, Obs: cap.r.n }]} fmt={{ "Alpha (annual)": pc, "Systematic share of risk": pc, "Idiosyncratic vol": pc }} />
        {cap.r.rolling && <Lines data={cap.r.rolling.map(r => ({ x: r.date, beta: r.beta }))} ys={[{ key: "beta", name: `Rolling ${win}-period beta` }]} refY={1} height={200} />}
        <ExportBar title="CAPM" tables={[{ name: "CAPM", rows: cap.r.model.names.map((n, i) => ({ term: n, estimate: cap.r.model.b[i], se: cap.r.model.se[i], t: cap.r.model.t[i], p: cap.r.model.p[i] })) }, ...(cap.r.rolling ? [{ name: "Rolling beta", rows: cap.r.rolling }] : [])]} /></>}</LabSec>
    <LabSec title="Factor models: Fama-French 3 and 5 factor, Carhart momentum" sub="Method 13. Add factor return series (MKT, SMB, HML, RMW, CMA, MOM from the Kenneth French data library, pasted or from a dataset). A factor named like the market is converted to excess returns">
      <Multi label="Factors" names={names.filter(n => n !== a)} value={facs} onChange={setFacs} /><Run onClick={runFm}>Estimate factor model</Run>
      {fm && <><Tbl rows={fm.r.names.map((n, i) => ({ Term: n, Estimate: fm.r.b[i], "Std. error": fm.r.se[i], t: fm.r.t[i], p: fm.r.p[i] }))} /><Tbl rows={[{ "R²": fm.r.r2, "Adjusted R²": fm.r.r2a, "Alpha (annual)": fm.r.b[0] * fm.ppy, Obs: fm.r.n }]} fmt={{ "Alpha (annual)": pc }} /></>}</LabSec>
    <LabSec title="Fama-MacBeth two-pass regression" sub="Method 14. First pass: each asset's betas; second pass: a cross-section regression every period. λ is the price of risk per period (Newey-West, 3 lags)">
      <Multi label="Test assets (3 or more)" names={names} value={assets} onChange={setAssets} /><div style={{ fontSize: 11, color: C.dim, marginBottom: 8 }}>Factors: the ones chosen above.</div><Run onClick={runFmb}>Run Fama-MacBeth</Run>
      {fmb && <><Tbl rows={fmb.lambdas.map(l => ({ Factor: l.name, "Price of risk λ": l.lambda, "Std. error": l.se, t: l.t, p: l.p }))} /><Tbl caption="First-pass betas" rows={fmb.betas} /></>}</LabSec>
    <LabSec title="Event study" sub="Method 15. Market-model abnormal returns (AR), cumulative abnormal returns (CAR), average across events (CAAR) with the standardised cross-sectional test">
      <LabField label="Event dates" hint="comma separated, e.g. 2018-03-22, 2018-07-06"><input value={ev} onChange={e => setEv(e.target.value)} style={{ ...inp, width: "100%" }} /></LabField>
      <Grid><LabField label="Estimation window" hint="periods before"><input value={est} onChange={e => setEst(e.target.value)} style={{ ...inp, width: "100%" }} /></LabField><LabField label="Event window" hint="around day 0"><input value={ew} onChange={e => setEw(e.target.value)} style={{ ...inp, width: "100%" }} /></LabField></Grid>
      <div style={{ fontSize: 11, color: C.dim, marginBottom: 8 }}>Asset and market: as chosen for CAPM above ({a} on {m}).</div><Run onClick={runEs}>Run event study</Run>
      {es && <><Tbl rows={es.events.map(e => e.error ? { Event: e.event, Note: e.error } : { Event: e.event, "Matched date": e.date, Beta: e.beta, "AR day 0": e.arDay0, CAR: e.car, "t(CAR)": e.tCAR, p: e.pCAR })} fmt={{ "AR day 0": pc, CAR: pc }} />
        {es.caar && <><Tbl rows={[{ Events: es.caar.events, CAAR: es.caar.CAAR, "Cross-sectional t": es.caar.tCross, "Standardised (BMP) t": es.caar.tBMP, p: es.caar.pBMP, "Positive CARs": es.caar.positive }]} fmt={{ CAAR: pc }} />
          <Lines data={es.caar.path.map(p => ({ x: p.k, AAR: p.aar, CAAR: p.caar }))} ys={[{ key: "AAR" }, { key: "CAAR" }]} refY={0} height={200} /></>}
        <ExportBar title="Event study" tables={[{ name: "Events", rows: es.events.map(({ path, ...r }) => r) }, ...(es.caar ? [{ name: "CAAR path", rows: es.caar.path }] : [])]} /></>}</LabSec></div>);
}

// ════════════════ PORTFOLIO (16–20) + monitor ════════════════
const MON_KEY = "eco_fe_monitor_v1";
function PortTab({ pool, tier, onUpgrade }) {
  const names = Object.keys(pool); const [assets, setAssets] = useState([]); const [rf, setRf] = useState(0.04); const [lo, setLo] = useState(true); const [mw, setMw] = useState(1); const [ef, setEf] = useState(null); const [rp, setRp] = useState(null); const [err, setErr] = useState("");
  const [views, setViews] = useState([{ a: "", b: "", q: 0.05, conf: 0.5 }]); const [bl, setBl] = useState(null); const [att, setAtt] = useState([{ segment: "Equities", wp: 0.6, wb: 0.5, rp: 0.1, rb: 0.08 }, { segment: "Bonds", wp: 0.4, wb: 0.5, rp: 0.03, rb: 0.04 }]); const [br, setBr] = useState(null); const [ct, setCt] = useState(null);
  const [mons, setMons] = useState(() => { try { return JSON.parse(localStorage.getItem(MON_KEY) || "[]"); } catch { return []; } }); const [mname, setMname] = useState("");
  useEffect(() => { if (!assets.length && names.length) setAssets(names.filter(n => pool[n].type === "price").slice(0, 4)); }, [names.join("|")]);
  const data = () => { if (assets.length < 2) throw new Error("choose at least two assets"); const al = alignedReturns(pool, assets); if (al.dates.length < 20) throw new Error("too few common dates"); return { ...al, ppy: periodsPerYear(al.dates) }; };
  const run = () => safe(() => { const d = data(); const r = efficientFrontier(d.cols, assets, { ppy: d.ppy, rf: Number(rf), longOnly: lo, maxWeight: Number(mw) || 1 }); if (r.error) throw new Error(r.error); setEf(r); setRp(riskParity(d.cols, assets, { ppy: d.ppy }));
    setCt(contributions(d.cols.map(c => c.map(v => v * d.ppy)), assets, r.maxSharpe.weights.map(w => w.w))); }, setErr);
  const runBl = () => safe(() => { const d = data(); const V = views.filter(v => v.a).map(v => ({ assets: v.b ? { [v.a]: 1, [v.b]: -1 } : { [v.a]: 1 }, q: Number(v.q), conf: Number(v.conf) })); const r = blackLitterman(d.cols, assets, { ppy: d.ppy, views: V, rf: Number(rf) }); if (r.error) throw new Error(r.error); setBl(r); }, setErr);
  const saveMon = (wts) => { const m = { id: Date.now(), name: mname || `Portfolio ${mons.length + 1}`, saved: new Date().toISOString().slice(0, 10), weights: wts.map(w => ({ name: w.name, w: w.w, p0: pool[w.name]?.values[pool[w.name].values.length - 1] })) }; const n = [...mons, m]; setMons(n); try { localStorage.setItem(MON_KEY, JSON.stringify(n)); } catch { /* blocked */ } };
  const wRows = (p) => p.weights.map((w, i) => ({ Asset: w.name, Weight: w.w, "Risk contribution": p.riskContrib[i]?.share }));
  const front = ef ? [...ef.frontier.map(p => ({ vol: p.vol, ret: p.ret, kind: "Frontier" }))] : [];
  return (<div style={{ display: "grid", gap: 14 }}>
    <LabSec title="Efficient frontier, minimum variance and maximum Sharpe" sub="Methods 16–18: Markowitz mean-variance, the two optimal portfolios and risk parity (equal risk contribution)">
      <Multi label="Assets" names={names} value={assets} onChange={setAssets} />
      <Grid><Num label="Risk-free rate (annual)" value={rf} onChange={setRf} /><Pick label="Short selling" value={lo ? "no" : "yes"} onChange={v => setLo(v === "no")} options={[["no", "Not allowed (long only)"], ["yes", "Allowed"]]} />{lo && <Num label="Maximum weight" value={mw} onChange={setMw} hint="1 = no cap" />}</Grid>
      <Run onClick={run}>Optimise</Run><Err e={err} />
      {ef && <><div style={{ width: "100%", height: 300, marginTop: 10 }}><ResponsiveContainer><ScatterChart margin={{ top: 8, right: 16, bottom: 20, left: 4 }}><CartesianGrid stroke={C.border} strokeDasharray="3 3" />
          <XAxis type="number" dataKey="vol" name="Volatility" tickFormatter={v => pc(v, 0)} tick={{ fontSize: 10, fill: C.mid }} label={{ value: "Annual volatility", position: "insideBottom", offset: -10, fontSize: 11, fill: C.mid }} /><YAxis type="number" dataKey="ret" name="Return" tickFormatter={v => pc(v, 0)} tick={{ fontSize: 10, fill: C.mid }} /><ZAxis range={[40, 40]} />
          <Tooltip formatter={(v) => pc(v)} contentStyle={{ background: C.card, border: `1px solid ${C.border}`, fontSize: 11 }} /><Legend wrapperStyle={{ fontSize: 11 }} />
          <Scatter name="Efficient frontier" data={front} fill={colr(0)} line shape="circle" /><Scatter name="Assets" data={ef.assets.map(a => ({ vol: a.vol, ret: a.ret, name: a.name }))} fill={colr(3)} />
          <Scatter name="Minimum variance" data={[{ vol: ef.minVar.vol, ret: ef.minVar.ret }]} fill={colr(2)} shape="diamond" /><Scatter name="Maximum Sharpe" data={[{ vol: ef.maxSharpe.vol, ret: ef.maxSharpe.ret }]} fill={colr(1)} shape="star" /><Scatter name="Risk parity" data={rp ? [{ vol: rp.vol, ret: rp.ret }] : []} fill={colr(4)} shape="triangle" />
        </ScatterChart></ResponsiveContainer></div>
        <Tbl rows={[["Minimum variance", ef.minVar], ["Maximum Sharpe", ef.maxSharpe], ["Equal weight", ef.equal], ...(rp ? [["Risk parity", rp]] : [])].map(([n, p]) => ({ Portfolio: n, "Expected return": p.ret, Volatility: p.vol, Sharpe: p.sharpe, ...Object.fromEntries(p.weights.map(w => [w.name, w.w])) }))} fmt={{ "Expected return": pc, Volatility: pc, ...Object.fromEntries(assets.map(a => [a, pc])) }} />
        <Tbl caption="Maximum Sharpe weights and risk contributions" rows={wRows(ef.maxSharpe)} fmt={{ Weight: pc, "Risk contribution": pc }} />
        {rp && <Tbl caption="Risk parity weights and risk contributions" rows={wRows(rp)} fmt={{ Weight: pc, "Risk contribution": pc }} />}
        <ExportBar title="Portfolio" tables={[{ name: "Portfolios", rows: [["Minimum variance", ef.minVar], ["Maximum Sharpe", ef.maxSharpe], ...(rp ? [["Risk parity", rp]] : [])].map(([n, p]) => ({ portfolio: n, ret: p.ret, vol: p.vol, sharpe: p.sharpe, ...Object.fromEntries(p.weights.map(w => [w.name, w.w])) })) }, { name: "Frontier", rows: ef.frontier.map(p => ({ ret: p.ret, vol: p.vol, sharpe: p.sharpe })) }]} />
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: `1px solid ${C.border}` }}>{allowed(tier, "premium") ? <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}><input aria-label="Portfolio name" placeholder="Name for the monitor" value={mname} onChange={e => setMname(e.target.value)} style={{ ...inp, width: 220 }} />
          <button type="button" onClick={() => saveMon(ef.maxSharpe.weights)} style={{ ...pill(false, C.teal), fontSize: 12 }}>Monitor maximum Sharpe</button><button type="button" onClick={() => saveMon(ef.minVar.weights)} style={{ ...pill(false, C.teal), fontSize: 12 }}>Monitor minimum variance</button>{rp && <button type="button" onClick={() => saveMon(rp.weights)} style={{ ...pill(false, C.teal), fontSize: 12 }}>Monitor risk parity</button>}</div>
          : <span style={{ fontSize: 12, color: C.dim }}>Portfolio monitoring is part of Premium. <button type="button" onClick={() => onUpgrade && onUpgrade("Portfolio monitor", "premium")} style={{ background: "none", border: "none", color: C.gold, cursor: "pointer", textDecoration: "underline", fontSize: 12 }}>Request Premium</button></span>}</div></>}</LabSec>
    <LabSec title="Black-Litterman" sub="Method 19. Starts from market-implied returns (equal market weights, risk aversion 2.5, τ 0.05) and blends in your views. 'A minus B' views express relative performance">
      {views.map((v, i) => (<div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 1fr 110px 110px 30px", gap: 6, marginBottom: 6, alignItems: "end" }}>
        <Pick label={i ? "" : "Asset"} value={v.a} onChange={x => setViews(V => V.map((w, j) => (j === i ? { ...w, a: x } : w)))} options={[["", "—"], ...assets.map(n => [n, n])]} />
        <Pick label={i ? "" : "Minus (optional)"} value={v.b} onChange={x => setViews(V => V.map((w, j) => (j === i ? { ...w, b: x } : w)))} options={[["", "—"], ...assets.map(n => [n, n])]} />
        <Num label={i ? "" : "Return view"} value={v.q} onChange={x => setViews(V => V.map((w, j) => (j === i ? { ...w, q: x } : w)))} /><Num label={i ? "" : "Confidence"} value={v.conf} onChange={x => setViews(V => V.map((w, j) => (j === i ? { ...w, conf: x } : w)))} />
        <button type="button" aria-label="Remove view" onClick={() => setViews(V => V.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: C.red, cursor: "pointer", marginBottom: 14 }}>✕</button></div>))}
      <div style={{ display: "flex", gap: 8 }}><button type="button" onClick={() => setViews(V => [...V, { a: "", b: "", q: 0.02, conf: 0.5 }])} style={{ ...pill(false), fontSize: 12 }}>+ Add view</button><Run onClick={runBl}>Combine views</Run></div>
      {bl && <Tbl rows={bl.weights.map(w => ({ Asset: w.name, "Market weight": w.market, "Implied return": w.prior, "Posterior return": w.posterior, "Black-Litterman weight": w.blNormalised }))} fmt={{ "Market weight": pc, "Implied return": pc, "Posterior return": pc, "Black-Litterman weight": pc }} />}</LabSec>
    <LabSec title="Performance attribution" sub="Method 20. Brinson-Fachler: allocation, selection and interaction effects by segment; and each asset's contribution to the maximum-Sharpe portfolio's return">
      <div style={{ overflowX: "auto" }}><table style={{ borderCollapse: "collapse", width: "100%" }}><thead><tr>{["Segment", "Portfolio weight", "Benchmark weight", "Portfolio return", "Benchmark return", ""].map(h => <th key={h} scope="col" style={thS}>{h}</th>)}</tr></thead>
        <tbody>{att.map((r, i) => <tr key={i}>{["segment", "wp", "wb", "rp", "rb"].map(k => <td key={k} style={tdS}><input aria-label={`${k} row ${i + 1}`} value={r[k]} onChange={e => setAtt(A => A.map((x, j) => (j === i ? { ...x, [k]: k === "segment" ? e.target.value : e.target.value } : x)))} style={{ ...inp, width: k === "segment" ? 140 : 90, padding: "3px 6px" }} /></td>)}<td style={tdS}><button type="button" aria-label="Remove row" onClick={() => setAtt(A => A.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: C.red, cursor: "pointer" }}>✕</button></td></tr>)}</tbody></table></div>
      <div style={{ display: "flex", gap: 8, marginTop: 6 }}><button type="button" onClick={() => setAtt(A => [...A, { segment: "", wp: 0, wb: 0, rp: 0, rb: 0 }])} style={{ ...pill(false), fontSize: 12 }}>+ Add segment</button><Run onClick={() => setBr(brinson(att.map(r => ({ segment: r.segment, wp: +r.wp, wb: +r.wb, rp: +r.rp, rb: +r.rb }))))}>Attribute</Run></div>
      {br && <><Tbl rows={[...br.segments.map(s => ({ Segment: s.segment, Allocation: s.allocation, Selection: s.selection, Interaction: s.interaction, Total: s.total })), { Segment: "Total", Allocation: br.total.allocation, Selection: br.total.selection, Interaction: br.total.interaction, Total: br.total.active }]} fmt={{ Allocation: pc, Selection: pc, Interaction: pc, Total: pc }} />
        <LabNote>Portfolio return {pc(br.Rp)}, benchmark {pc(br.Rb)}, active return {pc(br.total.active)}.</LabNote></>}
      {ct && <Tbl caption="Return contribution in the maximum-Sharpe portfolio (annualised)" rows={ct.map(c => ({ Asset: c.name, Weight: c.weight, "Average return": c.avgReturn, Contribution: c.contribution, "Share of return": c.share }))} fmt={{ Weight: pc, "Average return": pc, Contribution: pc, "Share of return": pc }} />}</LabSec>
    {allowed(tier, "premium") && mons.length > 0 && <LabSec title="Portfolio monitor" sub="Premium. Value of each saved portfolio since it was saved, using the latest prices in your series list. Fetch prices again in the Data tab to update">
      <Tbl rows={mons.map(m => { let v = 0, ok = true; m.weights.forEach(w => { const s = pool[w.name]; const p1 = s ? s.values[s.values.length - 1] : null; if (!p1 || !w.p0) ok = false; else v += w.w * (p1 / w.p0); }); return { Portfolio: m.name, Saved: m.saved, Assets: m.weights.map(w => `${w.name} ${pc(w.w, 0)}`).join(", "), "Return since saved": ok ? v - 1 : null }; })} fmt={{ "Return since saved": pc }} />
      <button type="button" onClick={() => { setMons([]); try { localStorage.removeItem(MON_KEY); } catch { /* blocked */ } }} style={{ ...pill(false, C.red), fontSize: 11, marginTop: 8 }}>Remove all monitored portfolios</button></LabSec>}</div>);
}

// ════════════════ TIME SERIES (21–28) ════════════════
function TsTab({ pool, onSave }) {
  const names = Object.keys(pool); const [s, setS] = useState(names[0] || ""); const [x, setX] = useState(names[1] || ""); const [multi, setMulti] = useState([]); const [det, setDet] = useState("c"); const [on, setOn] = useState("level"); const [err, setErr] = useState(""); const [out, setOut] = useState({}); const [busy, setBusy] = useState("");
  const [ap, setAp] = useState({ auto: true, p: 1, d: 1, q: 0, h: 12 }); const [vp, setVp] = useState(0); const [pair, setPair] = useState(""); const [pt, setPt] = useState({ entry: 2, exit: 0.5 }); const [bk, setBk] = useState(""); const [gl, setGl] = useState(2);
  useEffect(() => { if (names.length && !s) { setS(names[0]); setX(names[1] || names[0]); } if (!multi.length && names.length > 1) setMulti(names.slice(0, 2)); }, [names.join("|")]);
  const levels = (n) => { const q = pool[n]; return q.type === "price" ? q.values.map(v => Math.log(v)) : q.values.map(Number); };
  const ser = (n) => (on === "return" ? retOf(pool[n], "log").r : levels(n)); const dts = (n) => (on === "return" ? pool[n].dates.slice(1) : pool[n].dates);
  const set = (k, v) => setOut(o => ({ ...o, [k]: v }));
  const go = (k, fn) => { setBusy(k); setTimeout(() => { safe(() => set(k, fn()), setErr); setBusy(""); }, 20); };
  const alignedLevels = (nm) => { const al = align(pool, nm); return { dates: al.dates, cols: al.cols.map((c, i) => (pool[nm[i]].type === "price" ? c.map(v => Math.log(v)) : c)) }; };
  return (<div style={{ display: "grid", gap: 14 }}>
    <LabSec title="Settings for this tab"><Grid><Pick label="Main series" value={s} onChange={setS} options={names} /><Pick label="Second series" value={x} onChange={setX} options={names} /><Pick label="Use" value={on} onChange={setOn} options={[["level", "Levels (log prices)"], ["return", "Returns"]]} /><Pick label="Deterministic terms" value={det} onChange={setDet} options={[["c", "Constant"], ["ct", "Constant and trend"]]} /></Grid><Err e={err} /></LabSec>
    <LabSec title="Unit root tests" sub="Method 21: ADF (lags by AIC), KPSS (null of stationarity) and Phillips-Perron, on the series and on its first difference">
      <Run busy={busy === "ur"} onClick={() => go("ur", () => { const y = ser(s); const dy = diff(y); return [["Series", y], ["First difference", dy]].flatMap(([lab, v]) => [adf(v, { det }), pp(v, { det }), kpss(v, { det })].map(t => ({ Data: lab, Test: t.test, Statistic: t.stat, "5% critical": t.cv["5%"], "p-value": t.p, Lags: t.lags, Conclusion: t.test === "KPSS" ? (t.stationary ? "stationary" : "not stationary") : t.unitRoot ? "unit root" : "stationary" }))); })}>Run tests</Run>
      {out.ur && <><Tbl rows={out.ur} /><LabNote>ADF and Phillips-Perron test the null of a unit root (reject = stationary); KPSS tests the null of stationarity. Prices usually have a unit root and returns do not.</LabNote></>}</LabSec>
    <LabSec title="ARIMA forecasting" sub="Method 22. Automatic order selection by BIC, or choose p, d, q. Conditional least squares, 95% intervals, Ljung-Box test on residuals">
      <Grid cols={6}><Pick label="Order" value={ap.auto ? "auto" : "manual"} onChange={v => setAp(a => ({ ...a, auto: v === "auto" }))} options={[["auto", "Automatic"], ["manual", "Choose"]]} />{!ap.auto && ["p", "d", "q"].map(k => <Num key={k} label={k} value={ap[k]} onChange={v => setAp(a => ({ ...a, [k]: v }))} />)}<Num label="Horizon" value={ap.h} onChange={v => setAp(a => ({ ...a, h: v }))} /></Grid>
      <Run busy={busy === "ar"} onClick={() => go("ar", () => { const y = pool[s].values.map(Number); const r = ap.auto ? autoArima(y, { h: Number(ap.h) }) : { best: arima(y, { p: +ap.p, d: +ap.d, q: +ap.q, h: +ap.h }), tried: [] }; if (r.best.error) throw new Error(r.best.error); return { ...r, dates: pool[s].dates }; })}>Fit and forecast</Run>
      {out.ar && (() => { const m = out.ar.best; const hist = pool[s].values.slice(-60).map((v, i, a) => ({ x: out.ar.dates[out.ar.dates.length - a.length + i], actual: v })); const fc = m.forecast.map(f => ({ x: `+${f.h}`, forecast: f.mean, lower: f.lo, upper: f.hi }));
        return (<><Tbl rows={[{ Model: `ARIMA(${m.p},${m.d},${m.q})`, "σ²": m.sigma2, AIC: m.aic, BIC: m.bic, "Ljung-Box Q": m.ljungBox.Q, "Ljung-Box p": m.ljungBox.p, Obs: m.n }]} /><Tbl rows={[...m.phi.map((v, i) => ({ Term: `AR(${i + 1})`, Estimate: v })), ...m.theta.map((v, i) => ({ Term: `MA(${i + 1})`, Estimate: v })), ...(m.constant ? [{ Term: "constant", Estimate: m.c }] : [])]} />
          <Lines data={[...hist, ...fc]} ys={[{ key: "actual" }, { key: "forecast", color: C.gold }, { key: "lower", dash: "3 3", color: C.dim }, { key: "upper", dash: "3 3", color: C.dim }]} />
          {out.ar.tried.length > 0 && <Tbl caption={`Models compared (best ${out.ar.by?.toUpperCase()} first)`} rows={out.ar.tried.slice(0, 8)} />}<ExportBar title="ARIMA forecast" tables={[{ name: "Forecast", rows: m.forecast }]} /></>); })()}</LabSec>
    <LabSec title="VAR, impulse responses and Granger causality" sub="Methods 23 and 25. Lag order by AIC/BIC, orthogonalised (Cholesky) impulse responses, forecast-error variance decomposition">
      <Multi label="Variables (order matters for the Cholesky ordering)" names={names} value={multi} onChange={setMulti} /><Grid><Num label="Lags" value={vp} onChange={setVp} hint="0 = choose by BIC" /><Num label="Granger lags" value={gl} onChange={setGl} /></Grid>
      <Run busy={busy === "var"} onClick={() => go("var", () => { if (multi.length < 2) throw new Error("choose two or more variables"); const al = on === "return" ? alignedReturns(pool, multi, "log") : alignedLevels(multi); const sel2 = varSelect(al.cols, multi, 8); const p = Number(vp) || sel2.bic || 1; const v = varFit(al.cols, multi, { p, h: 12 }); if (v.error) throw new Error(v.error);
        const gr = []; for (let i = 0; i < multi.length; i++) for (let j = 0; j < multi.length; j++) if (i !== j) { const g = granger(al.cols[i], al.cols[j], Number(gl)); gr.push({ Hypothesis: `${multi[j]} does not Granger-cause ${multi[i]}`, F: g.F, "p-value": g.p, Verdict: g.p < 0.05 ? "rejected: it helps predict" : "not rejected" }); } return { v, sel: sel2, gr }; })}>Estimate VAR</Run>
      {out.var && (() => { const keys = Object.keys(out.var.v.irf[0]).filter(k => k !== "h"); const pk = pair && keys.includes(pair) ? pair : keys[1] || keys[0];
        return (<><Tbl caption="Lag selection" rows={out.var.sel.table.map(r => ({ Lags: r.p, AIC: r.aic, BIC: r.bic, HQ: r.hq }))} /><LabNote>Using {out.var.v.p} lag(s). {out.var.v.radius < 1 ? "The VAR is stable." : "Warning: the VAR is not stable (largest root ≥ 1); use returns or differences."}</LabNote>
          <Pick label="Impulse → response" value={pk} onChange={setPair} options={keys} /><Lines data={out.var.v.irf.map(r => ({ x: r.h, [pk]: r[pk] }))} ys={[{ key: pk }]} refY={0} height={200} />
          <Tbl caption="Variance decomposition at 12 periods" rows={out.var.v.fevd} fmt={Object.fromEntries(multi.map(n => [`from ${n}`, pc]))} /><Tbl caption="Granger causality" rows={out.var.gr} />
          {out.var.v.eqs.map(e => <Tbl key={e.name} caption={`Equation for ${e.name} (R² ${fx(e.r2, 3)})`} rows={e.coefs.map(c => ({ Term: c.term, Estimate: c.b, "Std. error": c.se, t: c.t, p: c.p }))} />)}
          <ExportBar title="VAR" tables={[{ name: "Impulse responses", rows: out.var.v.irf }, { name: "Variance decomposition", rows: out.var.v.fevd }, { name: "Granger", rows: out.var.gr }]} /></>); })()}</LabSec>
    <LabSec title="Cointegration and pairs trading" sub="Method 24. Engle-Granger (two series), Johansen trace and maximum-eigenvalue tests (two or more), and a z-score pairs strategy on the main and second series">
      <Grid><Num label="Entry |z|" value={pt.entry} onChange={v => setPt(p => ({ ...p, entry: v }))} /><Num label="Exit |z|" value={pt.exit} onChange={v => setPt(p => ({ ...p, exit: v }))} /></Grid>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><Run busy={busy === "co"} onClick={() => go("co", () => { const al = alignedLevels([s, x]); const eg = engleGranger(al.cols[0], [al.cols[1]]); const jo = johansen(alignedLevels(multi.length > 1 ? multi : [s, x]).cols, multi.length > 1 ? multi : [s, x], { p: 2 }); const pr = pairsTrade(al.cols[0], al.cols[1], al.dates, { entry: +pt.entry, exit: +pt.exit }); return { eg, jo, pr }; })}>Test and backtest</Run></div>
      {out.co && <><Tbl caption={`Engle-Granger: ${s} on ${x}`} rows={[{ "Hedge ratio": out.co.eg.beta[1], "ADF on residuals": out.co.eg.adf.stat, "5% critical": out.co.eg.adf.cv["5%"], "p-value": out.co.eg.adf.p, Verdict: out.co.eg.cointegrated ? "cointegrated" : "not cointegrated" }]} />
        {!out.co.jo.error && <><Tbl caption={`Johansen (VAR lag 2): rank ${out.co.jo.rank}`} rows={out.co.jo.tests.map(t => ({ Hypothesis: t.r0, Eigenvalue: t.eigenvalue, Trace: t.trace, "Trace 5%": t.trace5, "Max-eigen": t.maxEig, "Max-eigen 5%": t.maxEig5, Reject: t.rejectTrace ? "yes" : "no" }))} /><Tbl caption="First cointegrating vector (normalised)" rows={out.co.jo.vectors[0].map(v => ({ Variable: v.name, Coefficient: v.coef }))} /></>}
        <Tbl caption="Pairs strategy (in spread units)" rows={[{ "Hedge ratio": out.co.pr.hedge, "Half-life of the spread (periods)": out.co.pr.halfLife, Trades: out.co.pr.trades, "Total P&L": out.co.pr.pnl, "Sharpe (daily basis)": out.co.pr.sharpe }]} />
        <Lines data={out.co.pr.path.map(p => ({ x: p.date, z: p.z }))} ys={[{ key: "z", name: "Spread z-score" }]} refY={0} height={200} /><Lines data={out.co.pr.path.map(p => ({ x: p.date, pnl: p.pnl }))} ys={[{ key: "pnl", name: "Cumulative P&L" }]} height={160} /></>}</LabSec>
    <LabSec title="Structural breaks" sub="Method 26. Chow test at a date you choose; Bai-Perron (breaks in the mean, chosen by BIC, 15% trimming) and the sup-F test for an unknown date">
      <LabField label="Chow test date (optional)"><input value={bk} onChange={e => setBk(e.target.value)} placeholder="e.g. 2020-03-02" style={{ ...inp, width: 220 }} /></LabField>
      <Run busy={busy === "bk"} onClick={() => go("bk", () => { const y = ser(s), d = dts(s); const b = baiPerron(y); if (b.error) throw new Error(b.error); let ch = null; if (bk) { const i = d.findIndex(v => String(v) >= bk); if (i > 5 && i < y.length - 5) ch = chow(y, [], i); } return { b, ch, d }; })}>Find breaks</Run>
      {out.bk && <><Tbl rows={out.bk.b.models.map(m => ({ Breaks: m.breaks, BIC: m.bic, "Break dates": m.at.map(i => out.bk.d[i]).join(", ") || "—" }))} /><Tbl caption="Segments of the chosen model" rows={out.bk.b.segments.map(g => ({ From: out.bk.d[g.from], To: out.bk.d[g.to], Mean: g.mean, "Std. dev.": g.sd, Obs: g.n }))} />
        <Tbl rows={[{ "sup-F": out.bk.b.supF, "At": out.bk.d[out.bk.b.supAt], "5% critical": out.bk.b.cvSup?.["5%"], ...(out.bk.ch ? { "Chow F": out.bk.ch.F, "Chow p": out.bk.ch.p } : {}) }]} /></>}</LabSec>
    <LabSec title="Markov regime switching" sub="Method 27. Two regimes with their own mean and volatility (Hamilton filter, EM); probability of the turbulent regime over time. Uses returns">
      <Run busy={busy === "ms"} onClick={() => go("ms", () => { const { dates, r } = retOf(pool[s], "log"); return { m: markovSwitch(r), dates }; })}>Estimate regimes</Run>
      {out.ms && <><Tbl rows={out.ms.m.states.map(t => ({ Regime: t.state, "Mean return": t.mean, Volatility: t.sd, "Probability of staying": t.stay, "Expected duration (periods)": t.duration, "Share of time": t.share }))} fmt={{ "Share of time": pc }} />
        <Lines data={out.ms.m.smoothed.map((p, i) => ({ x: out.ms.dates[i], "P(turbulent)": p }))} ys={[{ key: "P(turbulent)", color: C.red }]} height={200} />
        <ExportBar title="Regimes" tables={[{ name: "Regimes", rows: out.ms.m.states }]} onSave={onSave} saveTable={{ name: `Regime probabilities ${s}`, table: { headers: ["date", "p_turbulent"], rows: out.ms.m.smoothed.map((p, i) => [out.ms.dates[i], p]) } }} /></>}</LabSec>
    <LabSec title="Kalman filter: time-varying beta" sub="Method 28. Returns of the main series on the second series; beta follows a random walk. Smoothed path with the static OLS beta for comparison">
      <Run busy={busy === "kf"} onClick={() => go("kf", () => { const al = alignedReturns(pool, [s, x], "log"); return { k: kalmanBeta(al.cols[0], al.cols[1]), dates: al.dates }; })}>Run Kalman filter</Run>
      {out.kf && <><Tbl rows={[{ "Static beta": out.kf.k.staticBeta, "Latest beta": out.kf.k.smoothed[out.kf.k.smoothed.length - 1].beta, "Beta range": `${fx(Math.min(...out.kf.k.smoothed.map(v => v.beta)), 3)} to ${fx(Math.max(...out.kf.k.smoothed.map(v => v.beta)), 3)}`, "Noise variance": out.kf.k.Ve, "Beta drift variance": out.kf.k.Vw }]} />
        <Lines data={out.kf.k.smoothed.map((v, i) => ({ x: out.kf.dates[i], smoothed: v.beta, filtered: out.kf.k.filtered[i].beta }))} ys={[{ key: "smoothed" }, { key: "filtered", dash: "3 3" }]} refY={out.kf.k.staticBeta} height={220} /></>}</LabSec></div>);
}

// ════════════════ OPTIONS & BONDS (29–34) ════════════════
function DerivTab() {
  const [o, setO] = useState({ S: 100, K: 100, T: 1, r: 0.05, sigma: 0.2, q: 0, type: "call", price: 10.45, steps: 200, style: "european", barrier: 130, paths: 20000 }); const set = (k) => (v) => setO(x => ({ ...x, [k]: v }));
  const [b, setB] = useState({ face: 100, coupon: 0.05, years: 10, freq: 2, y: 0.05, price: "" }); const setb = (k) => (v) => setB(x => ({ ...x, [k]: v }));
  const [curve, setCurve] = useState("0.25,4.30\n0.5,4.25\n1,4.10\n2,3.95\n3,3.90\n5,3.95\n7,4.05\n10,4.20\n20,4.55\n30,4.50"); const [cm, setCm] = useState("ns"); const [cr, setCr] = useState(null); const [mc, setMc] = useState(null); const [err, setErr] = useState("");
  const num = { S: +o.S, K: +o.K, T: +o.T, r: +o.r, sigma: +o.sigma, q: +o.q, type: o.type };
  const g = useMemo(() => bs(num), [o.S, o.K, o.T, o.r, o.sigma, o.q, o.type]);
  const iv = useMemo(() => impliedVol({ ...num, price: +o.price }), [o.S, o.K, o.T, o.r, o.q, o.type, o.price]);
  const bin = useMemo(() => binomial({ ...num, steps: Math.min(2000, +o.steps || 200) }), [o.S, o.K, o.T, o.r, o.sigma, o.q, o.type, o.steps]);
  const bp = { face: +b.face, coupon: +b.coupon, years: +b.years, freq: +b.freq }; const yy = b.price !== "" ? bondYield(bp, +b.price) : +b.y; const br = bondRisk(bp, yy);
  const smile = useMemo(() => [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3].map(m => { const K = num.S * m; const p = bs({ ...num, K }); return { x: K.toFixed(0), call: p.price, put: bs({ ...num, K, type: "put" }).price }; }), [o.S, o.T, o.r, o.sigma, o.q]);
  return (<div style={{ display: "grid", gap: 14 }}>
    <LabSec title="Option inputs" sub="Shared by the calculators below. Rates and volatility are annual decimals; T in years"><Grid cols={7}><Num label="Spot S" value={o.S} onChange={set("S")} /><Num label="Strike K" value={o.K} onChange={set("K")} /><Num label="T (years)" value={o.T} onChange={set("T")} /><Num label="Rate r" value={o.r} onChange={set("r")} /><Num label="Volatility σ" value={o.sigma} onChange={set("sigma")} /><Num label="Dividend yield q" value={o.q} onChange={set("q")} /><Pick label="Type" value={o.type} onChange={set("type")} options={[["call", "Call"], ["put", "Put"]]} /></Grid></LabSec>
    <LabSec title="Black-Scholes price and Greeks" sub="Method 29"><Tbl rows={[{ Price: g.price, Delta: g.delta, Gamma: g.gamma, "Vega (per 1 vol pt)": g.vega, "Theta (per day)": g.theta, "Rho (per 1% rate)": g.rho, d1: g.d1, d2: g.d2 }]} />
      <Lines data={smile} ys={[{ key: "call" }, { key: "put" }]} height={180} /><div style={{ fontSize: 11, color: C.dim }}>Prices across strikes (x-axis) at the inputs above.</div></LabSec>
    <LabSec title="Implied volatility" sub="Method 30. The volatility that makes Black-Scholes match a market price"><Grid><Num label="Market price" value={o.price} onChange={set("price")} /></Grid>{iv.error ? <LabNote tone="warn">{iv.error}</LabNote> : <Tbl rows={[{ "Implied volatility": iv.iv, Iterations: iv.iterations }]} fmt={{ "Implied volatility": pc }} />}</LabSec>
    <LabSec title="Binomial tree (American options)" sub="Method 31. Cox-Ross-Rubinstein; the early-exercise premium is the American price minus the European price"><Grid><Num label="Steps" value={o.steps} onChange={set("steps")} /></Grid>{bin.error ? <Err e={bin.error} /> : <Tbl rows={[{ "American price": bin.price, "European (Black-Scholes)": bin.european, "Early-exercise premium": bin.earlyExercisePremium, "Up factor": bin.u, "Risk-neutral p": bin.p }]} />}</LabSec>
    <LabSec title="Monte Carlo simulation" sub="Method 32. Geometric Brownian motion with antithetic variates and a control variate: European, Asian (average price) and up-and-out barrier options">
      <Grid><Pick label="Payoff" value={o.style} onChange={set("style")} options={[["european", "European"], ["asian", "Asian (arithmetic average)"], ["barrier", "Up-and-out barrier"]]} />{o.style === "barrier" && <Num label="Barrier" value={o.barrier} onChange={set("barrier")} />}<Num label="Paths" value={o.paths} onChange={set("paths")} /></Grid>
      <Run onClick={() => safe(() => setMc(monteCarlo({ ...num, style: o.style, barrier: o.style === "barrier" ? +o.barrier : null, paths: Math.min(200000, +o.paths || 20000) })), setErr)}>Simulate</Run><Err e={err} />
      {mc && <><Tbl rows={[{ Price: mc.price, "Std. error": mc.se, "95% low": mc.lo, "95% high": mc.hi, Paths: mc.paths, "Variance removed": mc.varianceReduction, ...(mc.bs != null ? { "Black-Scholes": mc.bs } : {}) }]} fmt={{ "Variance removed": pc }} />
        <Lines data={mc.sample[0].map((_, t) => Object.fromEntries([["x", t], ...mc.sample.slice(0, 12).map((p, i) => [`p${i + 1}`, p[t]])]))} ys={mc.sample.slice(0, 12).map((_, i) => ({ key: `p${i + 1}`, name: i ? "" : "Sample paths" }))} height={200} /></>}</LabSec>
    <LabSec title="Bond pricing, yield, duration and convexity" sub="Method 33. Leave the price empty to price from the yield, or enter a price to solve for the yield to maturity">
      <Grid cols={6}><Num label="Face value" value={b.face} onChange={setb("face")} /><Num label="Coupon rate" value={b.coupon} onChange={setb("coupon")} /><Num label="Years" value={b.years} onChange={setb("years")} /><Pick label="Coupons per year" value={String(b.freq)} onChange={setb("freq")} options={[["1", "1"], ["2", "2"], ["4", "4"], ["12", "12"]]} /><Num label="Yield" value={b.y} onChange={setb("y")} /><Num label="Price (optional)" value={b.price} onChange={setb("price")} /></Grid>
      <Tbl rows={[{ Price: br.price, "Yield to maturity": br.yield, "Macaulay duration": br.macaulay, "Modified duration": br.modified, Convexity: br.convexity, DV01: br.dv01 }]} fmt={{ "Yield to maturity": pc }} />
      <Tbl caption="Price change for parallel yield shifts" rows={br.shocks.map(s => ({ "Shift (bp)": s.shift, "Exact price": s.exact, "Duration + convexity": s.approx, "Change": s.change }))} fmt={{ Change: pc }} /></LabSec>
    <LabSec title="Yield curve: Nelson-Siegel and Svensson" sub="Method 34. One maturity (years) and yield (%) per line; the example is illustrative. Paste US Treasury yields (FRED DGS1MO … DGS30) or Bank of Ghana bill and bond rates">
      <textarea aria-label="Maturities and yields" value={curve} onChange={e => setCurve(e.target.value)} rows={6} style={{ ...inp, width: "100%", fontFamily: C.mono, fontSize: 12 }} />
      <div style={{ display: "flex", gap: 8, alignItems: "end" }}><Pick label="Model" value={cm} onChange={setCm} options={[["ns", "Nelson-Siegel"], ["svensson", "Svensson"]]} /><Run onClick={() => safe(() => { const P = curve.split(/\n/).map(l => l.split(/[,\s\t]+/).map(Number)).filter(p => p.length >= 2 && isFinite(p[0]) && isFinite(p[1])); const r = fitCurve(P.map(p => p[0]), P.map(p => p[1]), { model: cm }); if (r.error) throw new Error(r.error); setCr(r); }, setErr)}>Fit curve</Run></div>
      {cr && <><Tbl rows={[{ ...cr.params, "R²": cr.r2, RMSE: cr.rmse }]} /><Lines data={cr.curve.map(c => ({ x: c.m.toFixed(2), fitted: c.fit, ...(cr.points.find(p => Math.abs(p.m - c.m) < (cr.curve[1].m - cr.curve[0].m) / 2) ? { actual: cr.points.find(p => Math.abs(p.m - c.m) < (cr.curve[1].m - cr.curve[0].m) / 2).actual } : {}) }))} ys={[{ key: "fitted" }, { key: "actual", color: C.gold }]} height={220} />
        <Tbl caption="Fitted yields at standard maturities" rows={[0.25, 0.5, 1, 2, 3, 5, 7, 10, 20, 30].map(m => ({ "Maturity (years)": m, "Fitted yield": cr.yAt(m) }))} /></>}</LabSec></div>);
}

// ════════════════ CREDIT & TAIL RISK (35–38) ════════════════
function CreditTab({ pool, datasets }) {
  const names = Object.keys(pool); const [m, setM] = useState({ E: 3, sigmaE: 0.8, D: 10, r: 0.05, T: 1 }); const setm = (k) => (v) => setM(x => ({ ...x, [k]: v })); const mr = merton({ E: +m.E, sigmaE: +m.sigmaE, D: +m.D, r: +m.r, T: +m.T });
  const dsList = Object.values(datasets || {}); const [dsId, setDsId] = useState(""); const ds = (datasets || {})[dsId]; const [yc, setYc] = useState(""); const [xc, setXc] = useState([]); const [link, setLink] = useState("logit"); const [bm, setBm] = useState(null);
  const [es, setEs] = useState(names[0] || ""); const [u, setU] = useState(0.95); const [ev, setEv] = useState(null); const [cs, setCs] = useState([]); const [cp, setCp] = useState(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  useEffect(() => { if (!es && names.length) setEs(names[0]); if (!cs.length && names.length > 1) setCs(names.filter(n => pool[n].type === "price").slice(0, 3)); }, [names.join("|")]);
  const runBin = () => safe(() => { if (!ds || !yc || !xc.length) throw new Error("choose a dataset, a 0/1 default column and predictors"); const yi = ds.headers.indexOf(yc), xi = xc.map(c => ds.headers.indexOf(c));
    const rows = ds.rows.map(r => [Number(r[yi]), ...xi.map(i => Number(r[i]))]).filter(r => r.every(isFinite) && (r[0] === 0 || r[0] === 1)); if (rows.length < 20) throw new Error("need at least 20 complete rows with a 0/1 outcome");
    const r = binaryModel(rows.map(r2 => r2[0]), xc.map((_, j) => rows.map(r2 => r2[j + 1])), xc, { link }); if (r.error) throw new Error(r.error); setBm(r); }, setErr);
  return (<div style={{ display: "grid", gap: 14 }}>
    <LabSec title="Merton model: distance to default" sub="Method 35. From equity value, equity volatility and debt, solve for the value and volatility of the firm's assets. Use any consistent unit (e.g. millions)">
      <Grid cols={5}><Num label="Equity value E" value={m.E} onChange={setm("E")} /><Num label="Equity volatility" value={m.sigmaE} onChange={setm("sigmaE")} /><Num label="Debt due D" value={m.D} onChange={setm("D")} /><Num label="Rate r" value={m.r} onChange={setm("r")} /><Num label="Horizon (years)" value={m.T} onChange={setm("T")} /></Grid>
      {mr.error ? <Err e={mr.error} /> : <Tbl rows={[{ "Asset value": mr.V, "Asset volatility": mr.sigmaV, "Distance to default": mr.DD, "Probability of default": mr.PD, Leverage: mr.leverage, "Credit spread": mr.spread }]} fmt={{ "Asset volatility": pc, "Probability of default": pc, Leverage: pc, "Credit spread": pc }} />}</LabSec>
    <LabSec title="Default prediction: logit and probit" sub="Method 36. A dataset with a 0/1 default column and firm or loan characteristics. Reports AUC (ranking power) and the KS statistic">
      <Grid><Pick label="Dataset" value={dsId} onChange={v => { setDsId(v); setYc(""); setXc([]); }} options={[["", dsList.length ? "Choose…" : "No datasets yet"], ...dsList.map(d => [d.id, d.name])]} />{ds && <Pick label="Default (0/1)" value={yc} onChange={setYc} options={[["", "Choose…"], ...ds.headers.map(h => [h, h])]} />}<Pick label="Model" value={link} onChange={setLink} options={[["logit", "Logit"], ["probit", "Probit"]]} /></Grid>
      {ds && <Multi label="Predictors" names={ds.headers.filter(h => h !== yc)} value={xc} onChange={setXc} />}<Run onClick={runBin}>Estimate</Run><Err e={err} />
      {bm && <><Tbl rows={bm.coefs.map(c => ({ Term: c.name, Estimate: c.b, "Std. error": c.se, z: c.z, p: c.p, ...(c.oddsRatio != null ? { "Odds ratio": c.oddsRatio } : {}) }))} /><Tbl rows={[{ Obs: bm.n, Defaults: bm.events, "Pseudo R²": bm.pseudoR2, AUC: bm.auc, KS: bm.ks, "Log-likelihood": bm.ll }]} /></>}</LabSec>
    <LabSec title="Extreme value theory: peaks over threshold" sub="Method 37. Generalised Pareto fit to losses beyond a high threshold; VaR and Expected Shortfall far in the tail">
      <Grid><Pick label="Series" value={es} onChange={setEs} options={names} /><Num label="Threshold quantile" value={u} onChange={setU} hint="0.90–0.97" /></Grid>
      <Run busy={busy === "evt"} onClick={() => { setBusy("evt"); setTimeout(() => { safe(() => { const r = evtPOT(retOf(pool[es], "log").r, { u: +u }); if (r.error) throw new Error(r.error); setEv(r); }, setErr); setBusy(""); }, 20); }}>Fit tail</Run>
      {ev && <><Tbl rows={[{ Threshold: ev.threshold, Exceedances: ev.exceedances, "Shape ξ": ev.xi, "ξ std. error": ev.seXi, "Scale β": ev.beta, Tail: ev.tail }]} /><Tbl rows={ev.estimates.map(e => ({ Confidence: pc(e.level, 1), "EVT VaR": e.VaR, "EVT Expected shortfall": e.ES, "Historical VaR": e.empirical }))} fmt={{ "EVT VaR": pc, "EVT Expected shortfall": pc, "Historical VaR": pc }} />
        <Lines data={ev.meanExcess.map(p => ({ x: fx(p.threshold, 4), "Mean excess": p.meanExcess }))} ys={[{ key: "Mean excess" }]} height={160} /><div style={{ fontSize: 11, color: C.dim }}>A mean-excess line that rises with the threshold points to a heavy tail (ξ &gt; 0).</div></>}</LabSec>
    <LabSec title="Copulas: assets crashing together" sub="Method 38. Gaussian and Student-t copulas on returns; tail dependence and the probability that all chosen assets fall below their 5% quantile at once">
      <Multi label="Assets (2–5)" names={names} value={cs} onChange={v => setCs(v.slice(0, 5))} />
      <Run busy={busy === "cop"} onClick={() => { setBusy("cop"); setTimeout(() => { safe(() => { if (cs.length < 2) throw new Error("choose two or more assets"); const al = alignedReturns(pool, cs, "log"); setCp(copulaFit(al.cols, cs)); }, setErr); setBusy(""); }, 20); }}>Fit copulas</Run>
      {cp && <><Tbl rows={cp.pairs.map(p => ({ Pair: p.pair, "Kendall τ": p.kendallTau, "Gaussian ρ": p.gaussRho, "t-copula ρ": p.tRho, "Tail dependence (t)": p.tailDependence, "Joint crash (data)": p.empiricalJointCrash, "If independent": p.independentJointCrash }))} fmt={{ "Joint crash (data)": pc, "If independent": pc }} />
        <Tbl rows={[{ "t degrees of freedom": cp.nu, "All fall below 5% (data)": cp.jointCrash.empirical, "Gaussian copula": cp.jointCrash.gaussian, "Student-t copula": cp.jointCrash.studentT }]} fmt={{ "All fall below 5% (data)": pc, "Gaussian copula": pc, "Student-t copula": pc }} />
        <LabNote>The Gaussian copula has no tail dependence, so it usually understates joint crashes; a low t degrees of freedom means strong tail dependence.</LabNote></>}</LabSec></div>);
}

// ════════════════ GUIDE ════════════════
const GUIDE = [
  ["Returns & risk", "free", [["1", "Simple and log returns, cumulative returns", "Turn prices into returns; log returns add up over time."], ["2", "Annualised and rolling volatility", "Standard deviation of returns scaled to a year."], ["3", "Sharpe, Sortino, Calmar, information ratio", "Return per unit of total, downside or drawdown risk, or of tracking error against a benchmark."], ["4", "Maximum drawdown and recovery", "Largest fall from a peak and how long it took to recover."]]],
  ["Returns & risk", "pro", [["5", "Value at Risk", "Historical, normal, Cornish-Fisher (skew and fat tails) and Monte Carlo."], ["6", "Expected Shortfall", "Average loss in the worst cases beyond VaR; preferred by Basel III."], ["7", "VaR backtesting", "Kupiec counts violations; Christoffersen checks they do not cluster."]]],
  ["Volatility", "pro", [["8", "EWMA", "RiskMetrics exponentially weighted volatility."], ["9", "GARCH(1,1)", "Volatility clustering, estimated by maximum likelihood, with forecasts."], ["10", "GJR-GARCH and EGARCH", "Asymmetric response: bad news raises volatility more."], ["11", "Realised volatility", "Rolling sum of squared returns."]]],
  ["Asset pricing", "pro", [["12", "CAPM", "Beta, alpha, Treynor ratio and rolling beta."], ["13", "Fama-French and Carhart", "Multi-factor regressions with Newey-West errors."], ["14", "Fama-MacBeth", "Prices of risk from cross-sectional regressions."], ["15", "Event study", "Abnormal returns around announcements, CAR and CAAR with tests."]]],
  ["Portfolio", "pro", [["16", "Efficient frontier", "Mean-variance portfolios, long-only or with short selling."], ["17", "Minimum variance and maximum Sharpe", "The two classic optimal portfolios."], ["18", "Risk parity", "Each asset contributes the same share of risk."], ["19", "Black-Litterman", "Market-implied returns blended with your views."], ["20", "Performance attribution", "Brinson-Fachler allocation, selection and interaction; return contributions."]]],
  ["Time series", "pro", [["21", "Unit root tests", "ADF, KPSS and Phillips-Perron."], ["22", "ARIMA", "Forecasts with intervals; automatic order selection."], ["23", "VAR and impulse responses", "How shocks spread between markets; variance decomposition."], ["24", "Cointegration and pairs trading", "Engle-Granger, Johansen, and a z-score spread strategy."], ["25", "Granger causality", "Whether one market helps predict another."], ["26", "Structural breaks", "Chow, Bai-Perron and sup-F tests."], ["27", "Markov regime switching", "Calm and turbulent regimes with their probabilities."], ["28", "Kalman filter", "Time-varying beta."]]],
  ["Options & bonds", "premium", [["29", "Black-Scholes and Greeks", "Prices and sensitivities of European options."], ["30", "Implied volatility", "The volatility implied by a market price."], ["31", "Binomial tree", "American options and the early-exercise premium."], ["32", "Monte Carlo", "European, Asian and barrier options with variance reduction."], ["33", "Bond analytics", "Price, yield, Macaulay and modified duration, convexity, DV01."], ["34", "Yield-curve fitting", "Nelson-Siegel and Svensson."]]],
  ["Credit & tail risk", "pro", [["35", "Merton distance to default", "Default probability from equity value and volatility."], ["36", "Logit and probit default models", "Which firms or loans default; AUC and KS."], ["37", "Extreme value theory", "Generalised Pareto tail for very rare losses."], ["38", "Copulas", "Tail dependence and joint-crash probabilities."]]]];
const Guide = ({ tier }) => (<div style={{ display: "grid", gap: 14 }}>{GUIDE.map(([sec, need, items], gi) => <LabSec key={gi} title={sec} right={<span style={{ fontSize: 11, color: allowed(tier, need) ? C.teal : C.dim }}>{PLAN_NAME[need]}{allowed(tier, need) ? " · included in your plan" : ""}</span>}>
  <Tbl rows={items.map(([n, t, d]) => ({ "#": n, Method: t, "What it gives": d }))} /></LabSec>)}
  <LabNote>Methods follow standard references: Engle (1982) and Bollerslev (1986) for GARCH; Glosten, Jagannathan and Runkle (1993); Nelson (1991); Fama and French (1993, 2015); Fama and MacBeth (1973); Markowitz (1952); Black and Litterman (1992); Brinson and Fachler (1985); Dickey and Fuller (1979); Kwiatkowski et al. (1992); Johansen (1991); Bai and Perron (2003); Hamilton (1989); Black and Scholes (1973); Cox, Ross and Rubinstein (1979); Nelson and Siegel (1987); Merton (1974); McNeil and Frey (2000). Critical values: MacKinnon (2010), Osterwald-Lenum (1992), Andrews (2003).</LabNote></div>);

// ════════════════ SHELL ════════════════
function FinanceLab({ onClose, tier = "free", onUpgrade, datasets, basket, onSave }) {
  const isMobile = useIsMobile(); const [tab, setTab] = useState("data"); const [full, setFull] = useState(false); const [pool, setPoolRaw] = useState(loadPool);
  const setPool = (f) => setPoolRaw(p => { const n = typeof f === "function" ? f(p) : f; savePool(n); return n; });
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const T = FE_TABS.find(t => t.k === tab); const open = allowed(tier, T.need); const n = Object.keys(pool).length;
  return (<div role="dialog" aria-modal="true" aria-labelledby="fe-title" style={{ position: "fixed", inset: 0, background: C.overlay, zIndex: 400, display: "flex", alignItems: "stretch", justifyContent: "center", padding: isMobile || full ? 0 : 20 }}>
    <div style={{ background: C.bg, border: `1px solid ${C.borderHi}`, borderRadius: isMobile || full ? 0 : 10, width: "100%", maxWidth: full ? "none" : 1320, display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: C.shadow }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: isMobile ? "12px 14px" : "14px 20px", borderBottom: `1px solid ${C.border}`, background: C.surface, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}><div style={{ width: 30, height: 30, borderRadius: 6, background: C.gold, color: C.onGold, display: "flex", alignItems: "center", justifyContent: "center" }}><Ico n="chart" /></div>
          <div><h2 id="fe-title" style={{ fontSize: 16, margin: 0, color: C.text }}>Financial Engineering Lab</h2><div style={{ fontSize: 11, color: C.mid }}>38 estimation methods for prices, returns, portfolios, derivatives and credit · {n} series loaded · {PLAN_NAME[tier]} plan</div></div></div>
        <div role="tablist" aria-label="Financial Engineering sections" style={{ display: "flex", gap: 6, order: isMobile ? 3 : 0, width: isMobile ? "100%" : "auto", overflowX: "auto", flexWrap: isMobile ? "nowrap" : "wrap", paddingBottom: isMobile ? 2 : 0 }}>
          {FE_TABS.map(t => <button key={t.k} role="tab" aria-selected={tab === t.k} type="button" onClick={() => setTab(t.k)} style={{ ...pill(tab === t.k), padding: "7px 12px", flex: "none", whiteSpace: "nowrap", opacity: allowed(tier, t.need) ? 1 : 0.65 }}>{t.l}{!allowed(tier, t.need) && <span aria-label={`needs ${PLAN_NAME[t.need]}`} style={{ marginLeft: 4, fontSize: 9 }}><Ico n="lock" /></span>}</button>)}</div>
        {!isMobile && <button type="button" onClick={() => setFull(f => !f)} aria-pressed={full} style={{ background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.mid, cursor: "pointer", padding: "6px 10px", fontSize: 12.5, marginLeft: "auto" }}>{full ? "⤡ Window" : "⤢ Full screen"}</button>}
        <button type="button" onClick={onClose} aria-label="Close Financial Engineering Lab" style={{ background: "none", border: `1px solid ${C.border}`, borderRadius: 6, color: C.mid, cursor: "pointer", padding: "6px 10px", fontSize: 13 }}>✕</button></div>
      <div role="tabpanel" aria-label={T.l} style={{ flex: 1, overflowY: "auto", padding: isMobile ? 12 : 20 }}>
        {!open ? <Locked need={T.need} what={T.l} onUpgrade={onUpgrade} /> : tab !== "data" && tab !== "guide" && tab !== "deriv" && !n ? <LabNote>Add series in the Data tab first (or press <strong>Add demo market data</strong> there to try the methods).</LabNote> : <>
          {tab === "data" && <DataTab pool={pool} setPool={setPool} datasets={datasets} basket={basket} />}
          {tab === "perf" && <PerfTab pool={pool} tier={tier} onUpgrade={onUpgrade} onSave={onSave} />}
          {tab === "vol" && <VolTab pool={pool} onSave={onSave} />}{tab === "price" && <PriceTab pool={pool} />}{tab === "port" && <PortTab pool={pool} tier={tier} onUpgrade={onUpgrade} />}
          {tab === "ts" && <TsTab pool={pool} onSave={onSave} />}{tab === "deriv" && <DerivTab />}{tab === "credit" && <CreditTab pool={pool} datasets={datasets} />}{tab === "guide" && <Guide tier={tier} />}</>}</div></div></div>);
}

export { FinanceLab, FE_TABS, GUIDE as FE_GUIDE, allowed as feAllowed };
