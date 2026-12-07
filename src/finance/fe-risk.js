// finance/fe-risk.js — returns, performance, drawdowns, VaR/ES and backtests, volatility models (EWMA, GARCH family, realised)
import { mean, sd, skewness, kurtosisEx, quantile, normInv, normCdf, normPdf, chi2Sf, rng, normalGen, nelderMead, mleSE, cov, variance } from "./fe-core";

// periods per year, guessed from the date labels (YYYY, YYYY-MM, YYYY-MM-DD)
const periodsPerYear = (dates) => {
  if (!dates || dates.length < 3) return 1; const s = String(dates[0]);
  if (/^\d{4}$/.test(s)) return 1; if (/^\d{4}-\d{2}$/.test(s)) return 12; if (/^\d{4}-Q\d$/i.test(s)) return 4;
  const t = dates.slice(0, 60).map(d => Date.parse(d)).filter(isFinite); if (t.length < 3) return 1;
  const gaps = []; for (let i = 1; i < t.length; i++) gaps.push((t[i] - t[i - 1]) / 864e5); gaps.sort((a, b) => a - b); const g = gaps[Math.floor((gaps.length - 1) / 2)];
  if (g <= 1.5) return 252; if (g <= 8) return 52; if (g <= 35) return 12; if (g <= 100) return 4; return 1; };
const freqName = (ppy) => ({ 252: "daily", 52: "weekly", 12: "monthly", 4: "quarterly", 1: "annual" })[ppy] || `${ppy} per year`;

// 1. returns from prices
const toReturns = (prices, kind = "simple") => { const r = []; for (let i = 1; i < prices.length; i++) { const a = prices[i - 1], b = prices[i]; r.push(a > 0 && b > 0 ? (kind === "log" ? Math.log(b / a) : b / a - 1) : NaN); } return r; };
const cumulative = (rets, kind = "simple") => { let w = 1; return rets.map(r => (w = kind === "log" ? w * Math.exp(r) : w * (1 + r)) - 1); };

// 4. drawdowns from a wealth path (prices or cumulative wealth)
const drawdowns = (wealth, dates = null) => { let peak = -Infinity, peakI = 0, mdd = 0, mI = 0, mPeak = 0; const dd = wealth.map((v, i) => { if (v > peak) { peak = v; peakI = i; } const d = v / peak - 1; if (d < mdd) { mdd = d; mI = i; mPeak = peakI; } return d; });
  let rec = null; for (let i = mI; i < wealth.length; i++) if (wealth[i] >= wealth[mPeak]) { rec = i; break; }
  const lab = (i) => (dates ? dates[i] : i);
  // the five deepest separate drawdown episodes
  const eps = []; let i = 0; while (i < dd.length) { if (dd[i] < 0) { let j = i, low = i; while (j < dd.length && dd[j] < 0) { if (dd[j] < dd[low]) low = j; j++; } eps.push({ start: lab(i - 1 >= 0 ? i - 1 : i), trough: lab(low), end: j < dd.length ? lab(j) : "not recovered", depth: dd[low], length: j - i + 1 }); i = j; } else i++; }
  eps.sort((a, b) => a.depth - b.depth);
  return { series: dd, maxDD: mdd, peak: lab(mPeak), trough: lab(mI), recovery: rec == null ? null : lab(rec), periodsToTrough: mI - mPeak, periodsToRecover: rec == null ? null : rec - mI, episodes: eps.slice(0, 5) }; };

// 2–4. performance summary
const performance = (rets, { ppy = 12, rf = 0, bench = null, mar = 0 } = {}) => {
  const r = rets.filter(isFinite); const n = r.length; if (n < 3) return null; const rfp = rf / ppy;
  const m = mean(r), s = sd(r); const growth = r.reduce((w, x) => w * (1 + x), 1); const years = n / ppy;
  const cagr = growth > 0 ? growth ** (1 / years) - 1 : NaN; const vol = s * Math.sqrt(ppy);
  const ex = r.map(x => x - rfp); const sharpe = mean(ex) / sd(ex) * Math.sqrt(ppy);
  const marp = mar / ppy; const down = r.map(x => Math.min(0, x - marp)); const dd = Math.sqrt(mean(down.map(x => x * x))); const sortino = dd > 0 ? (m - marp) / dd * Math.sqrt(ppy) : NaN;
  const wealth = []; let w = 1; for (const x of r) { w *= 1 + x; wealth.push(w); } const D = drawdowns([1, ...wealth]); const calmar = D.maxDD < 0 ? cagr / Math.abs(D.maxDD) : NaN;
  const out = { n, ppy, years, meanPeriod: m, sdPeriod: s, annualReturn: m * ppy, cagr, vol, sharpe, sortino, downsideDev: dd * Math.sqrt(ppy), calmar, maxDD: D.maxDD, skew: skewness(r), exKurt: kurtosisEx(r), best: Math.max(...r), worst: Math.min(...r), hitRate: r.filter(x => x > 0).length / n, totalReturn: growth - 1 };
  if (bench && bench.length) { const k = Math.min(bench.length, rets.length); const a = [], b = []; for (let i = 0; i < k; i++) if (isFinite(rets[i]) && isFinite(bench[i])) { a.push(rets[i]); b.push(bench[i]); }
    const act = a.map((x, i) => x - b[i]); out.trackingError = sd(act) * Math.sqrt(ppy); out.informationRatio = mean(act) / sd(act) * Math.sqrt(ppy); out.activeReturn = mean(act) * ppy; }
  return out; };

