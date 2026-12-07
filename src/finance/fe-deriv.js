// finance/fe-deriv.js — options (Black-Scholes, Greeks, implied volatility, binomial trees, Monte Carlo), bonds and yield curves,
// credit (Merton distance-to-default, logit/probit default models) and tail risk (extreme value theory, copulas)
import { mean, sd, quantile, normCdf, normPdf, normInv, rng, normalGen, ols, inv, mul, mulv, T, nelderMead, mleSE, tCdf, tInv, tPdf, lgamma, chol, corr, zeros } from "./fe-core";

// 29. Black-Scholes-Merton with continuous dividend yield q
const bs = ({ S, K, T: t, r, sigma, q = 0, type = "call" }) => { if (!(t > 0) || !(sigma > 0)) { const iv = type === "call" ? Math.max(S - K, 0) : Math.max(K - S, 0); return { price: iv, delta: NaN, gamma: NaN, vega: NaN, theta: NaN, rho: NaN }; }
  const st = sigma * Math.sqrt(t); const d1 = (Math.log(S / K) + (r - q + sigma * sigma / 2) * t) / st, d2 = d1 - st; const dq = Math.exp(-q * t), dr = Math.exp(-r * t);
  const call = type === "call"; const price = call ? S * dq * normCdf(d1) - K * dr * normCdf(d2) : K * dr * normCdf(-d2) - S * dq * normCdf(-d1);
  const delta = call ? dq * normCdf(d1) : dq * (normCdf(d1) - 1); const gamma = dq * normPdf(d1) / (S * st); const vega = S * dq * normPdf(d1) * Math.sqrt(t) / 100;
  const theta = (call ? -S * dq * normPdf(d1) * sigma / (2 * Math.sqrt(t)) - r * K * dr * normCdf(d2) + q * S * dq * normCdf(d1) : -S * dq * normPdf(d1) * sigma / (2 * Math.sqrt(t)) + r * K * dr * normCdf(-d2) - q * S * dq * normCdf(-d1)) / 365;
  const rho = (call ? K * t * dr * normCdf(d2) : -K * t * dr * normCdf(-d2)) / 100; return { price, delta, gamma, vega, theta, rho, d1, d2 }; };
// 30. implied volatility (Newton with bisection fallback)
const impliedVol = ({ price, S, K, T: t, r, q = 0, type = "call" }) => { const lo0 = type === "call" ? Math.max(S * Math.exp(-q * t) - K * Math.exp(-r * t), 0) : Math.max(K * Math.exp(-r * t) - S * Math.exp(-q * t), 0);
  if (price < lo0 - 1e-10) return { error: "Price is below the option's intrinsic value; no volatility fits it." };
  let s = 0.3; for (let i = 0; i < 50; i++) { const b = bs({ S, K, T: t, r, sigma: s, q, type }); const d = b.price - price; if (Math.abs(d) < 1e-8) return { iv: s, iterations: i }; const v = b.vega * 100; if (!(v > 1e-8)) break; s -= d / v; if (!(s > 1e-4) || s > 5) break; }
  let a = 1e-4, c = 5; for (let i = 0; i < 200; i++) { const m = (a + c) / 2; if (bs({ S, K, T: t, r, sigma: m, q, type }).price > price) c = m; else a = m; } return { iv: (a + c) / 2, iterations: 200 }; };
// 31. Cox-Ross-Rubinstein binomial tree (American or European)
const binomial = ({ S, K, T: t, r, sigma, q = 0, type = "call", steps = 200, american = true }) => { const dt = t / steps, u = Math.exp(sigma * Math.sqrt(dt)), d = 1 / u, p = (Math.exp((r - q) * dt) - d) / (u - d), disc = Math.exp(-r * dt);
  if (!(p > 0 && p < 1)) return { error: "Inputs give an invalid tree (try more steps)." }; const pay = (s) => (type === "call" ? Math.max(s - K, 0) : Math.max(K - s, 0));
  let v = Array.from({ length: steps + 1 }, (_, j) => pay(S * u ** j * d ** (steps - j))); let early = 0;
  for (let i = steps - 1; i >= 0; i--) { const nv = []; for (let j = 0; j <= i; j++) { const cont = disc * (p * v[j + 1] + (1 - p) * v[j]); const ex = pay(S * u ** j * d ** (i - j)); if (american && ex > cont) { nv.push(ex); early++; } else nv.push(cont); } v = nv; }
  const eu = bs({ S, K, T: t, r, sigma, q, type }).price; return { price: v[0], european: eu, earlyExercisePremium: v[0] - eu, steps, u, d, p, earlyNodes: early }; };
