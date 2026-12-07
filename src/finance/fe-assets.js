// finance/fe-assets.js — CAPM and factor models, Fama-MacBeth, event studies, portfolio construction and attribution
import { mean, sd, ols, inv, mul, mulv, dot, T, covMatrix, tPval, quantile } from "./fe-core";

// 12. CAPM: (Ri - rf) = alpha + beta (Rm - rf) + e ; rf per period. Optional rolling beta
const capm = (ri, rm, { rf = null, ppy = 12, se = "nw", window = 0, dates = null } = {}) => {
  const y = [], x = [], d = []; for (let i = 0; i < Math.min(ri.length, rm.length); i++) { const f = rf ? (rf[i] || 0) : 0; if (isFinite(ri[i]) && isFinite(rm[i])) { y.push(ri[i] - f); x.push(rm[i] - f); d.push(dates ? dates[i] : i); } }
  const m = ols(y, [x], { se, names: ["alpha", "beta"] }); if (!m) return null;
  const sysVar = m.b[1] ** 2 * sd(x) ** 2, totVar = sd(y) ** 2;
  const out = { model: m, alpha: m.b[0], alphaAnnual: m.b[0] * ppy, beta: m.b[1], r2: m.r2, n: m.n, treynor: mean(y) * ppy / m.b[1], systematicShare: sysVar / totVar, idioVol: Math.sqrt(m.s2 * ppy) };
  if (window > 5 && y.length > window) { out.rolling = []; for (let t = window; t <= y.length; t++) { const mm = ols(y.slice(t - window, t), [x.slice(t - window, t)]); if (mm) out.rolling.push({ date: d[t - 1], beta: mm.b[1], alpha: mm.b[0] * ppy }); } }
  return out; };

// 13. multi-factor time-series regression (Fama-French 3/5, Carhart) with Newey-West errors
const factorModel = (y, factors, names, { se = "nw" } = {}) => { const m = ols(y, factors, { se, names: ["alpha", ...names] }); return m; };

// 14. Fama-MacBeth: assets = [{name, ret: []}], factors = [[...]] aligned in time
const famaMacBeth = (assets, factors, fnames, { nwLags = 0 } = {}) => {
  const Tn = factors[0].length; const betas = assets.map(a => { const m = ols(a.ret.slice(0, Tn), factors); return m ? m.b.slice(1) : null; });
  const ok = assets.map((a, i) => betas[i] ? i : -1).filter(i => i >= 0); if (ok.length <= fnames.length + 1) return { error: "Fama-MacBeth needs more assets than factors plus one." };
  const gam = []; for (let t = 0; t < Tn; t++) { const y = [], X = fnames.map(() => []); for (const i of ok) { const r = assets[i].ret[t]; if (!isFinite(r)) continue; y.push(r); betas[i].forEach((b, j) => X[j].push(b)); } if (y.length > fnames.length + 1) { const m = ols(y, X); if (m) gam.push(m.b); } }
  const k = fnames.length + 1; const names = ["const (zero-beta excess)", ...fnames.map(f => `λ ${f}`)];
  const res = names.map((nm, j) => { const g = gam.map(r => r[j]); const m = mean(g); let s = sd(g) / Math.sqrt(g.length);
    if (nwLags > 0) { const e = g.map(v => v - m); let S = e.reduce((a, v) => a + v * v, 0) / g.length; for (let l = 1; l <= nwLags; l++) { let c = 0; for (let t = l; t < e.length; t++) c += e[t] * e[t - l]; S += 2 * (1 - l / (nwLags + 1)) * c / g.length; } s = Math.sqrt(S / g.length); }
    return { name: nm, lambda: m, se: s, t: m / s, p: tPval(m / s, g.length - 1) }; });
  return { lambdas: res, periods: gam.length, assets: ok.length, betas: ok.map(i => ({ asset: assets[i].name, ...Object.fromEntries(fnames.map((f, j) => [f, betas[i][j]])) })), k }; };

