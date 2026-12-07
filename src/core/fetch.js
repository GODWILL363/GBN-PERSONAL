// core/fetch.js — split from App.js (code unchanged; only imports and exports were added)
import React from "react";
import { ISO3, COUNTRIES, CURRENT_YEAR } from "./theme";
import { M49, comtradeCode, dhsCode, CAPITALS } from "../data/geo";
import { MACRO_SOURCES, MICRO_SOURCES } from "../data/sources";

// ── Mobile detection hook
if(typeof document!=="undefined"){let vp=document.querySelector("meta[name=viewport]");if(!vp){vp=document.createElement("meta");vp.name="viewport";document.head.appendChild(vp);}vp.content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no";}
const useIsMobile=()=>{
  const check=()=>typeof window!=="undefined"&&(window.innerWidth<768||('ontouchstart' in window&&window.innerWidth<1024));
  const [m,setM]=React.useState(check());
  React.useEffect(()=>{
    const h=()=>setM(check());
    h(); // run immediately on mount
    window.addEventListener("resize",h);
    window.addEventListener("orientationchange",h);
    return()=>{window.removeEventListener("resize",h);window.removeEventListener("orientationchange",h);};
  },[]);
  return m;
};
// ── Fast source lookup map (module-level) ────────────────────────────────────
const ALL_SRCS_MAP = (()=>{
  const m={};
  [...MACRO_SOURCES,...MICRO_SOURCES].forEach(s=>{m[s.id]=s;});
  return m;
})();
// ══════════════════════════════════════════════
// FETCH FUNCTIONS
// ══════════════════════════════════════════════


// ── In-memory data cache (5 min TTL) ────────────────────────────────────────
const _dataCache = new Map();
const _cacheTTL = 5 * 60 * 1000;
const cacheGet = (key) => {
  const entry = _dataCache.get(key);
  if(!entry) return null;
  if(Date.now() - entry.ts > _cacheTTL){ _dataCache.delete(key); return null; }
  return entry.data;
};
const cacheSet = (key, data) => _dataCache.set(key, {data, ts:Date.now()});
const cacheClearPrefix = (prefix) => { for(const k of [..._dataCache.keys()]) if(k.startsWith(prefix)) _dataCache.delete(k); };
const cacheClearAll = () => _dataCache.clear();
// Route external economic-data API calls through our own server (same-origin)
// to avoid browser CORS failures from third-party providers.
// Global concurrency gate — limits simultaneous upstream requests to avoid
// third-party rate-limiting/throttling (World Bank drops bursts of parallel calls).
let _activeRequests = 0;
const _requestQueue = [];
const MAX_CONCURRENT = 3;
const _drainQueue = () => {
  while (_activeRequests < MAX_CONCURRENT && _requestQueue.length) {
    const job = _requestQueue.shift();
    job();
  }
};
const proxyFetch = (targetUrl) => new Promise((resolve) => {
  const run = async () => {
    _activeRequests++;
    try {
      const r = await fetch(`/api/proxy-data?url=${encodeURIComponent(targetUrl)}`);
      const text = await r.text();
      // Guard against HTML error pages / empty bodies from flaky upstreams
      if (!text || (text.trim()[0] !== "[" && text.trim()[0] !== "{")) {
        resolve(null);
      } else {
        try { resolve(JSON.parse(text)); } catch { resolve(null); }
      }
    } catch (e) {
      resolve(null);
    } finally {
      _activeRequests--;
      _drainQueue();
    }
  };
  _requestQueue.push(run);
  _drainQueue();
});
// Worldwide Governance Indicators live in WB "source 3" and need &source=3
const WGI_CODES = new Set(["CC.EST","RL.EST","GE.EST","VA.EST","RQ.EST","PV.EST","CC.PER.RNK","RL.PER.RNK","GE.PER.RNK","VA.PER.RNK","RQ.PER.RNK","PV.PER.RNK"]);
const fetchWorldBank = async (cc, code, y0, y1) => {
  const ckey = `wb:${cc}:${code}:${y0}:${y1}`;
  const cached = cacheGet(ckey);
  if(cached) return cached;
  const sourceParam = WGI_CODES.has(code) ? "&source=3" : "";
  try {
    let j = await proxyFetch(`https://api.worldbank.org/v2/country/${cc}/indicator/${code}?format=json&per_page=500${sourceParam}`);
    // If invalid-format error and we didn't already try source=3, retry with it
    if ((!Array.isArray(j) || !j[1]) && !sourceParam) {
      j = await proxyFetch(`https://api.worldbank.org/v2/country/${cc}/indicator/${code}?format=json&per_page=500&source=3`);
    }
    if (!Array.isArray(j) || !j[1]) return [];
    const result = j[1]
      .filter(d => {
        const yr = parseInt(d.date);
        return !isNaN(yr) && yr >= y0 && yr <= y1;
      })
      .map(d => ({year: parseInt(d.date), value: d.value!=null ? parseFloat(d.value) : null}))
      .sort((a, b) => a.year - b.year);
    if(result.length>0) cacheSet(ckey, result);
    return result;
  } catch (e) { console.error("[EcoScope] World Bank fetch failed:", ckey, e); return []; }
};
// IMF DataMapper API is now blocked by Akamai WAF (403 for all servers).
// Fall back to World Bank equivalents for the common WEO indicators.
const IMF_TO_WB = {
  "NGDP_RPCH": "NY.GDP.MKTP.KD.ZG",   // Real GDP growth %
  "PCPIPCH":   "FP.CPI.TOTL.ZG",       // Inflation, CPI %
  "GGXWDG_NGDP":"GC.DOD.TOTL.GD.ZS",   // Govt gross debt % GDP
  "BCA_NGDPD": "BN.CAB.XOKA.GD.ZS",    // Current account balance % GDP
  "LUR":       "SL.UEM.TOTL.ZS",       // Unemployment rate
  "LP":        "SP.POP.TOTL",          // Population
  "NGDPD":     "NY.GDP.MKTP.CD",       // GDP current USD
  "NGDPDPC":   "NY.GDP.PCAP.CD",       // GDP per capita USD
};
const fetchIMF = async (cc, code, y0, y1) => {
  const ckey = `imf:${cc}:${code}:${y0}:${y1}`;
  const cached = cacheGet(ckey);
  if(cached) return cached;
  // Route to World Bank equivalent (IMF direct API is WAF-blocked server-side)
  const wbCode = IMF_TO_WB[code];
  if (wbCode) {
    const r = await fetchWorldBank(cc, wbCode, y0, y1);
    if(r.length>0) cacheSet(ckey, r);
    return r;
  }
  return [];
};
const fetchFRED = async (code, y0, y1, key) => {
  if (!key) return [];
  const ckey = `fred:${code}:${y0}:${y1}`;
  const cached = cacheGet(ckey);
  if(cached) return cached;
  try {
    const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${code}&api_key=${key}&file_type=json&observation_start=${y0}-01-01&observation_end=${y1}-12-31&frequency=a&aggregation_method=avg`;
    const j = await proxyFetch(url);
    if (!j?.observations) return [];
    const result = j.observations
      .filter(o => o.value !== '.' && o.value != null)
      .map(o => ({year: parseInt(o.date.substring(0, 4)), value: parseFloat(o.value)}))
      .sort((a, b) => a.year - b.year);
    if(result.length>0) cacheSet(ckey, result);
    return result;
  } catch (e) { console.error("[EcoScope] FRED fetch failed:", ckey, e); return []; }
};
const fetchWHO = async (cc, code, y0, y1) => {
  const ckey = `who:${cc}:${code}:${y0}:${y1}`;
  const cached = cacheGet(ckey);
  if(cached) return cached;
  try {
    const iso3 = ISO3[cc] || cc;
    const url = `https://ghoapi.azureedge.net/api/${code}?$filter=SpatialDim eq '${iso3}' and TimeDim ge ${y0} and TimeDim le ${y1}&$select=TimeDim,NumericValue,Dim1&$orderby=TimeDim`;
    const j = await proxyFetch(url);
    if (!j?.value) return [];
    // WHO returns one row per sex (male / female / both) for many indicators: keep "both sexes" when present
    const hasBoth = j.value.some(d => d.Dim1 === "SEX_BTSX");
    const result = j.value
      .filter(d => d.NumericValue != null && (!hasBoth || d.Dim1 === "SEX_BTSX"))
      .map(d => ({year: d.TimeDim, value: d.NumericValue}))
      .sort((a, b) => a.year - b.year);
    if(result.length>0) cacheSet(ckey, result);
    return result;
  } catch (e) { console.error("[EcoScope] WHO fetch failed:", ckey, e); return []; }
};
// Yahoo Finance — real daily/weekly/monthly market data (indices, forex, commodities, crypto)
// interval: 1d, 1wk, 1mo — returns time-stamped closes.
const fetchYahoo = async (code, y0, y1, interval="1mo") => {
  const ckey = `yf:${code}:${y0}:${y1}:${interval}`;
  const cached = cacheGet(ckey);
  if(cached) return cached;
  try {
    const p1 = Math.floor(new Date(`${y0}-01-01`).getTime()/1000);
    const p2 = Math.floor(new Date(`${y1}-12-31`).getTime()/1000);
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}?period1=${p1}&period2=${p2}&interval=${interval}`;
    const j = await proxyFetch(url);
    const r = j?.chart?.result?.[0];
    if(!r?.timestamp || !r?.indicators?.quote?.[0]?.close) return [];
    const ts = r.timestamp;
    const closes = r.indicators.quote[0].close;
    const result = ts.map((t,i)=>{
      const d = new Date(t*1000);
      const val = closes[i];
      if(val==null||isNaN(val)) return null;
      // Label depends on interval
      let label;
      if(interval==="1d") label = d.toISOString().slice(0,10);
      else if(interval==="1wk") label = d.toISOString().slice(0,10);
      else if(interval==="1mo") label = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
      else label = d.getFullYear();
      return {year: label, value: parseFloat(val.toFixed(4))};
    }).filter(Boolean);
    if(result.length>0) cacheSet(ckey, result);
    return result;
  } catch (e) { console.error("[EcoScope] Yahoo fetch failed:", ckey, e); return []; }
};
// ── Open-data sources added in update 8 ─────────────────────────────────────
// Raw-text variant of proxyFetch, for CSV APIs (Our World in Data)
const proxyFetchText = (targetUrl) => new Promise((resolve) => {
  const run = async () => {
    _activeRequests++;
    try {
      const r = await fetch(`/api/proxy-data?url=${encodeURIComponent(targetUrl)}`);
      resolve(r.ok ? await r.text() : null);
    } catch (e) { resolve(null); }
    finally { _activeRequests--; _drainQueue(); }
  };
  _requestQueue.push(run);
  _drainQueue();
});
const _num = (v) => { if (v == null || v === "" || v === "-") return null; const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, "")); return isFinite(n) ? n : null; };
const _inRange = (rows, y0, y1) => rows.filter(r => r.year >= y0 && r.year <= y1 && r.value != null).sort((a, b) => a.year - b.year);
const _cached = async (ckey, fn) => {
  const c = cacheGet(ckey); if (c) return c;
  try { const r = await fn(); if (r && r.length) cacheSet(ckey, r); return r || []; }
  catch (e) { console.error("[EcoScope] fetch failed:", ckey, e); return []; }
};
const _years = (y0, y1, max = 30) => { const a = []; for (let y = Math.max(y0, y1 - max + 1); y <= y1; y++) a.push(y); return a; };
const _isTotalCode = (id) => { const s = String(id || "").toUpperCase(); return s === "_T" || s === "_Z" || s.startsWith("ALL") || s === "BOTHSEX" || s === "SEX_T" || s.endsWith("_T"); };

// SDMX-JSON (UNICEF 1.0 and ILO 2.0): one value per year, preferring the row whose other dimensions are totals
const parseSdmxJson = (j) => {
  const data = j?.data; if (!data) return [];
  const st = data.structure || (data.structures && data.structures[0]);
  const dims = st?.dimensions?.observation || [];
  const tIdx = dims.findIndex(d => d.id === "TIME_PERIOD");
  if (tIdx < 0) return [];
  const obs = data.dataSets?.[0]?.observations || {};
  const best = {};
  for (const [k, arr] of Object.entries(obs)) {
    const parts = k.split(":");
    const t = dims[tIdx].values[+parts[tIdx]]?.id;
    const v = _num(Array.isArray(arr) ? arr[0] : arr);
    const y = parseInt(t);
    if (v == null || isNaN(y)) continue;
    let score = 0;
    parts.forEach((p, i) => { if (i !== tIdx && _isTotalCode(dims[i]?.values?.[+p]?.id)) score++; });
    if (!best[y] || score > best[y].score) best[y] = { score, value: v };
  }
  return Object.entries(best).map(([y, b]) => ({ year: +y, value: b.value }));
};

// DHS Program — Demographic and Health Surveys (survey years only)
const fetchDHS = (cc, code, y0, y1) => _cached(`dhs:${cc}:${code}:${y0}:${y1}`, async () => {
  const j = await proxyFetch(`https://api.dhsprogram.com/rest/dhs/data?indicatorIds=${code}&countryIds=${dhsCode(cc)}&f=json&perpage=1000`);
  const rows = j?.Data || [];
  const pref = rows.filter(d => d.IsTotal === 1 && d.IsPreferred === 1);
  const use = pref.length ? pref : rows.filter(d => d.IsTotal === 1);
  const by = {};
  use.forEach(d => { const y = parseInt(d.SurveyYear); const v = _num(d.Value); if (!isNaN(y) && v != null && by[y] == null) by[y] = v; });
  return _inRange(Object.entries(by).map(([y, v]) => ({ year: +y, value: v })), y0, y1);
});