// 32. Monte Carlo under geometric Brownian motion: European, Asian (arithmetic average) and up-and-out barrier,
//     with antithetic variates and a control variate (the discounted terminal price)
const monteCarlo = ({ S, K, T: t, r, sigma, q = 0, type = "call", style = "european", barrier = null, paths = 20000, steps = 52, seed = 11, antithetic = true, control = true }) => {
  const g = normalGen(rng(seed)); const dt = t / steps, drift = (r - q - sigma * sigma / 2) * dt, vol = sigma * Math.sqrt(dt), disc = Math.exp(-r * t);
  const pay = (s) => (type === "call" ? Math.max(s - K, 0) : Math.max(K - s, 0)); const X = [], Y = []; const show = [];
  const one = (zs, keep) => { let s = S, sumS = 0, alive = true; const path = keep ? [S] : null; for (let i = 0; i < steps; i++) { s *= Math.exp(drift + vol * zs[i]); sumS += s; if (barrier && s >= barrier) alive = false; if (keep) path.push(s); }
    if (keep) show.push(path); const avg = sumS / steps; const v = style === "asian" ? pay(avg) : style === "barrier" ? (alive ? pay(s) : 0) : pay(s); return { v: disc * v, sT: disc * s }; };
  const n = antithetic ? Math.ceil(paths / 2) : paths;
  for (let k = 0; k < n; k++) { const zs = Array.from({ length: steps }, () => g()); const a = one(zs, k < 25); if (antithetic) { const b = one(zs.map(z => -z), false); X.push((a.v + b.v) / 2); Y.push((a.sT + b.sT) / 2); } else { X.push(a.v); Y.push(a.sT); } }
  let est = X; let cvBeta = 0; if (control) { const my = mean(Y), mx = mean(X); let c = 0, v = 0; for (let i = 0; i < X.length; i++) { c += (X[i] - mx) * (Y[i] - my); v += (Y[i] - my) ** 2; } cvBeta = v > 0 ? c / v : 0; const EY = S * Math.exp(-q * t); est = X.map((x, i) => x - cvBeta * (Y[i] - EY)); }
  const price = mean(est), se = sd(est) / Math.sqrt(est.length), plain = sd(X) / Math.sqrt(X.length);
  return { price, se, lo: price - 1.96 * se, hi: price + 1.96 * se, paths: antithetic ? n * 2 : n, steps, varianceReduction: plain > 0 ? 1 - (se / plain) ** 2 : 0, cvBeta, bs: style === "european" ? bs({ S, K, T: t, r, sigma, q, type }).price : null, sample: show.slice(0, 20) }; };

// 33. bonds: price, yield, durations, convexity, DV01. freq coupons per year, yields as decimals
const bondCash = ({ face = 100, coupon = 0.05, years = 10, freq = 2 }) => { const n = Math.round(years * freq); const c = face * coupon / freq; return Array.from({ length: n }, (_, i) => ({ t: (i + 1) / freq, cf: c + (i === n - 1 ? face : 0) })); };
const bondPrice = (p, y) => { const f = p.freq || 2; return bondCash(p).reduce((s, x) => s + x.cf / (1 + y / f) ** (x.t * f), 0); };
const bondYield = (p, price) => { let y = p.coupon || 0.05; for (let i = 0; i < 100; i++) { const f = bondPrice(p, y) - price; const d = (bondPrice(p, y + 1e-6) - bondPrice(p, y - 1e-6)) / 2e-6; if (!d) break; const ny = y - f / d; if (Math.abs(ny - y) < 1e-12) return ny; y = ny; } return y; };
const bondRisk = (p, y) => { const f = p.freq || 2; const cfs = bondCash(p); const P = bondPrice(p, y); let mac = 0, conv = 0; cfs.forEach(x => { const df = 1 / (1 + y / f) ** (x.t * f); mac += x.t * x.cf * df; conv += x.cf * df * x.t * (x.t + 1 / f); });
  mac /= P; const mod = mac / (1 + y / f); conv = conv / (P * (1 + y / f) ** 2); return { price: P, macaulay: mac, modified: mod, convexity: conv, dv01: mod * P / 10000, cashflows: cfs, yield: y,
    shocks: [-200, -100, -50, 50, 100, 200].map(bp => { const dy = bp / 10000; const exact = bondPrice(p, y + dy); const approx = P * (1 - mod * dy + 0.5 * conv * dy * dy); return { shift: bp, exact, approx, change: exact / P - 1 }; }) }; };