// 5–6. VaR and expected shortfall, reported as positive losses for a one-period horizon
const varES = (rets, { level = 0.95, method = "historical", sims = 20000, seed = 7, horizon = 1 } = {}) => {
  const r = rets.filter(isFinite); const a = 1 - level; const m = mean(r), s = sd(r);
  let VaR, ES;
  if (method === "historical") { const q = quantile(r, a); VaR = -q; const tail = r.filter(x => x <= q); ES = -mean(tail); }
  else if (method === "parametric") { const z = normInv(a); VaR = -(m + z * s); ES = -(m - s * normPdf(z) / a); }
  else if (method === "cornish-fisher") { const z = normInv(a), S = skewness(r), K = kurtosisEx(r); const zcf = z + (z * z - 1) * S / 6 + (z ** 3 - 3 * z) * K / 24 - (2 * z ** 3 - 5 * z) * S * S / 36; VaR = -(m + zcf * s); const sim = r.filter(x => x <= -VaR); ES = sim.length ? -mean(sim) : VaR; }
  else { const g = normalGen(rng(seed)); const draws = Array.from({ length: sims }, () => m + s * g()); const q = quantile(draws, a); VaR = -q; ES = -mean(draws.filter(x => x <= q)); }
  const sq = Math.sqrt(horizon); return { level, method, VaR: VaR * sq, ES: ES * sq, n: r.length, horizon }; };

// 7. backtest: rolling-window VaR, violations, Kupiec POF and Christoffersen independence / conditional coverage
const varBacktest = (rets, { level = 0.99, window = 250, method = "historical" } = {}) => {
  const r = rets.filter(isFinite); const a = 1 - level; const hits = [], path = [];
  for (let t = window; t < r.length; t++) { const v = varES(r.slice(t - window, t), { level, method }).VaR; const h = r[t] < -v ? 1 : 0; hits.push(h); path.push({ t, ret: r[t], VaR: -v, hit: h }); }
  const T = hits.length, x = hits.reduce((s, v) => s + v, 0); if (!T) return null; const pi = x / T;
  const ll = (p, k, n) => (k > 0 ? k * Math.log(p) : 0) + (n - k > 0 ? (n - k) * Math.log(1 - p) : 0);
  const LRuc = -2 * (ll(a, x, T) - (pi > 0 && pi < 1 ? ll(pi, x, T) : 0));
  let n00 = 0, n01 = 0, n10 = 0, n11 = 0; for (let i = 1; i < T; i++) { const p = hits[i - 1], c = hits[i]; if (!p && !c) n00++; else if (!p && c) n01++; else if (p && !c) n10++; else n11++; }
  const p01 = n01 / Math.max(1, n00 + n01), p11 = n11 / Math.max(1, n10 + n11), p2 = (n01 + n11) / Math.max(1, T - 1);
  const lnum = (q, k, n) => (k > 0 && q > 0 ? k * Math.log(q) : 0) + (n - k > 0 && q < 1 ? (n - k) * Math.log(1 - q) : 0);
  const LRind = -2 * (lnum(p2, n01 + n11, T - 1) - (lnum(p01, n01, n00 + n01) + lnum(p11, n11, n10 + n11)));
  const LRcc = LRuc + LRind;
  return { T, violations: x, expected: a * T, rate: pi, LRuc, pUC: chi2Sf(LRuc, 1), LRind, pInd: chi2Sf(LRind, 1), LRcc, pCC: chi2Sf(LRcc, 2), path, level, window, method }; };

// 8. EWMA (RiskMetrics)
const ewmaVol = (rets, { lambda = 0.94, ppy = 252 } = {}) => { const r = rets.filter(isFinite); let s2 = variance(r.slice(0, Math.min(30, r.length))); const out = [];
  for (const x of r) { out.push(Math.sqrt(s2 * ppy)); s2 = lambda * s2 + (1 - lambda) * x * x; } return { annualVol: out, next: Math.sqrt(s2 * ppy), lambda }; };