// UNICEF Data Warehouse (SDMX)
const fetchUnicefDW = (cc, code, y0, y1) => _cached(`unicefdw:${cc}:${code}:${y0}:${y1}`, async () => {
  const iso3 = ISO3[cc] || cc;
  const j = await proxyFetch(`https://sdmx.data.unicef.org/ws/public/sdmxapi/rest/data/UNICEF,GLOBAL_DATAFLOW,1.0/${iso3}.${code}._T?format=sdmx-json&dimensionAtObservation=AllDimensions&startPeriod=${y0}&endPeriod=${y1}`);
  return _inRange(parseSdmxJson(j), y0, y1);
});

// UNESCO Institute for Statistics (UIS) Data API
const fetchUIS = (cc, code, y0, y1) => _cached(`uis:${cc}:${code}:${y0}:${y1}`, async () => {
  const iso3 = ISO3[cc] || cc;
  const j = await proxyFetch(`https://api.uis.unesco.org/api/public/data/indicators?indicator=${encodeURIComponent(code)}&geoUnit=${iso3}&start=${y0}&end=${y1}`);
  return _inRange((j?.records || []).map(r => ({ year: parseInt(r.year), value: _num(r.value) })), y0, y1);
});

// ILOSTAT SDMX. code = "DATAFLOW|AGE" (AGE optional)
const fetchILOSTAT = (cc, code, y0, y1) => _cached(`ilostat:${cc}:${code}:${y0}:${y1}`, async () => {
  const iso3 = ISO3[cc] || cc;
  const [df, age] = code.split("|");
  const key = age ? `${iso3}.A..SEX_T.${age}` : `${iso3}.A..SEX_T`;
  const j = await proxyFetch(`https://sdmx.ilo.org/rest/data/ILO,${df}/${key}?format=jsondata&dimensionAtObservation=AllDimensions&detail=dataonly&startPeriod=${y0}&endPeriod=${y1}`);
  return _inRange(parseSdmxJson(j), y0, y1);
});

