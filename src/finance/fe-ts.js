// finance/fe-ts.js — unit roots, ARIMA, VAR and impulse responses, cointegration and pairs trading, Granger causality,
// structural breaks, Markov regime switching and the Kalman filter (time-varying beta)
import { mean, sd, variance, ols, nelderMead, inv, chol, mul, mulv, T, zeros, eye, eigSym, det, fPval, chi2Sf, normPdf, normInv } from "./fe-core";

const diff = (y, d = 1) => { let z = y; for (let k = 0; k < d; k++) { const n = []; for (let i = 1; i < z.length; i++) n.push(z[i] - z[i - 1]); z = n; } return z; };
const lagM = (y, l) => y.slice(0, y.length - l);
const nwLR = (e, L) => { const n = e.length; let s = e.reduce((a, v) => a + v * v, 0) / n; for (let l = 1; l <= L; l++) { let c = 0; for (let t = l; t < n; t++) c += e[t] * e[t - l]; s += 2 * (1 - l / (L + 1)) * c / n; } return s; };

// MacKinnon (2010) response-surface critical values. N = number of series (1 = unit root test, 2+ = Engle-Granger)
const MK = { c: { 1: [[-3.43035, -6.5393, -16.786, -79.433], [-2.86154, -2.8903, -4.234, -40.04], [-2.56677, -1.5384, -2.809, 0]],
                  2: [[-3.89644, -10.9519, -22.527, 0], [-3.33613, -6.1101, -6.823, 0], [-3.04445, -4.2412, -2.72, 0]],
                  3: [[-4.29374, -14.4354, -33.195, 47.433], [-3.74066, -8.5631, -10.852, 27.982], [-3.45218, -6.2143, -3.718, 0]],
                  4: [[-4.64332, -18.1031, -37.972, 0], [-4.096, -11.2349, -11.175, 0], [-3.8102, -8.3931, -4.137, 0]] },
             ct: { 1: [[-3.95877, -9.0531, -28.428, -134.155], [-3.41049, -4.3904, -9.036, -45.374], [-3.12705, -2.5856, -3.925, -22.38]],
                   2: [[-4.32762, -15.4387, -35.679, 0], [-3.78057, -9.5106, -12.074, 0], [-3.49631, -7.0815, -7.538, 21.892]] } };
const critVals = (n, det = "c", N = 1) => { const tab = (MK[det] || MK.c)[Math.min(N, det === "ct" ? 2 : 4)] || MK.c[1]; return tab.map(([b, a1, a2, a3]) => b + a1 / n + a2 / (n * n) + a3 / (n * n * n)); };
const critP = (stat, cv) => (stat < cv[0] ? "< 0.01" : stat < cv[1] ? "0.01–0.05" : stat < cv[2] ? "0.05–0.10" : "> 0.10");

// 21a. Augmented Dickey-Fuller, lag length by AIC
const adf = (y, { det = "c", maxLag = null, lag = null, N = 1 } = {}) => {
  const n0 = y.length; const pmax = lag != null ? lag : maxLag != null ? maxLag : Math.floor(12 * (n0 / 100) ** 0.25); const dy = diff(y);
  const build = (p, start) => { const Y = [], X = []; for (let t = start; t < dy.length; t++) { Y.push(dy[t]); const r = [y[t]]; for (let i = 1; i <= p; i++) r.push(dy[t - i]); if (det === "ct") r.push(t); X.push(r); } return { Y, cols: X[0].map((_, j) => X.map(r => r[j])) }; };
  let best = null; const start = pmax; const range = lag != null ? [lag] : [...Array(pmax + 1).keys()];
  for (const p of range) { const { Y, cols } = build(p, start); const m = ols(Y, cols, { addConst: det !== "n" }); if (m && (!best || m.aic < best.m.aic)) best = { p, m }; }
  if (!best) return null; const { Y, cols } = build(best.p, best.p); const m = ols(Y, cols, { addConst: det !== "n" }); const gi = det !== "n" ? 1 : 0;
  const stat = m.t[gi]; const cv = critVals(m.n, det, N); return { test: "ADF", stat, lags: best.p, n: m.n, cv: { "1%": cv[0], "5%": cv[1], "10%": cv[2] }, p: critP(stat, cv), unitRoot: stat > cv[1], det }; };