// 34. Nelson-Siegel and Svensson yield-curve fitting (grid over decay, least squares for levels)
const nsLoad = (m, l) => { const x = m / l; const a = (1 - Math.exp(-x)) / x; return [1, a, a - Math.exp(-x)]; };
const fitCurve = (mats, ylds, { model = "ns" } = {}) => { let best = null;
  const tryFit = (l1, l2) => { const X = mats.map(m => { const a = nsLoad(m, l1); if (model === "svensson") { const b = nsLoad(m, l2); a.push(b[2]); } return a.slice(1); }); const cols = X[0].map((_, j) => X.map(r => r[j])); const r = ols(ylds, cols); if (r && (!best || r.sse < best.sse)) best = { sse: r.sse, b: r.b, l1, l2, r2: r.r2 }; };
  const grid = [0.2, 0.3, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]; for (const l1 of grid) { if (model === "svensson") { for (const l2 of grid) if (l2 > l1) tryFit(l1, l2); } else tryFit(l1); }
  if (!best) return { error: "Need at least four maturities." }; const yAt = (m) => { const a = nsLoad(m, best.l1); let v = best.b[0] + best.b[1] * a[1] + best.b[2] * a[2]; if (model === "svensson") v += best.b[3] * nsLoad(m, best.l2)[2]; return v; };
  const maxM = Math.max(...mats); const curve = Array.from({ length: 60 }, (_, i) => { const m = 0.08 + (maxM - 0.08) * i / 59; return { m, fit: yAt(m) }; });
  return { model, params: { beta0_level: best.b[0], beta1_slope: best.b[1], beta2_curvature: best.b[2], ...(model === "svensson" ? { beta3: best.b[3], lambda2: best.l2 } : {}), lambda1: best.l1 }, r2: best.r2, rmse: Math.sqrt(best.sse / mats.length), points: mats.map((m, i) => ({ m, actual: ylds[i], fit: yAt(m) })), curve, yAt }; };

// 35. Merton distance-to-default: solve for asset value and volatility from equity
const merton = ({ E, sigmaE, D, r, T: t = 1, mu = null }) => { let V = E + D, sV = sigmaE * E / (E + D);
  for (let i = 0; i < 500; i++) { const st = sV * Math.sqrt(t); const d1 = (Math.log(V / D) + (r + sV * sV / 2) * t) / st, d2 = d1 - st; const Eh = V * normCdf(d1) - D * Math.exp(-r * t) * normCdf(d2);
    const nV = V - (Eh - E) / Math.max(normCdf(d1), 1e-8); const nS = sigmaE * E / (normCdf(d1) * nV); if (!isFinite(nV) || !isFinite(nS)) return { error: "No solution; check the inputs (equity, debt and volatility must be positive)." };
    if (Math.abs(nV - V) < 1e-9 * V && Math.abs(nS - sV) < 1e-10) { V = nV; sV = nS; break; } V = nV; sV = Math.max(nS, 1e-6); }
  const drift = mu != null ? mu : r; const DD = (Math.log(V / D) + (drift - sV * sV / 2) * t) / (sV * Math.sqrt(t)); return { V, sigmaV: sV, DD, PD: normCdf(-DD), leverage: D / V, spread: -Math.log((V * normCdf(-(DD + sV * Math.sqrt(t))) + D * Math.exp(-r * t) * normCdf(DD)) / (D * Math.exp(-r * t))) / t }; };
