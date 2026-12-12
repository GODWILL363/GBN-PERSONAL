// insights_routes.js  —  Insights: country composite indices, computed on the server for every country and year.
// Two kinds of index use the same engine:
//   • "edi": the EcoScope Development Index, EcoScope's own reference index built from World Bank open data.
//   • organisation indices: built by an organisation in My tools (Composite → Send to Insights) or in the Insights index
//     builder, from World Bank indicators (fetched here for all countries) and/or data the organisation uploads or brings
//     from other sources in the workspace. Stored in ecoscope_org_indices; only members of that organisation can see them.
// An index is: dimensions (pillars) → components → indicators, each with a weight; indicators have a direction.
// Method (per index): every indicator is normalised to 0-100 over all countries and years pooled (2nd-98th percentile,
// min-max or z-score), flipped where lower is better; a missing year can take the latest value from up to N years before
// (flagged as estimated); components, dimensions and the index are weighted means (or weighted geometric means) of the
// level below and need a set share of the weights to be present. Tiers 1-6 are the sextiles of the latest year, fixed for
// every year. Regions and the world are population-weighted. GDP per person and population always come from the World Bank.
// Routes (signed-in users): GET /api/insights/indices; GET /api/insights/i/:id/meta | series | year/:y ;
// legacy /api/insights/meta | series | year/:y (= edi). Organisation admins and researchers: POST/PUT/DELETE /api/insights/indices[/:id].

const crypto = require("crypto");
const F = require("./formula");

const EDI = {
  id: "edi", name: "EcoScope Development Index", short: "EDI", builtin: true,
  description: "EcoScope's reference index of how well countries provide for people, measured only by outcomes people experience (not spending or effort). It is a starting point: organisations can copy it, change it, or build their own index from any data in EcoScope.",
  norm: "pct", agg: "mean", lookback: 5, cover: { comp: 0.01, pillar: 0.66, index: 1 },
  pillars: [
    { id: "lc", name: "Living Conditions", weight: 1, components: [
      { id: "hn", name: "Health and Nutrition", weight: 1, ind: [["SH.DYN.MORT", "Child mortality (under 5, per 1,000)", -1], ["SN.ITK.DEFC.ZS", "Undernourishment (% of population)", -1], ["SH.STA.MMRT", "Maternal mortality (per 100,000 births)", -1], ["SH.STA.STNT.ZS", "Child stunting (% under 5)", -1]] },
      { id: "ws", name: "Water and Sanitation", weight: 1, ind: [["SH.H2O.BASW.ZS", "Basic drinking water (% of population)", 1], ["SH.STA.BASS.ZS", "Basic sanitation (% of population)", 1]] },
      { id: "eh", name: "Energy and Housing", weight: 1, ind: [["EG.ELC.ACCS.ZS", "Access to electricity (% of population)", 1], ["EG.CFT.ACCS.ZS", "Clean cooking fuels (% of population)", 1]] },
      { id: "sf", name: "Safety", weight: 1, ind: [["VC.IHR.PSRC.P5", "Homicides (per 100,000 people)", -1]] },
    ] },
    { id: "hc", name: "Human Capital", weight: 1, components: [
      { id: "sc", name: "Schooling", weight: 1, ind: [["SE.PRM.CMPT.ZS", "Primary completion rate (%)", 1], ["SE.SEC.CMPT.LO.ZS", "Lower secondary completion rate (%)", 1], ["SE.PRM.NENR", "Primary school enrolment, net (%)", 1]] },
      { id: "da", name: "Digital Access", weight: 1, ind: [["IT.NET.USER.ZS", "Internet users (% of population)", 1], ["IT.CEL.SETS.P2", "Mobile subscriptions (per 100 people)", 1]] },
      { id: "lh", name: "Longevity", weight: 1, ind: [["SP.DYN.LE00.IN", "Life expectancy at birth (years)", 1], ["SH.DYN.NCOM.ZS", "Deaths from non-communicable diseases, ages 30-70 (%)", -1]] },
      { id: "en", name: "Clean Environment", weight: 1, ind: [["EN.ATM.PM25.MC.M3", "Air pollution, PM2.5 (micrograms per m³)", -1], ["ER.H2O.FWST.ZS", "Freshwater stress (% of available resources)", -1]] },
    ] },
    { id: "ii", name: "Institutions and Inclusion", weight: 1, components: [
      { id: "gv", name: "Governance", weight: 1, ind: [["WGI:VA", "Voice and accountability (WGI)", 1], ["WGI:RL", "Rule of law (WGI)", 1], ["WGI:CC", "Control of corruption (WGI)", 1]] },
      { id: "gy", name: "Women and Youth", weight: 1, ind: [["SL.TLF.CACT.FE.ZS", "Women in the labour force (% of women 15+)", 1], ["SG.GEN.PARL.ZS", "Women in parliament (% of seats)", 1], ["SL.UEM.NEET.ZS", "Youth not in education, employment or training (%)", -1]] },
      { id: "jf", name: "Jobs and Finance", weight: 1, ind: [["SL.UEM.TOTL.ZS", "Unemployment (% of labour force)", -1], ["FX.OWN.TOTL.ZS", "Account ownership (% of adults)", 1]] },
      { id: "he", name: "Higher Education", weight: 1, ind: [["SE.TER.ENRR", "Tertiary enrolment, gross (%)", 1]] },
    ] },
  ].map(p => ({ ...p, components: p.components.map(c => ({ ...c, ind: c.ind.map(([code, name, dir]) => ({ code, name, dir, weight: 1, src: code.startsWith("WGI:") ? "wgi" : "wb" })) })) })),
};
const CONTEXT = { gdp: "NY.GDP.PCAP.PP.KD", pop: "SP.POP.TOTL" };
// the Worldwide Governance Indicators have used two codes in the World Bank API; the first that answers is used
const WGI = { VA: ["GOV_WGI_VA.EST", "VA.EST"], RL: ["GOV_WGI_RL.EST", "RL.EST"], CC: ["GOV_WGI_CC.EST", "CC.EST"], GE: ["GOV_WGI_GE.EST", "GE.EST"], RQ: ["GOV_WGI_RQ.EST", "RQ.EST"], PV: ["GOV_WGI_PV.EST", "PV.EST"] };
const NORMS = ["pct", "minmax", "zscore"], AGGS = ["mean", "geometric"];