// 21b. KPSS (null: stationary)
const kpss = (y, { det = "c", lags = null } = {}) => { const n = y.length; const tt = y.map((_, i) => i + 1); const m = ols(y, det === "ct" ? [tt] : [], { addConst: true }) || { resid: y.map(v => v - mean(y)) };
  const e = det === "ct" ? m.resid : y.map(v => v - mean(y)); const L = lags != null ? lags : Math.floor(4 * (n / 100) ** 0.25); let S = 0, acc = 0; for (const v of e) { acc += v; S += acc * acc; }
  const stat = S / (n * n * nwLR(e, L)); const cv = det === "ct" ? { "10%": 0.119, "5%": 0.146, "2.5%": 0.176, "1%": 0.216 } : { "10%": 0.347, "5%": 0.463, "2.5%": 0.574, "1%": 0.739 };
  return { test: "KPSS", stat, lags: L, n, cv, p: stat > cv["1%"] ? "< 0.01" : stat > cv["5%"] ? "0.01–0.05" : stat > cv["10%"] ? "0.05–0.10" : "> 0.10", stationary: stat < cv["5%"], det }; };
// 21c. Phillips-Perron Z(t)
const pp = (y, { det = "c", lags = null } = {}) => { const n = y.length - 1; const Y = y.slice(1), X1 = y.slice(0, -1); const cols = det === "ct" ? [X1, X1.map((_, i) => i + 1)] : [X1];
  const m = ols(Y, cols, { addConst: true }); if (!m) return null; const rho = m.b[1], se = m.se[1], tr = (rho - 1) / se; const L = lags != null ? lags : Math.floor(4 * (n / 100) ** 0.25);
  const g0 = m.sse / n, lam2 = nwLR(m.resid, L), s = Math.sqrt(m.s2); const Zt = Math.sqrt(g0 / lam2) * tr - (lam2 - g0) * n * se / (2 * Math.sqrt(lam2) * s);
  const cv = critVals(n, det, 1); return { test: "Phillips-Perron", stat: Zt, lags: L, n, cv: { "1%": cv[0], "5%": cv[1], "10%": cv[2] }, p: critP(Zt, cv), unitRoot: Zt > cv[1], det }; };

// 22. ARIMA(p,d,q) by conditional sum of squares; forecasts with intervals
const armaResid = (z, phi, th, c) => { const n = z.length, p = phi.length, q = th.length; const e = new Array(n).fill(0);
  for (let t = 0; t < n; t++) { let f = c; for (let i = 1; i <= p; i++) f += phi[i - 1] * (t - i >= 0 ? z[t - i] : mean(z)); for (let j = 1; j <= q; j++) f += th[j - 1] * (t - j >= 0 ? e[t - j] : 0); e[t] = z[t] - f; } return e; };