// UNHCR Refugee Data Finder. code = "coa:field" (hosted in the country) or "coo:field" (from the country)
const fetchUNHCR = (cc, code, y0, y1) => _cached(`unhcr:${cc}:${code}:${y0}:${y1}`, async () => {
  const iso3 = ISO3[cc] || cc;
  const [side, field] = code.split(":");
  const j = await proxyFetch(`https://api.unhcr.org/population/v1/population/?limit=1000&yearFrom=${Math.max(y0, 1951)}&yearTo=${y1}&${side}=${iso3}`);
  const by = {};
  (j?.items || []).forEach(it => {
    if (side === "coa" && it.coa_iso && it.coa_iso !== iso3) return;
    if (side === "coo" && it.coo_iso && it.coo_iso !== iso3) return;
    const y = parseInt(it.year); const v = _num(it[field]);
    if (isNaN(y) || v == null) return;
    by[y] = (by[y] || 0) + v;
  });
  return _inRange(Object.entries(by).map(([y, v]) => ({ year: +y, value: v })), y0, y1);
});

// Our World in Data grapher CSV. code = chart slug
const _csvSplit = (line) => { const out = []; let cur = "", q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
const fetchOWID = (cc, code, y0, y1) => _cached(`owid:${cc}:${code}:${y0}:${y1}`, async () => {
  const iso3 = ISO3[cc] || cc;
  const txt = await proxyFetchText(`https://ourworldindata.org/grapher/${code}.csv?v=1&csvType=filtered&useColumnShortNames=true&tab=chart&time=earliest..latest&country=~${iso3}`);
  if (!txt || txt.trim()[0] === "{" || txt.trim()[0] === "<") return [];
  const lines = txt.split(/\r?\n/).filter(Boolean);
  const head = _csvSplit(lines[0]).map(h => h.toLowerCase());
  const ci = head.indexOf("code"), yi = head.indexOf("year");
  const vi = head.findIndex((h, i) => i > Math.max(ci, yi) && !h.endsWith("original_year"));
  if (ci < 0 || yi < 0 || vi < 0) return [];
  const rows = lines.slice(1).map(_csvSplit).filter(r => r[ci] === iso3).map(r => ({ year: parseInt(r[yi]), value: _num(r[vi]) }));
  return _inRange(rows, y0, y1);
});

// ClinicalTrials.gov — studies starting each year with a site in the country. code = "all" | "cond:<term>" | "type:<STUDY TYPE>"
const CT_NAMES = { US:"United States", GB:"United Kingdom", CD:"Congo, The Democratic Republic of the", CG:"Congo", CI:"Cote D'Ivoire", KR:"Korea, Republic of", TZ:"Tanzania", AE:"United Arab Emirates", CV:"Cabo Verde", SZ:"Eswatini" };
const fetchCTGov = (cc, code, y0, y1, countryName) => _cached(`ctgov:${cc}:${code}:${y0}:${y1}`, async () => {
  const loc = CT_NAMES[cc] || countryName || cc;
  const [kind, val] = code.split(":");
  const extra = kind === "cond" ? `&query.cond=${encodeURIComponent(val)}` : "";
  const typeF = kind === "type" ? ` AND AREA[StudyType]${val}` : "";
  const ys = _years(Math.max(y0, 1990), Math.min(y1, CURRENT_YEAR), 40);
  const out = await Promise.all(ys.map(async y => {
    const adv = encodeURIComponent(`AREA[StartDate]RANGE[${y}-01-01,${y}-12-31]${typeF}`);
    const j = await proxyFetch(`https://clinicaltrials.gov/api/v2/studies?query.locn=${encodeURIComponent(loc)}${extra}&countTotal=true&pageSize=1&fields=NCTId&filter.advanced=${adv}`);
    return { year: y, value: j && j.totalCount != null ? _num(j.totalCount) : null };
  }));
  return _inRange(out, y0, y1);
});

// openFDA (United States) — records per year. code = "endpoint|dateField"
const fetchOpenFDA = (code, y0, y1) => _cached(`openfda:${code}:${y0}:${y1}`, async () => {
  const [ep, field] = code.split("|");
  const ys = _years(Math.max(y0, 2004), Math.min(y1, CURRENT_YEAR), 25);
  const out = await Promise.all(ys.map(async y => {
    const j = await proxyFetch(`https://api.fda.gov/${ep}.json?search=${field}:[${y}0101+TO+${y}1231]&limit=1`);
    if (j?.error?.code === "NOT_FOUND") return { year: y, value: 0 };
    return { year: y, value: _num(j?.meta?.results?.total) };
  }));
  return _inRange(out, y0, y1);
});

// NASA POWER — annual climate at the capital city. code = POWER parameter
const fetchNASAPower = (cc, code, y0, y1) => _cached(`power:${cc}:${code}:${y0}:${y1}`, async () => {
  const pt = CAPITALS[cc]; if (!pt) return [];
  const s = Math.max(y0, 1981), e = Math.min(y1, CURRENT_YEAR - 1);
  if (s > e) return [];
  const j = await proxyFetch(`https://power.larc.nasa.gov/api/temporal/monthly/point?parameters=${code}&community=AG&longitude=${pt[1]}&latitude=${pt[0]}&start=${s}&end=${e}&format=JSON`);
  const p = j?.properties?.parameter?.[code] || {};
  const rows = Object.entries(p).filter(([k]) => k.endsWith("13")).map(([k, v]) => ({ year: parseInt(k.slice(0, 4)), value: v === -999 ? null : _num(v) }));
  return _inRange(rows, y0, y1);
});

// UN SDG Global Database API. code = series code
const fetchSDGApi = (cc, code, y0, y1) => _cached(`sdgapi:${cc}:${code}:${y0}:${y1}`, async () => {
  const m = M49[cc]; if (!m) return [];
  const j = await proxyFetch(`https://unstats.un.org/SDGAPI/v1/sdg/Series/Data?seriesCode=${encodeURIComponent(code)}&areaCode=${m}&timePeriodStart=${y0}&timePeriodEnd=${y1}&pageSize=2000`);
  const best = {};
  (j?.data || []).forEach(d => {
    const y = Math.round(_num(d.timePeriodStart)); const v = _num(d.value);
    if (!y || v == null) return;
    const dims = Object.entries(d.dimensions || {}).filter(([k]) => k !== "Reporting Type");
    const score = dims.filter(([, val]) => _isTotalCode(val)).length - dims.length;
    if (!best[y] || score > best[y].score) best[y] = { score, value: v };
  });
  return _inRange(Object.entries(best).map(([y, b]) => ({ year: +y, value: b.value })), y0, y1);
});

// UN Comtrade (free preview, no key): total goods trade. code = "FLOW|PARTNER", FLOW = X, M or B (balance)
const _comtradeYear = async (rep, y, flow, partner) => {
  const j = await proxyFetch(`https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=${rep}&period=${y}&partnerCode=${partner}&flowCode=${flow}&cmdCode=TOTAL&includeDesc=false`);
  const rows = (j?.data || []).filter(r => r.flowCode === flow && String(r.partnerCode) === String(partner));
  const r = rows.find(x => x.customsCode === "C00" && +x.motCode === 0 && +x.partner2Code === 0) || rows[0];
  return r ? _num(r.primaryValue) : null;
};
const fetchComtrade = (cc, code, y0, y1) => _cached(`comtrade:${cc}:${code}:${y0}:${y1}`, async () => {
  const rep = comtradeCode(cc); if (!rep) return [];
  const [flow, partner] = code.split("|");
  const ys = _years(Math.max(y0, 1990), Math.min(y1, CURRENT_YEAR - 1), 25);
  const out = await Promise.all(ys.map(async y => {
    if (flow === "B") {
      const [x, m] = await Promise.all([_comtradeYear(rep, y, "X", partner), _comtradeYear(rep, y, "M", partner)]);
      return { year: y, value: x != null && m != null ? x - m : null };
    }
    return { year: y, value: await _comtradeYear(rep, y, flow, partner) };
  }));
  return _inRange(out, y0, y1);
});

const fetchData = async (sourceId, varDef, cc, y0, y1, apiKeys) => {
  const api = varDef.api || sourceId;
  switch (api) {
    case "worldbank": return fetchWorldBank(cc, varDef.wbCode || varDef.code, y0, y1);
    case "imf":       return fetchIMF(cc, varDef.code, y0, y1);
    case "fred":      return fetchFRED(varDef.code, y0, y1, apiKeys.fred);
    case "who":       return fetchWHO(cc, varDef.code, y0, y1);
    case "yahoo":     return fetchYahoo(varDef.code, y0, y1, apiKeys.yahooInterval || "1mo");
    case "dhs":       return fetchDHS(cc, varDef.code, y0, y1);
    case "unicefdw":  return fetchUnicefDW(cc, varDef.code, y0, y1);
    case "uisapi":    return fetchUIS(cc, varDef.code, y0, y1);
    case "ilostat":   return fetchILOSTAT(cc, varDef.code, y0, y1);
    case "unhcr":     return fetchUNHCR(cc, varDef.code, y0, y1);
    case "owid":      return fetchOWID(cc, varDef.code, y0, y1);
    case "ctgov":     return fetchCTGov(cc, varDef.code, y0, y1, (COUNTRIES.find(c => c.code === cc) || {}).name);
    case "openfda":   return fetchOpenFDA(varDef.code, y0, y1);
    case "nasapower": return fetchNASAPower(cc, varDef.code, y0, y1);
    case "sdgapi":    return fetchSDGApi(cc, varDef.code, y0, y1);
    case "comtrade":  return fetchComtrade(cc, varDef.code, y0, y1);
    default:
      if (["worldbank","bog","bis","unctad","wbpov","ilo","unesco","environment"].includes(sourceId))
        return fetchWorldBank(cc, varDef.wbCode || varDef.code, y0, y1);
      if (sourceId === "imf") return fetchIMF(cc, varDef.code, y0, y1);
      if (sourceId === "fred") return fetchFRED(varDef.code, y0, y1, apiKeys.fred);
      if (sourceId === "who")  return fetchWHO(cc, varDef.code, y0, y1);
      return [];
  }
};
// ══════════════════════════════════════════════
// UTILS
// ══════════════════════════════════════════════

const fmtVal = (v, fmt) => {
  if (v == null || isNaN(v)) return "—";
  if (fmt === "currency") {
    if (Math.abs(v) >= 1e12) return `$${(v/1e12).toFixed(2)}T`;
    if (Math.abs(v) >= 1e9)  return `$${(v/1e9).toFixed(2)}B`;
    if (Math.abs(v) >= 1e6)  return `$${(v/1e6).toFixed(2)}M`;
    return `$${Number(v).toLocaleString()}`;
  }
  if (fmt === "pct") return `${Number(v).toFixed(2)}%`;
  if (fmt === "num") {
    if (Math.abs(v) >= 1e9) return `${(v/1e9).toFixed(2)}B`;
    if (Math.abs(v) >= 1e6) return `${(v/1e6).toFixed(2)}M`;
    if (Math.abs(v) >= 1e3) return `${(v/1e3).toFixed(1)}K`;
    return Number(v).toFixed(2);
  }
  return String(v);
};
const csvCell = (v) => { if (v==null || (typeof v==="number" && !isFinite(v))) return ""; const s=String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s; };
const dlCSV = (rows, name) => {
  if (!rows.length) return;
  const h = Object.keys(rows[0]).map(csvCell).join(",");
  const b = rows.map(r => Object.values(r).map(csvCell).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([h + "\n" + b], {type:"text/csv"}));
  a.download = name; a.click();
};
const dlExcel = (rows, name) => {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const xmlRows = rows.map(r =>
    `<Row>${Object.values(r).map(v => `<Cell><Data ss:Type="String">${v}</Data></Cell>`).join("")}</Row>`
  ).join("");
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Styles><Style ss:ID="h"><Interior ss:Color="#1F2937" ss:Pattern="Solid"/><Font ss:Color="#FFFFFF" ss:Bold="1"/></Style></Styles><Worksheet ss:Name="EcoScope Data"><Table><Row>${headers.map(h => `<Cell ss:StyleID="h"><Data ss:Type="String">${h}</Data></Cell>`).join("")}</Row>${xmlRows}</Table></Worksheet></Workbook>`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([xml], {type:"application/vnd.ms-excel"}));
  a.download = name; a.click();
};
const htmlEsc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dlPDF = (data, varName0, countryName0, sourceName0, startYear0, endYear0, fmt) => {
  // names can come from imported or shared data: escape before writing them into the print window
  const varName = htmlEsc(varName0), countryName = htmlEsc(countryName0), sourceName = htmlEsc(sourceName0), startYear = htmlEsc(startYear0), endYear = htmlEsc(endYear0);
  if (!data.length) return;
  const rows = data.map((d,i) => {
    const prev = data[i-1];
    const delta = prev&&prev.value ? ((d.value-prev.value)/Math.abs(prev.value)*100) : null;
    return `<tr style="background:${i%2?"#f8faff":"#fff"}"><td>${htmlEsc(d.year)}</td><td style="text-align:right;font-weight:600">${fmtVal(d.value,fmt)}</td><td style="text-align:right;color:${delta==null?"#999":delta>=0?"#00a87a":"#e03050"}">${delta==null?"—":`${delta>=0?"+":""}${delta.toFixed(1)}%`}</td></tr>`
  }).join("");
  const html = `<html><head><title>${varName} — ${countryName}</title><style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'IBM Plex Sans',Arial,sans-serif;padding:40px;color:#101828;font-variant-numeric:tabular-nums}h1{font-size:20px;font-weight:600;margin-bottom:6px;color:#101828}h2{font-size:13px;font-weight:400;color:#666;margin-bottom:24px}.badge{display:inline-block;background:#1f4fd1;color:#fff;padding:3px 10px;border-radius:4px;font-size:11px;font-weight:700;margin-bottom:16px}table{width:100%;border-collapse:collapse;font-size:13px}th{padding:8px 14px;background:#fff;color:#101828;text-align:left;font-weight:600;border-top:2px solid #101828;border-bottom:1px solid #101828}td{padding:8px 14px;border-bottom:1px solid #eee}.footer{margin-top:24px;font-size:10px;color:#999;border-top:1px solid #eee;padding-top:12px}@media print{body{padding:20px}}</style></head><body><div class="badge">EcoScope · ${sourceName}</div><h1>${varName}</h1><h2>${countryName} · ${startYear}–${endYear}</h2><table><thead><tr><th>Year</th><th style="text-align:right">Value</th><th style="text-align:right">YoY Change</th></tr></thead><tbody>${rows}</tbody></table><div class="footer">Generated by EcoScope — Global Economic Intelligence Platform · ${new Date().toLocaleDateString()}</div></body></html>`;
  const win = window.open("","_blank");
  if (!win) return;
  win.document.write(html);
  win.document.close();
  setTimeout(()=>win.print(), 400);
};

export { ALL_SRCS_MAP, IMF_TO_WB, WGI_CODES, cacheClearPrefix, cacheGet, cacheSet, dlCSV, dlPDF, fetchData, fmtVal, htmlEsc, parseSdmxJson, proxyFetch, proxyFetchText, useIsMobile };