const quantile = (sorted, q) => { if (!sorted.length) return null; const i = (sorted.length - 1) * q; const lo = Math.floor(i), hi = Math.ceil(i); return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo); };
const r2 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 100) / 100);
// weighted mean or weighted geometric mean of [value, weight] pairs; null unless the present weights reach `cover` of the total
const combine = (pairs, agg, cover) => { let tw = 0, pw = 0; for (const [, w] of pairs) tw += w; const have = pairs.filter(([v, w]) => v != null && isFinite(v) && w > 0); for (const [, w] of have) pw += w;
  if (!have.length || !tw || pw / tw + 1e-9 < cover) return null;
  if (agg === "geometric") return Math.exp(have.reduce((a, [v, w]) => a + w * Math.log(Math.max(v, 1)), 0) / pw);
  return have.reduce((a, [v, w]) => a + v * w, 0) / pw; };

// flatten a spec into pillars / components / indicators with index positions
function shape(spec) {
  const P = [], CP = [], IN = [];
  (spec.pillars || []).forEach((p, pk) => { P.push({ id: p.id || `p${pk}`, name: p.name, weight: +p.weight || 1 });
    (p.components || []).forEach((c, ck) => { const cid = c.id || `${P[pk].id}c${ck}`; CP.push({ id: cid, name: c.name, weight: +c.weight || 1, pillar: P[pk].id, pk });
      (c.ind || []).forEach(i => IN.push({ code: i.code, name: i.name, alias: i.alias || null, dir: i.dir < 0 ? -1 : 1, weight: +i.weight || 1, src: i.src || "wb", source: i.source || null, comp: cid, ck: CP.length - 1, pillar: P[pk].id })); }); });
  const taken = new Set(); IN.forEach(i => { if (!i.alias || taken.has(i.alias)) i.alias = F.aliasOf(i.name, taken); taken.add(i.alias); });
  return { P, CP, IN };
}