const arima = (y, { p = 1, d = 0, q = 0, h = 12, constant = true, level = 0.95 } = {}) => {
  const z = diff(y, d); const n = z.length; if (n < p + q + 8) return { error: "Not enough observations for this model." };
  const m0 = mean(z); const burn = Math.max(p, q);
  const css = (x) => { const phi = x.slice(0, p), th = x.slice(p, p + q), c = constant ? x[p + q] : 0;
    if (p && phi.reduce((a, b) => a + Math.abs(b), 0) >= 1.5) return 1e12; if (q && th.reduce((a, b) => a + Math.abs(b), 0) >= 1.5) return 1e12;
    const e = armaResid(z, phi, th, c); let s = 0; for (let t = burn; t < n; t++) s += e[t] * e[t]; return s; };
  const x0 = [...new Array(p).fill(0.1), ...new Array(q).fill(0.1), ...(constant ? [m0 * (1 - 0.1 * p)] : [])];
  const o = p + q + (constant ? 1 : 0) ? nelderMead(css, x0, { maxIter: 5000, tol: 1e-12, step: 0.1 }) : { x: [], f: css([]) };
  const phi = o.x.slice(0, p), th = o.x.slice(p, p + q), c = constant ? o.x[p + q] : 0; const e = armaResid(z, phi, th, c); const nn = n - burn; const s2 = o.f / nn;
  const k = p + q + (constant ? 1 : 0) + 1; const ll = -nn / 2 * (Math.log(2 * Math.PI * s2) + 1);
  // forecast differenced series
  const zz = [...z], ee = [...e]; const zf = []; for (let s = 0; s < h; s++) { let f = c; for (let i = 1; i <= p; i++) f += phi[i - 1] * zz[zz.length - i]; for (let j = 1; j <= q; j++) f += th[j - 1] * (s - j + 1 <= 0 ? ee[ee.length - j] : 0); zz.push(f); ee.push(0); zf.push(f); }
  // psi weights of the full ARIMA (AR polynomial times (1-L)^d)
  let ar = [1, ...phi.map(v => -v)]; for (let k2 = 0; k2 < d; k2++) { const nar = new Array(ar.length + 1).fill(0); ar.forEach((v, i) => { nar[i] += v; nar[i + 1] -= v; }); ar = nar; }
  const psi = [1]; for (let j = 1; j < h; j++) { let v = j <= q ? th[j - 1] : 0; for (let i = 1; i < ar.length && i <= j; i++) v -= ar[i] * psi[j - i]; psi.push(v); }
  let lev = zf; let base = y; for (let k2 = d; k2 > 0; k2--) { const lastLevel = diff(base, k2 - 1); let L = lastLevel[lastLevel.length - 1]; lev = lev.map(v => (L = L + v)); }
  const zc = normInv(1 - (1 - level) / 2); let cum = 0; const fc = lev.map((v, i) => { cum += psi[i] ** 2; const se = Math.sqrt(s2 * cum); return { h: i + 1, mean: v, lo: v - zc * se, hi: v + zc * se, se }; });
  return { p, d, q, constant, phi, theta: th, c, sigma2: s2, ll, aic: -2 * ll + 2 * k, bic: -2 * ll + Math.log(nn) * k, resid: e.slice(burn), forecast: fc, n: nn, ljungBox: ljungBox(e.slice(burn), Math.min(10, Math.floor(nn / 5)), p + q) }; };
const autoArima = (y, { maxP = 3, maxQ = 3, d = null, h = 12, by = "bic" } = {}) => { const dd = d != null ? d : (adf(y) || {}).unitRoot ? 1 : 0; let best = null, tried = [];
  for (let p = 0; p <= maxP; p++) for (let q = 0; q <= maxQ; q++) { const m = arima(y, { p, d: dd, q, h }); if (m.error) continue; tried.push({ model: `ARIMA(${p},${dd},${q})`, aic: m.aic, bic: m.bic }); if (!best || m[by] < best[by]) best = m; }
  return { best, tried: tried.sort((a, b) => a[by] - b[by]), d: dd, by }; };
const ljungBox = (e, m, fitdf = 0) => { const n = e.length, mu = mean(e); const c0 = e.reduce((a, v) => a + (v - mu) ** 2, 0); let Q = 0; for (let k = 1; k <= m; k++) { let c = 0; for (let t = k; t < n; t++) c += (e[t] - mu) * (e[t - k] - mu); Q += (c / c0) ** 2 / (n - k); } Q *= n * (n + 2); const df = Math.max(1, m - fitdf); return { Q, lags: m, df, p: chi2Sf(Q, df) }; };