// 15. event study (market model). est = [start,end] offsets before the event, win = [a,b] around it (in periods)
const eventStudy = (ri, rm, dates, events, { est = [-250, -11], win = [-5, 5] } = {}) => {
  const idxOf = (d) => { const s = String(d); let i = dates.findIndex(x => String(x) >= s); return i; };
  const per = []; const L = win[1] - win[0] + 1; const sumAR = new Array(L).fill(0); const cnt = new Array(L).fill(0);
  for (const ev of events) { const e = idxOf(ev); if (e < 0) { per.push({ event: ev, error: "date not in data" }); continue; }
    const a = e + est[0], b = e + est[1]; if (a < 0 || b <= a + 10) { per.push({ event: ev, error: "estimation window too short" }); continue; }
    const y = [], x = []; for (let t = a; t <= b; t++) if (isFinite(ri[t]) && isFinite(rm[t])) { y.push(ri[t]); x.push(rm[t]); }
    const m = ols(y, [x]); if (!m) { per.push({ event: ev, error: "estimation failed" }); continue; }
    const s = Math.sqrt(m.s2); const ar = []; let car = 0; const path = [];
    for (let k = win[0]; k <= win[1]; k++) { const t = e + k; if (t < 0 || t >= ri.length || !isFinite(ri[t]) || !isFinite(rm[t])) { path.push({ k, ar: null, car: null }); continue; } const v = ri[t] - (m.b[0] + m.b[1] * rm[t]); ar.push(v); car += v; path.push({ k, ar: v, car }); sumAR[k - win[0]] += v; cnt[k - win[0]]++; }
    const tCar = car / (s * Math.sqrt(ar.length)); per.push({ event: ev, date: dates[e], alpha: m.b[0], beta: m.b[1], car, tCAR: tCar, pCAR: tPval(tCar, m.df), arDay0: path.find(p => p.k === 0)?.ar ?? null, path, sd: s, n: ar.length }); }
  const good = per.filter(p => !p.error); let caar = null;
  if (good.length) { const cars = good.map(p => p.car); const m = mean(cars); const scars = good.map(p => p.tCAR); // standardised cross-sectional test (Boehmer et al.)
    const bmp = mean(scars) / (sd(scars) / Math.sqrt(scars.length)); let acc = 0; const path = sumAR.map((v, i) => { const a = cnt[i] ? v / cnt[i] : null; if (a != null) acc += a; return { k: win[0] + i, aar: a, caar: acc }; });
    caar = { events: good.length, CAAR: m, tCross: good.length > 1 ? m / (sd(cars) / Math.sqrt(good.length)) : null, tBMP: good.length > 1 ? bmp : null, pBMP: good.length > 1 ? tPval(bmp, good.length - 1) : null, positive: cars.filter(c => c > 0).length, path }; }
  return { events: per, caar, est, win }; };

// ── portfolio construction ──
const projSimplex = (v, lo = 0) => { // project onto {w >= lo, sum w = 1}
  const n = v.length; const u = v.map(x => x - lo); const s = [...u].sort((a, b) => b - a); let c = 0, th = 0; const tot = 1 - n * lo;
  for (let i = 0; i < n; i++) { c += s[i]; const t = (c - tot) / (i + 1); if (s[i] - t > 0) th = t; } return u.map(x => Math.max(x - th, 0) + lo); };
const portStats = (w, mu, S, rf = 0) => { const r = dot(w, mu), v = Math.sqrt(Math.max(dot(w, mulv(S, w)), 0)); return { ret: r, vol: v, sharpe: v > 0 ? (r - rf) / v : NaN }; };
// minimise w'Sw - lam*mu'w on the simplex (long-only) by projected gradient with a step from the largest eigenvalue bound
const mvLongOnly = (mu, S, lam, w0 = null, maxW = 1) => { const n = mu.length; let w = w0 ? [...w0] : new Array(n).fill(1 / n);
  const L = 2 * Math.max(...S.map(r => r.reduce((a, v) => a + Math.abs(v), 0))) || 1; const step = 1 / L;
  for (let it = 0; it < 5000; it++) { const g = mulv(S, w).map((v, i) => 2 * v - lam * mu[i]); let nw = projSimplex(w.map((v, i) => v - step * g[i]));
    if (maxW < 1) { for (let k = 0; k < 50; k++) { nw = nw.map(x => Math.min(x, maxW)); const s = nw.reduce((a, b) => a + b, 0); if (Math.abs(s - 1) < 1e-12) break; const free = nw.map(x => x < maxW - 1e-12); const nf = free.filter(Boolean).length; if (!nf) break; nw = nw.map((x, i) => free[i] ? x + (1 - s) / nf : x); nw = nw.map(x => Math.max(0, x)); } }
    let d = 0; for (let i = 0; i < n; i++) d = Math.max(d, Math.abs(nw[i] - w[i])); w = nw; if (d < 1e-10) break; }
  return w; };