// 36. logit / probit default model by Newton-Raphson, with AUC and KS
const binaryModel = (y, Xcols, names, { link = "logit" } = {}) => { const n = y.length, X = y.map((_, i) => [1, ...Xcols.map(c => c[i])]), k = X[0].length; let b = new Array(k).fill(0);
  const F = (z) => (link === "logit" ? 1 / (1 + Math.exp(-z)) : normCdf(z)); const f = (z) => (link === "logit" ? F(z) * (1 - F(z)) : normPdf(z));
  let H = null; for (let it = 0; it < 100; it++) { const g = new Array(k).fill(0); const Hm = zeros(k, k); for (let i = 0; i < n; i++) { const z = X[i].reduce((s, v, j) => s + v * b[j], 0); const p = Math.min(Math.max(F(z), 1e-10), 1 - 1e-10); const d = f(z);
      const w = d / (p * (1 - p)); for (let a = 0; a < k; a++) { g[a] += w * (y[i] - p) * X[i][a]; for (let c = 0; c < k; c++) Hm[a][c] += w * d * X[i][a] * X[i][c]; } }
    H = inv(Hm); if (!H) return { error: "The model could not be estimated (perfect separation or collinear predictors)." }; const step = mulv(H, g); b = b.map((v, i) => v + step[i]); if (Math.max(...step.map(Math.abs)) < 1e-9) break; }
  const p = X.map(r => F(r.reduce((s, v, j) => s + v * b[j], 0))); const ll = y.reduce((s, v, i) => s + (v ? Math.log(Math.max(p[i], 1e-12)) : Math.log(Math.max(1 - p[i], 1e-12))), 0); const pb = mean(y); const ll0 = n * (pb * Math.log(pb) + (1 - pb) * Math.log(1 - pb));
  const se = H.map((r, i) => Math.sqrt(Math.max(r[i], 0))); const ord = p.map((v, i) => [v, y[i]]).sort((a, b2) => b2[0] - a[0]); const P = y.filter(v => v).length, N = n - P; let tp = 0, fp = 0, auc = 0, ks = 0; for (const [, v] of ord) { if (v) tp++; else { fp++; auc += tp; } ks = Math.max(ks, Math.abs(tp / P - fp / N)); } auc /= (P * N || 1);
  return { link, coefs: ["const", ...names].map((nm, i) => ({ name: nm, b: b[i], se: se[i], z: b[i] / se[i], p: 2 * (1 - normCdf(Math.abs(b[i] / se[i]))), ...(link === "logit" ? { oddsRatio: Math.exp(b[i]) } : {}) })), ll, pseudoR2: 1 - ll / ll0, auc, ks, n, events: P, prob: p }; };
// 37. extreme value theory: peaks over threshold with a generalised Pareto fit to losses
const evtPOT = (rets, { u = 0.95, levels = [0.99, 0.995, 0.999] } = {}) => { const L = rets.filter(isFinite).map(r => -r); const n = L.length; const th = quantile(L, u); const ex = L.filter(v => v > th).map(v => v - th); const Nu = ex.length;
  if (Nu < 15) return { error: "Too few losses above the threshold; lower it or use more data." };
  const nll = ([xi, ls]) => { const s = Math.exp(ls); let v = Nu * Math.log(s); for (const y of ex) { const z = 1 + xi * y / s; if (z <= 0) return 1e12; v += Math.abs(xi) < 1e-8 ? y / s : (1 + 1 / xi) * Math.log(z); } return v; };
  const o = nelderMead(nll, [0.1, Math.log(mean(ex))], { maxIter: 3000, tol: 1e-12, step: 0.2 }); const [xi, ls] = o.x; const beta = Math.exp(ls); const se = mleSE(nll, o.x);
  const est = levels.map(q => { const VaR = th + beta / xi * (((n / Nu) * (1 - q)) ** -xi - 1); const ES = xi < 1 ? (VaR + beta - xi * th) / (1 - xi) : Infinity; return { level: q, VaR, ES, empirical: quantile(L, q) }; });
  const me = []; const qs = [0.8, 0.85, 0.9, 0.925, 0.95, 0.96, 0.97, 0.98]; for (const qq of qs) { const t = quantile(L, qq); const e = L.filter(v => v > t); if (e.length > 3) me.push({ threshold: t, meanExcess: mean(e.map(v => v - t)), n: e.length }); }
  return { threshold: th, exceedances: Nu, xi, beta, seXi: se[0], tail: xi > 0 ? "heavy (Fréchet-type)" : xi < -0.05 ? "bounded" : "thin (Gumbel-type)", estimates: est, meanExcess: me, n }; };