// 23. VAR(p) by OLS, lag selection, orthogonalised impulse responses and variance decomposition
const varFit = (Ys, names, { p = 1, h = 12 } = {}) => {
  const K = Ys.length, n = Ys[0].length; const rows = []; for (let t = p; t < n; t++) { const r = []; for (let l = 1; l <= p; l++) for (let k = 0; k < K; k++) r.push(Ys[k][t - l]); rows.push(r); }
  const cols = rows[0].map((_, j) => rows.map(r => r[j])); const eqs = Ys.map(y => ols(y.slice(p), cols)); if (eqs.some(e => !e)) return { error: "VAR could not be estimated (too few observations or collinear series)." };
  const Tn = n - p; const E = eqs.map(e => e.resid); const Sig = E.map(a => E.map(b => a.reduce((s, v, i) => s + v * b[i], 0) / Tn));
  const A = []; for (let l = 0; l < p; l++) A.push(Ys.map((_, i) => Ys.map((__, j) => eqs[i].b[1 + l * K + j])));
  const ld = Math.log(det(Sig)); const kk = K * (K * p + 1); const crit = { aic: ld + 2 * kk / Tn, bic: ld + Math.log(Tn) * kk / Tn, hq: ld + 2 * Math.log(Math.log(Tn)) * kk / Tn };
  const P = chol(Sig) || eye(K); const Phi = [eye(K)]; for (let s = 1; s <= h; s++) { let M = zeros(K, K); for (let l = 1; l <= Math.min(s, p); l++) { const AP = mul(A[l - 1], Phi[s - l]); M = M.map((r, i) => r.map((v, j) => v + AP[i][j])); } Phi.push(M); }
  const Theta = Phi.map(F => mul(F, P)); const irf = []; for (let s = 0; s <= h; s++) { const row = { h: s }; for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) row[`${names[j]} → ${names[i]}`] = Theta[s][i][j]; irf.push(row); }
  const fevd = names.map((nm, i) => { const acc = new Array(K).fill(0); for (let s = 0; s <= h; s++) for (let j = 0; j < K; j++) acc[j] += Theta[s][i][j] ** 2; const tot = acc.reduce((a, b) => a + b, 0); return { variable: nm, ...Object.fromEntries(names.map((n2, j) => [`from ${n2}`, acc[j] / tot])) }; });
  const stable = (() => { // companion matrix spectral radius by power iteration on A'A bound fallback
    const Kp = K * p; const Cm = zeros(Kp, Kp); for (let l = 0; l < p; l++) for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) Cm[i][l * K + j] = A[l][i][j]; for (let i = K; i < Kp; i++) Cm[i][i - K] = 1;
    let v = new Array(Kp).fill(1), r = 0; for (let it = 0; it < 500; it++) { const w = mulv(Cm, v); const nr = Math.sqrt(w.reduce((a, b) => a + b * b, 0)); if (!nr) return 0; v = w.map(x => x / nr); r = nr; } return r; })();
  return { p, K, names, eqs: eqs.map((e, i) => ({ name: names[i], r2: e.r2, coefs: e.b.map((b, j) => ({ term: j === 0 ? "const" : `${names[(j - 1) % K]}(t-${Math.floor((j - 1) / K) + 1})`, b, se: e.se[j], t: e.t[j], p: e.p[j] })) })), Sigma: Sig, crit, irf, fevd, T: Tn, radius: stable }; };
const varSelect = (Ys, names, maxP = 8) => { const out = []; for (let p = 1; p <= maxP; p++) { const v = varFit(Ys.map(y => y.slice(maxP - p)), names, { p, h: 1 }); if (!v.error) out.push({ p, ...v.crit }); } const best = (k) => out.reduce((b, r) => (r[k] < b[k] ? r : b), out[0])?.p; return { table: out, aic: best("aic"), bic: best("bic"), hq: best("hq") }; };