// 16–17. efficient frontier, minimum variance and maximum Sharpe. returns are per period; annualise with ppy
const efficientFrontier = (rets, names, { ppy = 12, rf = 0, longOnly = true, points = 40, maxWeight = 1 } = {}) => {
  const mu = rets.map(r => mean(r) * ppy); const S = covMatrix(rets).map(r => r.map(v => v * ppy)); const n = mu.length;
  let front = [], minVar, maxSh;
  if (!longOnly) { const Si = inv(S); if (!Si) return { error: "The assets are perfectly collinear; drop one." }; const one = new Array(n).fill(1);
    const A = dot(one, mulv(Si, one)), B = dot(one, mulv(Si, mu)), C = dot(mu, mulv(Si, mu)), D = A * C - B * B;
    const wFor = (m) => { const l1 = (C - m * B) / D, l2 = (m * A - B) / D; return mulv(Si, one).map((v, i) => l1 * v + l2 * mulv(Si, mu)[i]); };
    const mMin = B / A, mMax = Math.max(...mu) * 1.5; for (let i = 0; i < points; i++) { const m = mMin + (mMax - mMin) * i / (points - 1); const w = wFor(m); front.push({ ...portStats(w, mu, S, rf), w }); }
    minVar = mulv(Si, one).map(v => v / A); const ex = mu.map(m => m - rf); const z = mulv(Si, ex); const sz = z.reduce((a, b) => a + b, 0); maxSh = z.map(v => v / sz); }
  else { const lams = [0, ...Array.from({ length: points - 1 }, (_, i) => 0.002 * Math.pow(1.25, i))]; let w = null;
    for (const lam of lams) { w = mvLongOnly(mu, S, lam, w, maxWeight); front.push({ ...portStats(w, mu, S, rf), w: [...w] }); }
    minVar = front[0].w; maxSh = front.reduce((b, p) => (p.sharpe > b.sharpe ? p : b), front[0]).w;
    // refine maximum Sharpe with a golden-section search over lambda
    let a = 0, b = lams[lams.length - 1]; const shAt = (lam) => portStats(mvLongOnly(mu, S, lam, null, maxWeight), mu, S, rf).sharpe;
    for (let i = 0; i < 40; i++) { const c = b - (b - a) * 0.618, d = a + (b - a) * 0.618; if (shAt(c) > shAt(d)) b = d; else a = c; } const wr = mvLongOnly(mu, S, (a + b) / 2, null, maxWeight); if (portStats(wr, mu, S, rf).sharpe > portStats(maxSh, mu, S, rf).sharpe) maxSh = wr; }
  front = front.filter((p, i, arr) => i === 0 || p.ret >= arr[i - 1].ret - 1e-9);
  const assets = names.map((nm, i) => ({ name: nm, ret: mu[i], vol: Math.sqrt(S[i][i]) }));
  const pack = (w) => ({ weights: names.map((nm, i) => ({ name: nm, w: w[i] })), ...portStats(w, mu, S, rf), riskContrib: riskContrib(w, S, names) });
  return { mu, S, assets, frontier: front, minVar: pack(minVar), maxSharpe: pack(maxSh), equal: pack(new Array(n).fill(1 / n)), longOnly, rf };
};
const riskContrib = (w, S, names) => { const Sw = mulv(S, w); const v = dot(w, Sw); return names.map((nm, i) => ({ name: nm, share: v > 0 ? w[i] * Sw[i] / v : NaN })); };
// 18. risk parity (equal risk contribution), long-only
const riskParity = (rets, names, { ppy = 12, budget = null } = {}) => { const S = covMatrix(rets).map(r => r.map(v => v * ppy)); const n = S.length; const b = budget || new Array(n).fill(1 / n);
  let w = S.map((r, i) => 1 / Math.sqrt(r[i])); let s = w.reduce((a, x) => a + x, 0); w = w.map(x => x / s);
  for (let it = 0; it < 2000; it++) { const Sw = mulv(S, w); const v = dot(w, Sw); const rc = w.map((x, i) => x * Sw[i] / v); let mx = 0;
    const nw = w.map((x, i) => { mx = Math.max(mx, Math.abs(rc[i] - b[i])); return x * Math.pow(b[i] / Math.max(rc[i], 1e-12), 0.5); }); s = nw.reduce((a, x) => a + x, 0); w = nw.map(x => x / s); if (mx < 1e-10) break; }
  const mu = rets.map(r => mean(r) * ppy); return { weights: names.map((nm, i) => ({ name: nm, w: w[i] })), ...portStats(w, mu, S), riskContrib: riskContrib(w, S, names) }; };