// 38. copulas: Gaussian and Student-t fitted to pseudo-observations; tail dependence and joint-crash probability
const ranks = (a) => { const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]); const r = new Array(a.length); idx.forEach(([, i], k) => { r[i] = (k + 1) / (a.length + 1); }); return r; };
const kendall = (a, b) => { let c = 0, d = 0; const n = Math.min(a.length, 600); for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const s = Math.sign(a[i] - a[j]) * Math.sign(b[i] - b[j]); if (s > 0) c++; else if (s < 0) d++; } return (c - d) / (c + d || 1); };
const copulaFit = (cols, names, { q = 0.05, sims = 20000, seed = 5 } = {}) => { const k = cols.length; const n = Math.min(...cols.map(c => c.length)); const U = cols.map(c => ranks(c.slice(0, n)));
  const Rg = U.map(a => U.map(b => corr(a.map(normInv), b.map(normInv)))); const Rt = cols.map((a, i) => cols.map((b, j) => (i === j ? 1 : Math.sin(Math.PI * kendall(a.slice(0, n), b.slice(0, n)) / 2))));
  const L = chol(Rt); const Ri = inv(Rt); const ldet = L ? 2 * L.reduce((s, r, i) => s + Math.log(r[i]), 0) : NaN;
  const nFit = Math.min(n, 800); const tLL = (v) => { let s = 0; for (let t = 0; t < nFit; t++) { const x = U.map(u => tInv(u[t], v)); const Rx = mulv(Ri, x); const q2 = x.reduce((a, xi, i) => a + xi * Rx[i], 0); s += lgamma((v + k) / 2) + (k - 1) * lgamma(v / 2) - k * lgamma((v + 1) / 2) - 0.5 * ldet - (v + k) / 2 * Math.log(1 + q2 / v) + (v + 1) / 2 * x.reduce((a, xi) => a + Math.log(1 + xi * xi / v), 0); } return s; };
  let bestV = null; if (Ri) for (const v of [2.5, 3, 4, 5, 6, 8, 10, 15, 20, 30]) { const l = tLL(v); if (!bestV || l > bestV.ll) bestV = { v, ll: l }; }
  const nu = bestV ? bestV.v : 10; const lam = (r) => 2 * tCdf(-Math.sqrt((nu + 1) * (1 - r) / (1 + r)), nu + 1);
  const pairs = []; for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) { const emp = U[i].filter((u, t) => u <= q && U[j][t] <= q).length / n; pairs.push({ pair: `${names[i]} & ${names[j]}`, gaussRho: Rg[i][j], kendallTau: kendall(cols[i].slice(0, n), cols[j].slice(0, n)), tRho: Rt[i][j], tailDependence: lam(Rt[i][j]), empiricalJointCrash: emp, independentJointCrash: q * q }); }
  // simulate joint crash probability under each copula
  const g = normalGen(rng(seed)); const Lg = chol(Rg); const simCrash = (useT) => { let hit = 0; const Lc = useT ? L : Lg; if (!Lc) return NaN; for (let s = 0; s < sims; s++) { const z = Array.from({ length: k }, () => g()); const x = mulv(Lc, z); let w = 1; if (useT) { let c2 = 0; for (let i = 0; i < nu; i++) c2 += g() ** 2; w = Math.sqrt(nu / c2); }
      const u = x.map(v => (useT ? tCdf(v * w, nu) : normCdf(v))); if (u.every(v => v <= q)) hit++; } return hit / sims; };
  return { nu, tLL: bestV ? bestV.ll : null, pairs, jointCrash: { level: q, gaussian: simCrash(false), studentT: simCrash(true), empirical: U[0].filter((_, t) => U.every(u => u[t] <= q)).length / n }, n, names }; };

export { bs, impliedVol, binomial, monteCarlo, bondCash, bondPrice, bondYield, bondRisk, fitCurve, merton, binaryModel, evtPOT, copulaFit, kendall };