// 25. Granger causality (x → y) with p lags: F test
const granger = (y, x, p = 2) => { const n = y.length; const Y = [], own = [], oth = []; for (let t = p; t < n; t++) { Y.push(y[t]); own.push([...Array(p)].map((_, l) => y[t - l - 1])); oth.push([...Array(p)].map((_, l) => x[t - l - 1])); }
  const cr = own[0].map((_, j) => own.map(r => r[j])); const cu = [...cr, ...oth[0].map((_, j) => oth.map(r => r[j]))]; const r = ols(Y, cr), u = ols(Y, cu); if (!r || !u) return null;
  const F = ((r.sse - u.sse) / p) / (u.sse / u.df); return { F, df1: p, df2: u.df, p: fPval(F, p, u.df), lags: p }; };

// 24a. Engle-Granger cointegration (y on xs)
const engleGranger = (y, xs, { det = "c" } = {}) => { const m = ols(y, xs); if (!m) return null; const a = adf(m.resid, { det: "n", N: xs.length + 1 }); const cv = critVals(a.n, "c", xs.length + 1);
  return { beta: m.b, resid: m.resid, adf: { ...a, cv: { "1%": cv[0], "5%": cv[1], "10%": cv[2] }, p: critP(a.stat, cv) }, cointegrated: a.stat < cv[1], r2: m.r2 }; };
// 24b. Johansen trace and maximum-eigenvalue tests (unrestricted constant). p = VAR lag order in levels
const JTR5 = [3.841, 15.495, 29.797, 47.856, 69.819, 95.754], JTR1 = [6.635, 19.937, 35.463, 54.681, 77.819, 104.96];
const JME5 = [3.841, 14.265, 21.132, 27.584, 33.877, 40.078], JME1 = [6.635, 18.52, 25.865, 32.717, 39.37, 45.87];
const johansen = (Ys, names, { p = 2 } = {}) => { const K = Ys.length, n = Ys[0].length; const dY = Ys.map(y => diff(y)); const k = p - 1; const Tn = n - p;
  const Z = []; for (let t = p; t < n; t++) { const r = []; for (let l = 1; l <= k; l++) for (let j = 0; j < K; j++) r.push(dY[j][t - 1 - l]); Z.push(r); }
  const Zc = Z[0] && Z[0].length ? Z[0].map((_, j) => Z.map(r => r[j])) : [];
  const resid = (v) => { const m = ols(v, Zc); return m ? m.resid : v.map(x => x - mean(v)); };
  const R0 = dY.map(d => resid(d.slice(p - 1))), R1 = Ys.map(y => resid(y.slice(p - 1, n - 1)));
  const S = (A, B) => A.map(a => B.map(b => a.reduce((s, v, i) => s + v * b[i], 0) / Tn)); const S00 = S(R0, R0), S01 = S(R0, R1), S10 = S(R1, R0), S11 = S(R1, R1);
  const L = chol(S11), S00i = inv(S00); if (!L || !S00i) return { error: "The series are collinear; drop one or difference them." };
  const Li = inv(L); const M = mul(mul(mul(mul(Li, S10), S00i), S01), T(Li)); const { values, vectors } = eigSym(M.map((r, i) => r.map((v, j) => (v + M[j][i]) / 2)));
  const lam = values.map(v => Math.min(Math.max(v, 0), 0.999999));
  const tests = lam.map((_, r) => { const tr = -Tn * lam.slice(r).reduce((a, l) => a + Math.log(1 - l), 0), me = -Tn * Math.log(1 - lam[r]); const m = K - r;
    return { r0: `r ≤ ${r}`, eigenvalue: lam[r], trace: tr, trace5: JTR5[m - 1], trace1: JTR1[m - 1], maxEig: me, maxEig5: JME5[m - 1], maxEig1: JME1[m - 1], rejectTrace: tr > JTR5[m - 1] }; });
  let rank = 0; for (const t of tests) { if (t.rejectTrace) rank++; else break; }
  const B = mul(T(Li), vectors); const vecs = [...Array(K).keys()].map(c => { const v = B.map(r => r[c]); return names.map((nm, i) => ({ name: nm, coef: v[i] / v[0] })); });
  return { tests, rank, vectors: vecs.slice(0, Math.max(rank, 1)), T: Tn, p }; };