// compute from raw data: countries [{iso3, iso2, name, region, income}], raw[code][iso3][year] = value
function compute(spec, countries, raw, y0, y1) {
  const { P, CP, IN } = shape(spec); const norm = NORMS.includes(spec.norm) ? spec.norm : "pct"; const agg = AGGS.includes(spec.agg) ? spec.agg : "mean";
  const cover = { comp: 0.01, pillar: 0.66, index: 0.66, ...(spec.cover || {}) }; const back = Math.max(0, Math.min(10, spec.lookback == null ? 5 : +spec.lookback));
  const years = []; for (let y = y0; y <= y1; y++) years.push(y);
  const bounds = IN.map(ind => { const all = []; const t = raw[ind.code] || {}; for (const c of countries) { const s = t[c.iso3]; if (s) for (const y of years) if (s[y] != null) all.push(s[y]); } all.sort((a, b) => a - b);
    if (all.length < 2) return null;
    if (norm === "zscore") { const mu = all.reduce((a, b) => a + b, 0) / all.length; const sd = Math.sqrt(all.reduce((a, b) => a + (b - mu) ** 2, 0) / all.length); return sd ? { mu, sd } : null; }
    const lo = norm === "pct" && all.length >= 20 ? quantile(all, 0.02) : all[0], hi = norm === "pct" && all.length >= 20 ? quantile(all, 0.98) : all[all.length - 1]; return hi > lo ? [lo, hi] : null; });
  const pick = (code, iso, y, k0 = back) => { const s = raw[code] && raw[code][iso]; if (!s) return null; for (let k = 0; k <= k0; k++) if (s[y - k] != null) return { v: s[y - k], y: y - k }; return null; };
  const sc = (k, v) => { const b = bounds[k]; if (!b || v == null) return null; let s = Array.isArray(b) ? (v - b[0]) / (b[1] - b[0]) * 100 : (v - b.mu) / b.sd * 10 + 50; if (IN[k].dir < 0) s = (Array.isArray(b) ? 100 - s : 100 - s); return Math.max(0, Math.min(100, s)); };
  const byYear = {};
  if (spec.formula) return computeFormula(spec, countries, raw, years, { P, IN, bounds, pick, sc });
  for (const y of years) {
    byYear[y] = countries.map(c => {
      const vals = IN.map(ind => pick(ind.code, c.iso3, y)); const isc = IN.map((ind, k) => sc(k, vals[k] && vals[k].v));
      const comp = CP.map((cp, ck) => combine(IN.map((ind, k) => (ind.ck === ck ? [isc[k], ind.weight] : null)).filter(Boolean), agg, cover.comp));
      const pil = P.map((p, pk) => combine(CP.map((cp, ck) => (cp.pk === pk ? [comp[ck], cp.weight] : null)).filter(Boolean), agg, cover.pillar));
      const score = P.length === 1 ? pil[0] : combine(P.map((p, pk) => [pil[pk], p.weight]), agg, cover.index);
      const g = pick(CONTEXT.gdp, c.iso3, y, 3), pp = pick(CONTEXT.pop, c.iso3, y, 3);
      return { iso3: c.iso3, score, pil, comp, isc, raw: vals.map(v => (v ? v.v : null)), est: vals.map(v => (v && v.y !== y ? v.y : 0)), gdp: g ? g.v : null, pop: pp ? pp.v : null };
    });
  }
  return finish(years, byYear, { bounds, P, CP, IN });
}
// the index from the organisation's own formula: dimensions are the formula's named lines
function computeFormula(spec, countries, raw, years, { IN, bounds, pick, sc }) {
  const parsed = F.parse(spec.formula, IN.map(i => i.alias)); if (parsed.errors.length) { const e = parsed.errors[0]; throw new Error(`Formula line ${e.line}: ${e.msg}`); }
  const ai = Object.fromEntries(IN.map((ind, k) => [ind.alias, k])); const n = countries.length;
  const cache = IN.map(() => ({})); const getVar = (alias, i, y) => { const k = ai[alias]; const c = cache[k][y] || (cache[k][y] = new Array(n)); if (c[i] === undefined) { const v = pick(IN[k].code, countries[i].iso3, y); c[i] = v ? v.v : null; } return c[i]; };
  const varBounds = (alias) => (ai[alias] == null ? undefined : bounds[ai[alias]]);
  // lag() and growth() may look before the first year shown
  const vals = F.evaluate(parsed, { years, n, getVar, varBounds, norm: spec.norm || "pct" });
  const dims = parsed.lines.map((l, k) => k).filter(k => k !== parsed.index && !parsed.lines[k].name.startsWith("_"));
  const rescale = spec.formulaScale !== "none"; const rng = (k) => { let lo = Infinity, hi = -Infinity; for (const y of years) for (const v of vals[k][y]) if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } return lo <= hi ? [lo, hi] : null; };
  const ranges = parsed.lines.map((l, k) => rng(k)); const fix = (k, v) => { if (v == null) return null; if (!rescale) return v; const r = ranges[k]; return !r ? null : r[1] > r[0] ? (v - r[0]) / (r[1] - r[0]) * 100 : 50; };
  const P = dims.map(k => ({ id: `f${k}`, name: parsed.lines[k].label, weight: 1 })); const byYear = {};
  for (const y of years) byYear[y] = countries.map((c, i) => {
    const vv = IN.map(ind => pick(ind.code, c.iso3, y)); const g = pick(CONTEXT.gdp, c.iso3, y, 3), pp = pick(CONTEXT.pop, c.iso3, y, 3);
    return { iso3: c.iso3, score: fix(parsed.index, vals[parsed.index][y][i]), pil: dims.map(k => fix(k, vals[k][y][i])), comp: [], isc: IN.map((ind, k) => sc(k, vv[k] && vv[k].v)), raw: vv.map(v => (v ? v.v : null)), est: vv.map(v => (v && v.y !== y ? v.y : 0)), gdp: g ? g.v : null, pop: pp ? pp.v : null }; });
  const res = finish(years, byYear, { bounds, P, CP: [], IN });
  res.range = rescale ? [0, 100] : (ranges[parsed.index] || [0, 100]); res.pilRange = dims.map(k => (rescale ? [0, 100] : ranges[k] || [0, 100])); res.formulaLines = parsed.lines.map(l => ({ name: l.name, label: l.label }));
  return res;
}
function finish(years, byYear, { bounds, P, CP, IN }) {
  // latest year with at least 60% of the best year's coverage; tiers from its sextiles
  // only count a country-year when at least one value is from that year itself, so filled-forward years are not "latest"
  const n = years.map(y => byYear[y].filter(r => r.score != null && r.est.some((e, k) => e === 0 && r.raw[k] != null)).length); const best = Math.max(0, ...n);
  let latest = years[years.length - 1]; if (best) { for (let k = 0; k < years.length; k++) if (n[k] >= Math.max(1, 0.6 * best)) latest = years[k]; }
  const ls = byYear[latest].map(r => r.score).filter(x => x != null).sort((a, b) => a - b);
  const tiers = [1, 2, 3, 4, 5].map(k => r2(quantile(ls, 1 - k / 6))); // descending cut points: tier 1 >= tiers[0] ...
  // keep only years where someone has a score
  const lastFresh = years.filter((y, k) => n[k] > 0).pop(); const used = years.filter((y, k) => byYear[y].some(r => r.score != null) && (lastFresh == null || y <= lastFresh));
  return { years: used.length ? used : years, latest, tiers, bounds, byYear, P, CP, IN, range: [0, 100], pilRange: P.map(() => [0, 100]) };
}
const tierOf = (s, cuts) => (s == null || cuts.some(c => c == null) ? null : 1 + cuts.filter(c => s < c).length);
const rankBy = (rows, get) => { const v = rows.map((r, i) => [get(r), i]).filter(([x]) => x != null && isFinite(x)); v.sort((a, b) => b[0] - a[0]); const out = new Array(rows.length).fill(null); v.forEach(([, i], k) => { out[i] = k + 1; }); return out; };