// 19. Black-Litterman. views: [{ assets: {name: coef}, q: expected return (annual), conf: 0-1 }]
const blackLitterman = (rets, names, { ppy = 12, delta = 2.5, tau = 0.05, mkt = null, views = [], rf = 0 } = {}) => {
  const S = covMatrix(rets).map(r => r.map(v => v * ppy)); const n = names.length; const wm = mkt || new Array(n).fill(1 / n);
  const pi = mulv(S, wm).map(v => delta * v); let post = pi;
  const V = views.filter(v => v && Object.keys(v.assets || {}).length);
  if (V.length) { const P = V.map(v => names.map(nm => v.assets[nm] || 0)); const Q = V.map(v => v.q); const tS = S.map(r => r.map(x => x * tau));
    const Om = V.map((v, i) => V.map((_, j) => { if (i !== j) return 0; const base = dot(P[i], mulv(tS, P[i])); const c = Math.min(Math.max(v.conf ?? 0.5, 0.01), 0.99); return base * (1 - c) / c; }));
    const tSi = inv(tS), Omi = inv(Om); if (!tSi || !Omi) return { error: "Could not combine the views; check that each view names at least one asset." };
    const PtO = mul(T(P), Omi); const PtOP = mul(PtO, P); const PtOQ = mulv(PtO, Q);
    const A = tSi.map((r, i) => r.map((x, j) => x + PtOP[i][j])); const Ai = inv(A); const bvec = mulv(tSi, pi).map((x, i) => x + PtOQ[i]); post = mulv(Ai, bvec); }
  const Si = inv(S); const wbl = Si ? mulv(Si, post).map(v => v / delta) : wm; const sw = wbl.reduce((a, b) => a + b, 0);
  return { names, prior: pi, posterior: post, marketWeights: wm, weights: names.map((nm, i) => ({ name: nm, market: wm[i], bl: wbl[i], blNormalised: wbl[i] / sw, prior: pi[i], posterior: post[i] })), stats: portStats(wbl.map(v => v / sw), post, S, rf), views: V.length }; };
// 20. performance attribution: Brinson-Fachler by segment, and contribution by asset
const brinson = (rows) => { const Rb = rows.reduce((a, r) => a + r.wb * r.rb, 0), Rp = rows.reduce((a, r) => a + r.wp * r.rp, 0);
  const seg = rows.map(r => ({ segment: r.segment, allocation: (r.wp - r.wb) * (r.rb - Rb), selection: r.wb * (r.rp - r.rb), interaction: (r.wp - r.wb) * (r.rp - r.rb) })).map(s => ({ ...s, total: s.allocation + s.selection + s.interaction }));
  const tot = seg.reduce((a, s) => ({ allocation: a.allocation + s.allocation, selection: a.selection + s.selection, interaction: a.interaction + s.interaction }), { allocation: 0, selection: 0, interaction: 0 });
  return { segments: seg, total: { ...tot, active: Rp - Rb }, Rp, Rb }; };
const contributions = (rets, names, weights) => { const per = names.map((nm, i) => ({ name: nm, weight: weights[i], avgReturn: mean(rets[i]), contribution: weights[i] * mean(rets[i]) })); const tot = per.reduce((a, p) => a + p.contribution, 0); return per.map(p => ({ ...p, share: tot ? p.contribution / tot : NaN })); };

export { capm, factorModel, famaMacBeth, eventStudy, efficientFrontier, riskParity, blackLitterman, brinson, contributions, portStats, riskContrib, quantile };