// 24c. pairs trading on a cointegrated pair
const pairsTrade = (y, x, dates, { entry = 2, exit = 0.5, window = 0, cost = 0 } = {}) => { const m = ols(y, [x]); if (!m) return null; const a = m.b[0], b = m.b[1]; const s = y.map((v, i) => v - a - b * x[i]);
  const z = s.map((v, i) => { if (window > 5) { if (i < window) return null; const w = s.slice(i - window, i); return (v - mean(w)) / sd(w); } return (v - mean(s)) / sd(s); });
  let pos = 0; const path = []; let pnl = 0, trades = 0; const per = [];
  for (let t = 0; t < s.length; t++) { const zt = z[t]; if (t > 0) { const d = pos * (s[t] - s[t - 1]); pnl += d; per.push(d); }
    if (zt != null) { const old = pos; if (pos === 0 && zt > entry) pos = -1; else if (pos === 0 && zt < -entry) pos = 1; else if (pos !== 0 && Math.abs(zt) < exit) pos = 0; if (pos !== old) { trades++; pnl -= cost; } }
    path.push({ date: dates ? dates[t] : t, spread: s[t], z: zt, pos, pnl }); }
  const ds = diff(s), hl = ols(ds, [s.slice(0, -1)]); const half = hl && hl.b[1] < 0 ? -Math.log(2) / Math.log(1 + hl.b[1]) : null;
  return { alpha: a, hedge: b, halfLife: half, trades, pnl, path, sharpe: per.length > 2 && sd(per) > 0 ? mean(per) / sd(per) * Math.sqrt(252) : null, eg: engleGranger(y, [x]) }; };

// 26. structural breaks: Chow at a known date; Bai-Perron (dynamic programming, BIC) and sup-F for unknown dates
const segSSR = (y, X, i, j) => { const Y = y.slice(i, j + 1); const cols = X.map(c => c.slice(i, j + 1)); if (!cols.length) { const m = mean(Y); return Y.reduce((a, v) => a + (v - m) ** 2, 0); } const r = ols(Y, cols); return r ? r.sse : Infinity; };
const chow = (y, X, at) => { const n = y.length, k = X.length + 1; const s = segSSR(y, X, 0, n - 1), s1 = segSSR(y, X, 0, at - 1), s2 = segSSR(y, X, at, n - 1); const F = ((s - s1 - s2) / k) / ((s1 + s2) / (n - 2 * k)); return { F, df1: k, df2: n - 2 * k, p: fPval(F, k, n - 2 * k), at }; };
const baiPerron = (y, X = [], { maxBreaks = 5, trim = 0.15 } = {}) => { const n = y.length, k = X.length + 1, h = Math.max(k + 2, Math.floor(trim * n)); if (n < 2 * h) return { error: "Series too short for break tests." };
  const ssr = new Map(); const S = (i, j) => { const key = i * 100000 + j; if (!ssr.has(key)) ssr.set(key, segSSR(y, X, i, j)); return ssr.get(key); };
  const M = Math.min(maxBreaks, Math.floor(n / h) - 1); const best = [Array.from({ length: n }, (_, j) => ({ v: j >= h - 1 ? S(0, j) : Infinity, b: [] }))];
  for (let m = 1; m <= M; m++) { const row = []; for (let j = 0; j < n; j++) { let bv = Infinity, bb = []; for (let i = (m) * h - 1; i <= j - h; i++) { const prev = best[m - 1][i]; if (!isFinite(prev.v)) continue; const v = prev.v + S(i + 1, j); if (v < bv) { bv = v; bb = [...prev.b, i + 1]; } } row.push({ v: bv, b: bb }); } best.push(row); }
  const models = best.map((r, m) => { const s = r[n - 1]; const bic = n * Math.log(s.v / n) + ((m + 1) * k + m) * Math.log(n); return { breaks: m, ssr: s.v, bic, at: s.b }; }).filter(m => isFinite(m.ssr));
  const chosen = models.reduce((b, m) => (m.bic < b.bic ? m : b), models[0]);
  let supF = 0, supAt = null; for (let t = h; t <= n - h; t++) { const c = chow(y, X, t); if (c.F > supF) { supF = c.F; supAt = t; } }
  const cvSup = k === 1 ? { "10%": 7.17, "5%": 8.85, "1%": 12.35 } : k === 2 ? { "10%": 10.01, "5%": 11.79, "1%": 15.69 } : null;
  const segs = []; const cuts = [0, ...chosen.at, n]; for (let s = 0; s + 1 < cuts.length; s++) { const a = cuts[s], b = cuts[s + 1] - 1; const Y = y.slice(a, b + 1); segs.push({ from: a, to: b, mean: mean(Y), sd: sd(Y), n: Y.length }); }
  return { models, chosen, segments: segs, supF, supAt, cvSup, trim: h }; };