// 9–10. GARCH(1,1), GJR-GARCH(1,1,1), EGARCH(1,1) with normal errors, fitted by maximum likelihood
const garchFilter = (e, model, th) => { const n = e.length; const s2 = new Array(n); const v0 = mean(e.map(x => x * x));
  if (model === "egarch") { const [w, a, g, b] = th; let ls = Math.log(v0); const Ez = Math.sqrt(2 / Math.PI); for (let t = 0; t < n; t++) { s2[t] = Math.exp(ls); const z = e[t] / Math.sqrt(s2[t]); ls = w + a * (Math.abs(z) - Ez) + g * z + b * ls; } return { s2, next: Math.exp(ls) }; }
  const [w, a, b, g = 0] = th; let v = v0; for (let t = 0; t < n; t++) { s2[t] = v; v = w + (a + (model === "gjr" && e[t] < 0 ? g : 0)) * e[t] * e[t] + b * v; } return { s2, next: v }; };
const garchFit = (rets, { model = "garch", ppy = 252, horizon = 20 } = {}) => {
  const r = rets.filter(isFinite); const mu = mean(r); const e = r.map(x => x - mu); const v = variance(e);
  const nll = (th) => { if (model !== "egarch") { const [w, a, b, g = 0] = th; if (w <= 0 || a < 0 || b < 0 || (model === "gjr" && a + g < 0) || a + b + (model === "gjr" ? g / 2 : 0) >= 0.9999) return 1e10; }
    else if (Math.abs(th[3]) >= 0.9999) return 1e10;
    const { s2 } = garchFilter(e, model, th); let L = 0; for (let t = 0; t < e.length; t++) { if (!(s2[t] > 0)) return 1e10; L += Math.log(2 * Math.PI) + Math.log(s2[t]) + e[t] * e[t] / s2[t]; } return 0.5 * L; };
  let x0 = model === "egarch" ? [Math.log(v) * 0.05, 0.1, -0.05, 0.95] : model === "gjr" ? [v * 0.05, 0.03, 0.9, 0.05] : [v * 0.05, 0.08, 0.9];
  // try a few starting points and keep the best
  const starts = [x0, model === "egarch" ? [Math.log(v) * 0.1, 0.2, 0, 0.9] : x0.map((q, i) => (i === 0 ? v * 0.1 : i === 2 ? 0.8 : q))];
  let best = null; for (const s of starts) { const o = nelderMead(nll, s, { maxIter: 4000, tol: 1e-12, step: 0.2 }); if (!best || o.f < best.f) best = o; }
  const th = best.x; const se = mleSE(nll, th); const { s2, next } = garchFilter(e, model, th);
  const names = model === "egarch" ? ["omega", "alpha", "gamma", "beta"] : model === "gjr" ? ["omega", "alpha", "beta", "gamma"] : ["omega", "alpha", "beta"];
  let persist, longRun; if (model === "egarch") { persist = th[3]; longRun = Math.exp(th[0] / (1 - th[3])); }
  else { persist = th[1] + th[2] + (model === "gjr" ? th[3] / 2 : 0); longRun = th[0] / (1 - persist); }
  // forecast of variance h steps ahead
  const fc = []; let f = next; for (let h = 1; h <= horizon; h++) { fc.push(Math.sqrt(f * ppy)); f = model === "egarch" ? Math.exp(th[0] + th[3] * Math.log(f)) : longRun + persist * (f - longRun); }
  const LL = -best.f; const k = th.length + 1;
  return { model, mu, params: names.map((nm, i) => ({ name: nm, value: th[i], se: se[i], t: th[i] / se[i] })), persistence: persist, halfLife: persist > 0 && persist < 1 ? Math.log(0.5) / Math.log(persist) : null,
    longRunVol: Math.sqrt(longRun * ppy), condVol: s2.map(v => Math.sqrt(v * ppy)), forecast: fc, ll: LL, aic: -2 * LL + 2 * k, bic: -2 * LL + Math.log(r.length) * k, n: r.length }; };

// 11. realised volatility: rolling window (or calendar blocks) of squared returns
const realizedVol = (rets, dates, { window = 21, ppy = 252, by = "rolling" } = {}) => {
  const out = [];
  if (by === "month" && dates) { const g = new Map(); rets.forEach((r, i) => { if (!isFinite(r)) return; const k = String(dates[i]).slice(0, 7); if (!g.has(k)) g.set(k, []); g.get(k).push(r); });
    for (const [k, a] of g) out.push({ date: k, rv: Math.sqrt(a.reduce((s, x) => s + x * x, 0) * ppy / a.length), n: a.length }); return out; }
  for (let t = window; t <= rets.length; t++) { const a = rets.slice(t - window, t).filter(isFinite); out.push({ date: dates ? dates[t - 1] : t, rv: Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length * ppy) }); }
  return out; };

const rollingVol = (rets, dates, { window = 21, ppy = 252 } = {}) => { const out = []; for (let t = window; t <= rets.length; t++) { const a = rets.slice(t - window, t).filter(isFinite); out.push({ date: dates ? dates[t - 1] : t, vol: sd(a) * Math.sqrt(ppy) }); } return out; };

export { periodsPerYear, freqName, toReturns, cumulative, drawdowns, performance, varES, varBacktest, ewmaVol, garchFit, realizedVol, rollingVol, cov, normCdf };