// ── validation of an index sent by an organisation ──
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const CODE_RE = /^[A-Za-z0-9_.:\-]{1,60}$/, ISO_RE = /^[A-Z]{3}$/;
function sanitize(b) {
  const errs = []; const name = clean(b.name, 120); if (name.length < 3) errs.push("Give the index a name of at least 3 characters.");
  const out = { name, short: clean(b.short, 12) || name.split(/\s+/).map(w => w.replace(/[^A-Za-z0-9]/g, "")[0]).filter(Boolean).join("").toUpperCase().slice(0, 6), description: clean(b.description, 1500),
    norm: NORMS.includes(b.norm) ? b.norm : "pct", agg: AGGS.includes(b.agg) ? b.agg : "mean", lookback: Math.max(0, Math.min(10, parseInt(b.lookback) || 0)),
    cover: { comp: Math.max(0.01, Math.min(1, +((b.cover || {}).comp) || 0.5)), pillar: Math.max(0.01, Math.min(1, +((b.cover || {}).pillar) || 0.66)), index: Math.max(0.01, Math.min(1, +((b.cover || {}).index) || 0.66)) },
    y0: Math.max(1990, Math.min(2100, parseInt(b.y0) || 2010)), y1: Math.max(1990, Math.min(2100, parseInt(b.y1) || new Date().getFullYear() - 1)),
    countries: Array.isArray(b.countries) ? [...new Set(b.countries.map(String).filter(c => ISO_RE.test(c)))].slice(0, 300) : "all", pillars: [], origin: clean(b.origin, 80) || null };
  if (out.y1 < out.y0) [out.y0, out.y1] = [out.y1, out.y0]; if (out.y1 - out.y0 > 40) out.y0 = out.y1 - 40;
  let nInd = 0; const codes = new Set(); const aliases = new Set();
  (Array.isArray(b.pillars) ? b.pillars : []).slice(0, 12).forEach((p, pk) => { const pn = clean(p.name, 80) || `Dimension ${pk + 1}`; const comps = [];
    (Array.isArray(p.components) ? p.components : []).slice(0, 30).forEach((c, ck) => { const ind = [];
      (Array.isArray(c.ind) ? c.ind : []).slice(0, 40).forEach(i => { const code = String(i.code || ""); if (!CODE_RE.test(code) || codes.has(code)) return; const src = ["wb", "wgi", "up"].includes(i.src) ? i.src : "wb";
        if (src === "wgi" && !WGI[code.slice(4)]) return; codes.add(code); nInd++;
        const from = src === "up" && i.from && typeof i.from === "object" && i.from.sourceId ? { sourceId: clean(i.from.sourceId, 40), varCode: clean(i.from.varCode, 80) } : null;
        const alias = typeof i.alias === "string" && F.ID.test(i.alias) && !F.FUNCS[i.alias.toLowerCase()] && !["lower", "higher", "and", "or", "not", "index"].includes(i.alias.toLowerCase()) && !aliases.has(i.alias) ? i.alias : null; if (alias) aliases.add(alias);
        ind.push({ code, name: clean(i.name, 140) || code, ...(alias ? { alias } : {}), dir: +i.dir < 0 ? -1 : 1, weight: Math.max(0.01, Math.min(100, +i.weight || 1)), src, source: clean(i.source, 60) || null, ...(from ? { from } : {}) }); });
      if (ind.length) comps.push({ id: `p${pk}c${ck}`, name: clean(c.name, 100) || ind[0].name, weight: Math.max(0.01, Math.min(100, +c.weight || 1)), ind }); });
    if (comps.length) out.pillars.push({ id: `p${pk}`, name: pn, weight: Math.max(0.01, Math.min(100, +p.weight || 1)), components: comps }); });
  if (typeof b.formula === "string" && b.formula.trim()) { out.formula = b.formula.replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").slice(0, 4000); out.formulaScale = b.formulaScale === "none" ? "none" : "rescale";
    const { IN } = shape(out); const pr = F.parse(out.formula, IN.map(i => i.alias)); if (pr.errors.length) errs.push(`Formula line ${pr.errors[0].line}: ${pr.errors[0].msg}`);
    IN.forEach((ind, k) => { const flat = out.pillars.flatMap(p => p.components.flatMap(c => c.ind)); if (flat[k] && !flat[k].alias) flat[k].alias = ind.alias; }); }
  if (nInd < (out.formula ? 1 : 2)) errs.push(out.formula ? "Add at least one indicator for the formula to use." : "An index needs at least two indicators.");
  if (nInd > 120) errs.push("An index can have up to 120 indicators.");
  return { spec: out, errs, codes };
}
// uploaded values: data[code][iso3][year] = number, only for indicators with src "up"
function sanitizeData(d, spec) {
  const up = new Set(spec.pillars.flatMap(p => p.components.flatMap(c => c.ind.filter(i => i.src === "up").map(i => i.code)))); const out = {}; let n = 0;
  if (d && typeof d === "object") for (const code of Object.keys(d)) { if (!up.has(code)) continue; const t = d[code]; if (!t || typeof t !== "object") continue; const o = {};
    for (const iso of Object.keys(t)) { if (!ISO_RE.test(iso)) continue; const s = t[iso]; if (!s || typeof s !== "object") continue; const yy = {};
      for (const y of Object.keys(s)) { const yr = parseInt(y), v = Number(s[y]); if (yr >= 1960 && yr <= 2100 && s[y] !== null && s[y] !== "" && isFinite(v)) { yy[yr] = v; n++; } }
      if (Object.keys(yy).length) o[iso] = yy; }
    if (Object.keys(o).length) out[code] = o; }
  return { data: out, n, missing: [...up].filter(c => !out[c]) };
}