// 27. two-state Markov switching in mean and variance (Hamilton filter + Kim smoother, EM)
const markovSwitch = (r, { iters = 300, tol = 1e-8 } = {}) => { const x = r.filter(isFinite); const n = x.length; const q = [...x].sort((a, b) => a - b);
  let mu = [mean(q.slice(Math.floor(n / 2))), mean(q.slice(0, Math.floor(n / 2)))], sg = [sd(x) * 0.7, sd(x) * 1.5], P = [[0.95, 0.05], [0.05, 0.95]]; let llOld = -Infinity, xi, xis, ll;
  const dens = (v, k) => normPdf((v - mu[k]) / sg[k]) / sg[k];
  for (let it = 0; it < iters; it++) {
    xi = []; const pred = []; ll = 0; let p0 = [(1 - P[1][1]) / (2 - P[0][0] - P[1][1]), (1 - P[0][0]) / (2 - P[0][0] - P[1][1])];
    for (let t = 0; t < n; t++) { const pr = t === 0 ? p0 : [xi[t - 1][0] * P[0][0] + xi[t - 1][1] * P[1][0], xi[t - 1][0] * P[0][1] + xi[t - 1][1] * P[1][1]]; pred.push(pr);
      const f = [pr[0] * dens(x[t], 0), pr[1] * dens(x[t], 1)]; const s = f[0] + f[1] || 1e-300; ll += Math.log(s); xi.push([f[0] / s, f[1] / s]); }
    xis = new Array(n); xis[n - 1] = xi[n - 1]; const pair = [[0, 0], [0, 0]];
    for (let t = n - 2; t >= 0; t--) { const s = [0, 0]; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const v = xi[t][i] * P[i][j] * xis[t + 1][j] / Math.max(pred[t + 1][j], 1e-300); s[i] += v; pair[i][j] += v; } xis[t] = s; }
    for (let k = 0; k < 2; k++) { const w = xis.map(v => v[k]); const sw = w.reduce((a, b) => a + b, 0) || 1e-12; mu[k] = w.reduce((a, v, t) => a + v * x[t], 0) / sw; sg[k] = Math.sqrt(Math.max(w.reduce((a, v, t) => a + v * (x[t] - mu[k]) ** 2, 0) / sw, 1e-12)); }
    for (let i = 0; i < 2; i++) { const s = pair[i][0] + pair[i][1] || 1; P[i] = [pair[i][0] / s, pair[i][1] / s]; }
    if (Math.abs(ll - llOld) < tol) break; llOld = ll; }
  const order = sg[0] <= sg[1] ? [0, 1] : [1, 0]; // state 1 = calm (lower volatility)
  const st = order.map((k, i) => ({ state: i === 0 ? "Calm" : "Turbulent", mean: mu[k], sd: sg[k], stay: P[k][k], duration: 1 / (1 - P[k][k]), share: mean(xis.map(v => v[k])) }));
  return { states: st, smoothed: xis.map(v => v[order[1]]), filtered: xi.map(v => v[order[1]]), ll, n, P: order.map(i => order.map(j => P[i][j])) }; };

// 28. Kalman filter: y_t = a + b_t x_t + e, b_t = b_{t-1} + w. MLE of the two variances, RTS smoother
const kalmanBeta = (y, x, { burn = 3 } = {}) => { const n = Math.min(y.length, x.length);
  const run = (Ve, Vw, keep = false) => { let a = [0, 0], P = [[1e6, 0], [0, 1e6]]; let ll = 0; const fa = [], fP = [], pa = [], pP = [];
    for (let t = 0; t < n; t++) { const Pp = [[P[0][0], P[0][1]], [P[1][0], P[1][1] + Vw]]; const ap = a.slice(); const H = [1, x[t]]; const yhat = ap[0] + ap[1] * x[t];
      const PH = [Pp[0][0] * H[0] + Pp[0][1] * H[1], Pp[1][0] * H[0] + Pp[1][1] * H[1]]; const F = H[0] * PH[0] + H[1] * PH[1] + Ve; const v = y[t] - yhat; const K = [PH[0] / F, PH[1] / F];
      a = [ap[0] + K[0] * v, ap[1] + K[1] * v]; P = [[Pp[0][0] - K[0] * PH[0], Pp[0][1] - K[0] * PH[1]], [Pp[1][0] - K[1] * PH[0], Pp[1][1] - K[1] * PH[1]]];
      if (t >= burn) ll += -0.5 * (Math.log(2 * Math.PI * F) + v * v / F); if (keep) { fa.push(a.slice()); fP.push(P.map(r => r.slice())); pa.push(ap); pP.push(Pp); } }
    return { ll, fa, fP, pa, pP }; };
  const ve0 = variance(y.slice(0, n)) * 0.5; const o = nelderMead(th => -run(Math.exp(th[0]), Math.exp(th[1])).ll, [Math.log(ve0), Math.log(ve0 * 1e-3)], { maxIter: 3000, tol: 1e-10, step: 1 });
  const Ve = Math.exp(o.x[0]), Vw = Math.exp(o.x[1]); const r = run(Ve, Vw, true);
  const sm = r.fa.map(v => v.slice()); for (let t = n - 2; t >= 0; t--) { const Pn = r.pP[t + 1]; const J = mul(r.fP[t], inv(Pn) || eye(2)); const d = [sm[t + 1][0] - r.pa[t + 1][0], sm[t + 1][1] - r.pa[t + 1][1]]; sm[t] = [r.fa[t][0] + J[0][0] * d[0] + J[0][1] * d[1], r.fa[t][1] + J[1][0] * d[0] + J[1][1] * d[1]]; }
  return { Ve, Vw, ll: -o.f, filtered: r.fa.map((v, t) => ({ t, alpha: v[0], beta: v[1], betaSE: Math.sqrt(Math.max(r.fP[t][1][1], 0)) })), smoothed: sm.map((v, t) => ({ t, alpha: v[0], beta: v[1] })), staticBeta: (ols(y.slice(0, n), [x.slice(0, n)]) || { b: [0, NaN] }).b[1] }; };

export { diff, adf, kpss, pp, arima, autoArima, ljungBox, varFit, varSelect, granger, engleGranger, johansen, pairsTrade, chow, baiPerron, markovSwitch, kalmanBeta, critVals };