module.exports = function registerInsights(app, { fetchJson, sbFetch, logActivity } = {}) {
  const getJson = fetchJson || (async (url) => { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000); try { const r = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(t); } });
  const WB = "https://api.worldbank.org/v2"; const DAY = 24 * 3600e3;
  const Y1 = new Date().getFullYear() - 1, Y0 = 2010, FETCH0 = 1995;

  // ── shared World Bank cache: the country list and one entry per indicator (all countries, all years) ──
  let countryList = null; const series = new Map(); // code -> { at, data | null, p }
  const getCountries = async () => { if (countryList && Date.now() - countryList.at < DAY) return countryList.list;
    const cl = await getJson(`${WB}/country?format=json&per_page=400`);
    const list = (Array.isArray(cl) && Array.isArray(cl[1]) ? cl[1] : []).filter(c => c.region && c.region.value && c.region.value !== "Aggregates" && c.id && c.id.length === 3)
      .map(c => ({ iso3: c.id, iso2: c.iso2Code, name: c.name, region: c.region.value.trim(), income: c.incomeLevel ? c.incomeLevel.value : null }));
    if (list.length < 100) { if (countryList) return countryList.list; throw new Error("The World Bank country list did not load."); }
    countryList = { at: Date.now(), list }; return list; };
  const fetchOne = async (code, source) => { for (let attempt = 0; attempt < 2; attempt++) {
      try { const j = await getJson(`${WB}/country/all/indicator/${encodeURIComponent(code)}?format=json&date=${FETCH0}:${Y1 + 1}&per_page=20000${source ? `&source=${source}` : ""}`);
        if (!Array.isArray(j) || !Array.isArray(j[1])) return null; const out = {};
        for (const row of j[1]) { const iso = row.countryiso3code; if (!iso || row.value == null) continue; (out[iso] = out[iso] || {})[+row.date] = +row.value; }
        return Object.keys(out).length ? out : null; }
      catch (e) { if (attempt) { console.error(`[insights] ${code}:`, e.message); return null; } } } return null; };
  const getSeries = (code) => { const hit = series.get(code); if (hit && hit.p) return hit.p; if (hit && Date.now() - hit.at < DAY) return Promise.resolve(hit.data);
    const p = (async () => { let data = null; if (code.startsWith("WGI:")) { for (const alt of WGI[code.slice(4)] || []) { data = await fetchOne(alt, 3); if (data) break; } } else data = await fetchOne(code); return data; })()
      .then(data => { series.set(code, { at: Date.now(), data }); if (series.size > 800) for (const [k, v] of series) { if (!v.p && k !== CONTEXT.gdp && k !== CONTEXT.pop) { series.delete(k); if (series.size <= 700) break; } } return data; }).catch(() => { series.delete(code); return null; });
    series.set(code, { ...(hit || {}), p }); return p; };
  const loadMany = async (codes) => { const raw = {}, missing = []; const list = [...new Set(codes)];
    for (let i = 0; i < list.length; i += 4) await Promise.all(list.slice(i, i + 4).map(async (code) => { const d = await getSeries(code); if (d) raw[code] = d; else missing.push(code); }));
    return { raw, missing }; };

  // ── built results, one per index version ──
  const results = new Map(); // key -> { at, res | null, p, err }
  const buildIndex = async (spec, data, key) => {
    const t0 = Date.now(); const wbCountries = await getCountries(); const { IN } = shape(spec);
    const wbCodes = IN.filter(i => i.src !== "up").map(i => i.code);
    const { raw, missing } = await loadMany([...wbCodes, CONTEXT.gdp, CONTEXT.pop]);
    for (const code of Object.keys(data || {})) raw[code] = data[code];
    // countries: chosen list, or every World Bank country plus any extra ones that appear only in uploaded data
    let countries = wbCountries;
    const extra = new Set(); for (const code of Object.keys(data || {})) for (const iso of Object.keys(data[code])) if (!wbCountries.find(c => c.iso3 === iso)) extra.add(iso);
    if (extra.size) countries = [...wbCountries, ...[...extra].map(iso => ({ iso3: iso, iso2: null, name: (spec.names && spec.names[iso]) || iso, region: "Other", income: null }))];
    if (Array.isArray(spec.countries) && spec.countries.length) { const set = new Set(spec.countries); countries = countries.filter(c => set.has(c.iso3)); }
    const upYears = Object.values(data || {}).flatMap(t => Object.values(t).flatMap(s => Object.keys(s).map(Number)));
    const y0 = spec.builtin ? Y0 : Math.min(spec.y0 || Y0, ...(upYears.length ? [Math.max(1990, Math.min(...upYears))] : [])), y1 = spec.builtin ? Y1 : Math.max(spec.y1 || Y1, ...(upYears.length ? [Math.min(2100, Math.max(...upYears))] : []));
    const res = compute(spec, countries, raw, y0, Math.max(y0, y1));
    const out = { at: new Date().toISOString(), ms: Date.now() - t0, countries, missing: missing.filter(c => c !== CONTEXT.gdp && c !== CONTEXT.pop), ...res };
    console.log(`[insights] built ${spec.builtin ? spec.short : `"${spec.name}"`}: ${countries.length} countries, latest ${res.latest}, ${out.missing.length} indicators missing, ${Math.round(out.ms / 1000)} s`);
    return out; };
  const ready = (key, spec, data) => { const hit = results.get(key);
    if (hit && hit.res && Date.now() - Date.parse(hit.res.at) < DAY) return Promise.resolve(hit.res);
    if (hit && hit.p) { if (hit.res) return Promise.resolve(hit.res); return hit.p; }
    const p = buildIndex(spec, data, key).then(res => { results.set(key, { res }); if (results.size > 40) results.delete(results.keys().next().value); return res; })
      .catch(e => { console.error("[insights] build:", e.message); const h = results.get(key); results.set(key, { res: h && h.res, err: e.message }); throw e; });
    results.set(key, { ...(hit || {}), p }); if (hit && hit.res) { p.catch(() => {}); return Promise.resolve(hit.res); } return p; };

  // ── organisation indices ──
  const enc = encodeURIComponent; const arr = (x) => (Array.isArray(x) ? x : []);
  const signed = (req, res) => { if (!req.auth) { res.status(401).json({ error: "Please sign in again.", code: "auth_required" }); return false; } return true; };
  const isOrg = (req) => req.auth && req.auth.org_id && ["org_owner", "org_member"].includes(req.auth.account);
  const myRole = async (req) => { if (req.auth.account === "org_owner") return "admin"; if (!sbFetch) return null;
    const m = arr(await sbFetch("GET", "ecoscope_org_members", null, `?org_id=eq.${enc(req.auth.org_id)}&username=eq.${enc(req.auth.username)}&select=role`))[0]; return m ? m.role : null; };
  const loadIdx = async (id) => (sbFetch ? arr(await sbFetch("GET", "ecoscope_org_indices", null, `?id=eq.${enc(id)}&select=*`))[0] : null);
  const specOf = (row) => ({ ...(row.spec || {}), id: row.id, name: row.name });
  const keyOf = (row) => `${row.id}:${row.updated_at}`;
  const resolve = async (req, res, id) => {
    if (!id || id === "edi") return { spec: EDI, data: null, key: "edi" };
    if (!/^[0-9a-f-]{36}$/i.test(id)) { res.status(404).json({ error: "Index not found." }); return null; }
    if (!isOrg(req)) { res.status(403).json({ error: "Organisation indices are only for organisation accounts." }); return null; }
    const row = await loadIdx(id); if (!row || row.org_id !== req.auth.org_id) { res.status(404).json({ error: "Index not found." }); return null; }
    return { spec: specOf(row), data: row.data || {}, key: keyOf(row), row }; };
  const busy = (res, e) => res.status(503).json({ error: `The index is being computed; please try again in a moment.${e && e.message && !/abort/i.test(e.message) ? ` (${e.message})` : ""}`, retry: true });

  app.get("/api/insights/indices", async (req, res) => { if (!signed(req, res)) return;
    try { let list = [];
      if (isOrg(req) && sbFetch) { const rows = await sbFetch("GET", "ecoscope_org_indices", null, `?org_id=eq.${enc(req.auth.org_id)}&select=id,name,spec,created_by,updated_by,created_at,updated_at&order=updated_at.desc`);
        list = arr(rows).map(r => { const s = r.spec || {}; const n = (s.pillars || []).reduce((a, p) => a + (p.components || []).reduce((b, c) => b + (c.ind || []).length, 0), 0);
          return { id: r.id, name: r.name, short: s.short, description: s.description, n_ind: n, n_dim: (s.pillars || []).length, origin: s.origin || null, created_by: r.created_by, updated_by: r.updated_by, updated_at: r.updated_at }; }); }
      const role = isOrg(req) ? await myRole(req) : null;
      res.json({ indices: list, builtin: [{ id: "edi", name: EDI.name, short: EDI.short, builtin: true }], canEdit: role === "admin" || role === "researcher", role }); }
    catch (e) { res.status(500).json({ error: "Could not list the indices." }); } });

  // full spec (for editing or copying); uploaded values are sent too so the builder can show and keep them
  app.get("/api/insights/indices/:id", async (req, res) => { if (!signed(req, res)) return;
    try { const r = await resolve(req, res, req.params.id); if (!r) return; const { builtin, ...spec } = r.spec; res.json({ spec: { ...spec, builtin: !!builtin }, data: r.data || {}, updated_at: r.row ? r.row.updated_at : null }); }
    catch (e) { res.status(500).json({ error: "Could not load the index." }); } });

  const save = async (req, res, id) => { if (!signed(req, res)) return;
    if (!isOrg(req) || !sbFetch) return res.status(403).json({ error: "Only organisation accounts can save indices." });
    try { const role = await myRole(req); if (role !== "admin" && role !== "researcher") return res.status(403).json({ error: "Only organisation admins and researchers can create or change indices. Viewers can explore them." });
      const b = req.body || {}; const { spec, errs } = sanitize(b.spec || {}); if (errs.length) return res.status(400).json({ error: errs.join(" ") });
      const names = {}; if (b.spec && b.spec.names && typeof b.spec.names === "object") for (const [k, v] of Object.entries(b.spec.names)) if (ISO_RE.test(k)) names[k] = clean(v, 80); if (Object.keys(names).length) spec.names = names;
      const { data, n, missing } = sanitizeData(b.data, spec); if (n > 400000) return res.status(413).json({ error: "The uploaded data are too large (over 400,000 values). Use fewer years or countries." });
      if (missing.length) return res.status(400).json({ error: `These indicators have no values yet: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}. Upload data for them or remove them.` });
      const at = new Date().toISOString();
      if (id) { const row = await loadIdx(id); if (!row || row.org_id !== req.auth.org_id) return res.status(404).json({ error: "Index not found." });
        const r = await sbFetch("PATCH", "ecoscope_org_indices", { name: spec.name, spec, data, updated_by: req.auth.username, updated_at: at }, `?id=eq.${enc(id)}`); if (!Array.isArray(r) || !r[0]) return res.status(500).json({ error: "Could not save the index." });
        logActivity && logActivity(req.auth.username, "Insights index changed", spec.name); return res.json({ ok: true, id, updated_at: at }); }
      const count = arr(await sbFetch("GET", "ecoscope_org_indices", null, `?org_id=eq.${enc(req.auth.org_id)}&select=id`)).length; if (count >= 50) return res.status(400).json({ error: "Your organisation has 50 indices, the most allowed. Delete one first." });
      const row = { id: crypto.randomUUID(), org_id: req.auth.org_id, name: spec.name, spec, data, created_by: req.auth.username, updated_by: req.auth.username, created_at: at, updated_at: at };
      const r = await sbFetch("POST", "ecoscope_org_indices", row); if (!Array.isArray(r) || !r[0]) return res.status(500).json({ error: "Could not save the index. If this is a new server, run supabase_upgrade_6.sql in Supabase." });
      logActivity && logActivity(req.auth.username, "Insights index created", spec.name); res.json({ ok: true, id: row.id, updated_at: at }); }
    catch (e) { console.error("[insights] save:", e.message); res.status(500).json({ error: "Could not save the index." }); } };
  // live preview while building: every country's variables and the computed columns for one year (nothing is saved)
  app.post("/api/insights/indices/preview", async (req, res) => { if (!signed(req, res)) return;
    if (!isOrg(req)) return res.status(403).json({ error: "Only organisation accounts can build indices." });
    try { const role = await myRole(req); if (role !== "admin" && role !== "researcher") return res.status(403).json({ error: "Only organisation admins and researchers can build indices." });
      const b = req.body || {}; const raw = { ...(b.spec || {}), name: (b.spec && b.spec.name && String(b.spec.name).trim().length >= 3) ? b.spec.name : "Preview" };
      const formulaText = typeof raw.formula === "string" ? raw.formula : ""; const { spec } = sanitize({ ...raw, formula: "" }); const { IN } = shape(spec);
      const vars = IN.map(i => ({ alias: i.alias, name: i.name, code: i.code, dir: i.dir }));
      if (!IN.length) return res.json({ vars, errors: [], lines: [], rows: [], years: [] });
      let errors = []; if (formulaText.trim()) { const pr = F.parse(formulaText, IN.map(i => i.alias)); errors = pr.errors; if (!errors.length) { spec.formula = formulaText.slice(0, 4000); spec.formulaScale = raw.formulaScale === "none" ? "none" : "rescale"; } }
      const { data } = sanitizeData(b.data, spec);
      const c = await buildIndex(spec, data, null); const y = c.years.includes(parseInt(b.year)) ? parseInt(b.year) : c.latest; const rows = c.byYear[y] || [];
      const rk = rankBy(rows, r => r.score);
      res.json({ vars, errors, years: c.years, year: y, lines: c.P.map(p => p.name), formula: !!spec.formula, range: c.range, missing: c.missing,
        rows: rows.map((r, i) => ({ iso3: r.iso3, name: c.countries[i].name, region: c.countries[i].region, raw: r.raw.map(v => (v == null ? null : Math.round(v * 1000) / 1000)), est: r.est, pil: r.pil.map(r2), score: r2(r.score), rank: rk[i] })) }); }
    catch (e) { res.status(/Formula line/.test(e.message) ? 400 : 503).json({ error: e.message, retry: !/Formula line/.test(e.message) }); } });
  app.post("/api/insights/indices", (req, res) => save(req, res, null));
  app.put("/api/insights/indices/:id", (req, res) => { if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ error: "Index not found." }); save(req, res, req.params.id); });
  app.delete("/api/insights/indices/:id", async (req, res) => { if (!signed(req, res)) return;
    try { if (!isOrg(req) || !/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).json({ error: "Index not found." });
      const role = await myRole(req); const row = await loadIdx(req.params.id); if (!row || row.org_id !== req.auth.org_id) return res.status(404).json({ error: "Index not found." });
      if (role !== "admin" && !(role === "researcher" && row.created_by === req.auth.username)) return res.status(403).json({ error: "Only organisation admins, or the researcher who made it, can delete an index." });
      await sbFetch("DELETE", "ecoscope_org_indices", null, `?id=eq.${enc(req.params.id)}`); logActivity && logActivity(req.auth.username, "Insights index deleted", row.name); res.json({ ok: true }); }
    catch (e) { res.status(500).json({ error: "Could not delete the index." }); } });

  // ── the three views of an index ──
  const metaOut = (spec, c) => ({ id: spec.id, name: spec.name, short: spec.short || "Index", description: spec.description || "", builtin: !!spec.builtin, origin: spec.origin || null,
    method: { norm: spec.norm || "pct", agg: spec.agg || "mean", lookback: spec.lookback == null ? 5 : spec.lookback, cover: { comp: 0.01, pillar: 0.66, index: 0.66, ...(spec.cover || {}) }, formula: spec.formula || null, formulaScale: spec.formula ? spec.formulaScale || "rescale" : null },
    range: c.range || [0, 100], pilRange: c.pilRange || c.P.map(() => [0, 100]),
    built: c.at, years: c.years, latest: c.latest, tiers: c.tiers, missing: c.missing, lookback: spec.lookback == null ? 5 : spec.lookback,
    pillars: c.P.map(p => ({ id: p.id, name: p.name, weight: p.weight })), components: c.CP.map(x => ({ id: x.id, name: x.name, pillar: x.pillar, weight: x.weight })),
    indicators: c.IN.map((i, k) => ({ code: i.code, name: i.name, alias: i.alias, dir: i.dir, comp: i.comp, pillar: i.pillar, weight: i.weight, src: i.src, source: i.source, bounds: Array.isArray(c.bounds[k]) ? c.bounds[k].map(r2) : null })),
    sources: [...new Set(c.IN.map(i => (i.src === "up" ? i.source || "Data uploaded by your organisation" : i.src === "wgi" ? "Worldwide Governance Indicators" : "World Bank Open Data")))],
    countries: c.countries.map(x => ({ iso3: x.iso3, iso2: x.iso2, name: x.name, region: x.region, income: x.income })), regions: [...new Set(c.countries.map(x => x.region))].sort() });
  const seriesOut = (c) => { const s = {}; c.countries.forEach((x, i) => { s[x.iso3] = c.years.map(y => { const r = c.byYear[y][i]; return [y, r2(r.score), ...r.pil.map(r2)]; }).filter(a => a[1] != null || a.slice(2).some(v => v != null)); });
    const world = c.years.map(y => { const rows = c.byYear[y].filter(r => r.score != null && r.pop); const w = rows.reduce((a, r) => a + r.pop, 0); return [y, w ? r2(rows.reduce((a, r) => a + r.score * r.pop, 0) / w) : null]; });
    return { series: s, world }; };
  const yearOut = (c, y) => { const rows = c.byYear[y]; if (!rows) return null;
    const rk = rankBy(rows, r => r.score), pr = c.P.map((_, k) => rankBy(rows, r => r.pil[k])), cr = c.CP.map((_, k) => rankBy(rows, r => r.comp[k])), ir = c.IN.map((_, k) => rankBy(rows, r => r.isc[k]));
    const out = rows.map((r, i) => ({ iso3: r.iso3, score: r2(r.score), rank: rk[i], tier: tierOf(r.score, c.tiers), gdp: r.gdp != null ? Math.round(r.gdp) : null, pop: r.pop,
      pil: r.pil.map(r2), pilRank: pr.map(a => a[i]), comp: r.comp.map(r2), compRank: cr.map(a => a[i]), isc: r.isc.map(r2), raw: r.raw.map(v => (v == null ? null : Math.round(v * 1000) / 1000)), indRank: ir.map(a => a[i]), est: r.est }));
    const agg = (filter) => { const rs = rows.filter((r, i) => filter(c.countries[i]) && r.score != null); if (!rs.length) return null; const wt = (r) => r.pop || 0; let w = rs.reduce((a, r) => a + wt(r), 0); const eq = !w; if (eq) w = rs.length;
      const avg = (get) => { const v = rs.filter(r => get(r) != null); const ww = v.reduce((a, r) => a + (eq ? 1 : wt(r)), 0); return ww ? r2(v.reduce((a, r) => a + get(r) * (eq ? 1 : wt(r)), 0) / ww) : null; };
      return { score: avg(r => r.score), pil: c.P.map((_, k) => avg(r => r.pil[k])), n: rs.length, pop: eq ? null : w }; };
    const regions = {}; [...new Set(c.countries.map(x => x.region))].forEach(g => { regions[g] = agg(x => x.region === g); });
    return { year: y, rows: out, scored: out.filter(r => r.score != null).length, world: agg(() => true), regions }; };

  const view = (kind) => async (req, res) => { if (!signed(req, res)) return; let r;
    try { r = await resolve(req, res, req.params.id); if (!r) return; } catch (e) { return res.status(500).json({ error: "Could not load the index." }); }
    try { const c = await ready(r.key, r.spec, r.data); res.set("Cache-Control", "private, no-cache");
      if (kind === "meta") return res.json(metaOut(r.spec, c));
      if (kind === "series") return res.json(seriesOut(c));
      const y = parseInt(req.params.y) || c.latest; const o = yearOut(c, y); if (!o) return res.status(404).json({ error: "No data for that year." }); res.json(o); }
    catch (e) { busy(res, e); } };
  app.get("/api/insights/i/:id/meta", view("meta")); app.get("/api/insights/i/:id/series", view("series")); app.get("/api/insights/i/:id/year/:y", view("year"));
  app.get("/api/insights/meta", view("meta")); app.get("/api/insights/series", view("series")); app.get("/api/insights/year/:y", view("year"));

  // warm the reference index shortly after start-up so the first visitor does not wait
  if (!fetchJson && process.env.NODE_ENV !== "test") setTimeout(() => { ready("edi", EDI, null).catch(() => {}); }, 15000);
  return { compute, EDI, ready };
};
module.exports.compute = compute; module.exports.EDI = EDI; module.exports.sanitize = sanitize; module.exports.sanitizeData = sanitizeData;
module.exports.IND = shape(EDI).IN; module.exports.FRAMEWORK = EDI.pillars;
