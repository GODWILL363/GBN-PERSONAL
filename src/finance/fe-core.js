// finance/fe-core.js — numerical building blocks for the Financial Engineering lab
// Pure functions, no React. Distributions, linear algebra, OLS with robust errors, optimiser, random numbers.

// ── basic helpers ──
const isNum = (v) => typeof v === "number" && isFinite(v);
const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
const mean = (a) => a.length ? sum(a) / a.length : NaN;
const variance = (a, ddof = 1) => { const n = a.length; if (n - ddof <= 0) return NaN; const m = mean(a); let s = 0; for (const v of a) s += (v - m) ** 2; return s / (n - ddof); };
const sd = (a, ddof = 1) => Math.sqrt(variance(a, ddof));
const skewness = (a) => { const n = a.length, m = mean(a), s = sd(a, 0); if (!(s > 0)) return NaN; let t = 0; for (const v of a) t += ((v - m) / s) ** 3; return t / n; };
const kurtosisEx = (a) => { const n = a.length, m = mean(a), s = sd(a, 0); if (!(s > 0)) return NaN; let t = 0; for (const v of a) t += ((v - m) / s) ** 4; return t / n - 3; };
const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y); if (!s.length) return NaN; const h = (s.length - 1) * p; const lo = Math.floor(h), hi = Math.ceil(h); return s[lo] + (s[hi] - s[lo]) * (h - lo); };
const cov = (a, b) => { const n = Math.min(a.length, b.length); const ma = mean(a.slice(0, n)), mb = mean(b.slice(0, n)); let s = 0; for (let i = 0; i < n; i++) s += (a[i] - ma) * (b[i] - mb); return s / (n - 1); };
const corr = (a, b) => cov(a, b) / (sd(a) * sd(b));
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// ── distributions ──
const normPdf = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
const normCdf = (x) => { // Hart / West, double precision ~1e-15
  const z = Math.abs(x); let p;
  if (z > 37) p = 0;
  else { const e = Math.exp(-z * z / 2);
    if (z < 7.07106781186547) { const n = ((((((0.0352624965998911 * z + 0.700383064443688) * z + 6.37396220353165) * z + 33.912866078383) * z + 112.079291497871) * z + 221.213596169931) * z + 220.206867912376);
      const d = (((((((0.0883883476483184 * z + 1.75566716318264) * z + 16.064177579207) * z + 86.7807322029461) * z + 296.564248779674) * z + 637.333633378831) * z + 793.826512519948) * z + 440.413735824752);
      p = e * n / d; }
    else p = e / (z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))))) / 2.506628274631; }
  return x > 0 ? 1 - p : p; };
const normInv = (p) => { // Acklam with one Newton step
  if (p <= 0) return -Infinity; if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425; let q, r, x;
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  else if (p <= 1 - pl) { q = p - 0.5; r = q * q; x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  else { q = Math.sqrt(-2 * Math.log(1 - p)); x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const e = normCdf(x) - p; const u = e * Math.sqrt(2 * Math.PI) * Math.exp(x * x / 2); return x - u / (1 + x * u / 2); };
const lgamma = (x) => { const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lgamma(1 - x);
  x -= 1; let a = c[0]; const t = x + g + 0.5; for (let i = 1; i < 9; i++) a += c[i] / (x + i); return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a); };
const gammaP = (s, x) => { // regularised lower incomplete gamma
  if (x <= 0) return 0;
  if (x < s + 1) { let sumv = 1 / s, term = 1 / s; for (let n = 1; n < 500; n++) { term *= x / (s + n); sumv += term; if (Math.abs(term) < Math.abs(sumv) * 1e-15) break; } return sumv * Math.exp(-x + s * Math.log(x) - lgamma(s)); }
  let b = x + 1 - s, c = 1e300, d = 1 / b, h = d; for (let i = 1; i < 500; i++) { const an = -i * (i - s); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break; }
  return 1 - Math.exp(-x + s * Math.log(x) - lgamma(s)) * h; };
const chi2Cdf = (x, k) => gammaP(k / 2, x / 2);
const chi2Sf = (x, k) => 1 - chi2Cdf(x, k);
const betacf = (a, b, x) => { let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-300) d = 1e-300; d = 1 / d; let h = d;
  for (let m = 1; m <= 300; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300; c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-15) break; }
  return h; };
const betaI = (a, b, x) => { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; };
const tCdf = (t, v) => { const x = v / (v + t * t); const p = 0.5 * betaI(v / 2, 0.5, x); return t > 0 ? 1 - p : p; };
const tPval = (t, v) => 2 * (1 - tCdf(Math.abs(t), v));
const tInv = (p, v) => { let lo = -200, hi = 200; for (let i = 0; i < 64; i++) { const m = (lo + hi) / 2; if (tCdf(m, v) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
const tPdf = (x, v) => Math.exp(lgamma((v + 1) / 2) - lgamma(v / 2) - 0.5 * Math.log(v * Math.PI) - (v + 1) / 2 * Math.log(1 + x * x / v));
const fPval = (f, d1, d2) => (f <= 0 ? 1 : betaI(d2 / 2, d1 / 2, d2 / (d2 + d1 * f)));

// ── random numbers (seeded, reproducible) ──
const rng = (seed = 12345) => { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const normalGen = (u) => { let spare = null; return () => { if (spare != null) { const s = spare; spare = null; return s; } let x, y, r; do { x = 2 * u() - 1; y = 2 * u() - 1; r = x * x + y * y; } while (r >= 1 || r === 0); const f = Math.sqrt(-2 * Math.log(r) / r); spare = y * f; return x * f; }; };

// ── linear algebra (small dense matrices as arrays of rows) ──
const zeros = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));
const eye = (n) => { const m = zeros(n, n); for (let i = 0; i < n; i++) m[i][i] = 1; return m; };
const T = (A) => A[0].map((_, j) => A.map(r => r[j]));
const mul = (A, B) => { const n = A.length, m = B[0].length, k = B.length; const C = zeros(n, m); for (let i = 0; i < n; i++) for (let p = 0; p < k; p++) { const a = A[i][p]; if (a === 0) continue; for (let j = 0; j < m; j++) C[i][j] += a * B[p][j]; } return C; };
const mulv = (A, v) => A.map(r => { let s = 0; for (let j = 0; j < v.length; j++) s += r[j] * v[j]; return s; });
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const add = (A, B, k = 1) => A.map((r, i) => r.map((v, j) => v + k * B[i][j]));
const scale = (A, k) => A.map(r => r.map(v => v * k));
const inv = (A) => { const n = A.length; const M = A.map((r, i) => [...r, ...eye(n)[i]]);
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null; [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c]; for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f !== 0) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; } }
  return M.map(r => r.slice(n)); };
const chol = (A) => { const n = A.length, L = zeros(n, n); for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = A[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]; if (i === j) { if (s <= 0) return null; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j]; } return L; };
const det = (A) => { const n = A.length; const M = A.map(r => [...r]); let d = 1; for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-300) return 0; if (p !== c) { [M[c], M[p]] = [M[p], M[c]]; d = -d; } d *= M[c][c]; for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let j = c; j < n; j++) M[r][j] -= f * M[c][j]; } } return d; };
// symmetric eigen-decomposition (Jacobi). Returns { values (desc), vectors (columns) }
const eigSym = (A) => { const n = A.length; const a = A.map(r => [...r]); const v = eye(n);
  for (let sweep = 0; sweep < 100; sweep++) { let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] ** 2; if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) { if (Math.abs(a[p][q]) < 1e-300) continue; const th = (a[q][q] - a[p][p]) / (2 * a[p][q]); const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)); const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; } } }
  const idx = [...Array(n).keys()].sort((i, j) => a[j][j] - a[i][i]); return { values: idx.map(i => a[i][i]), vectors: v.map(r => idx.map(i => r[i])) }; };
const covMatrix = (cols) => cols.map(a => cols.map(b => cov(a, b)));

// ── OLS with classical, HC1 or Newey-West errors. X without constant; addConst adds one at the front ──
const ols = (y, Xcols, { addConst = true, se = "classic", lags = null, names = null } = {}) => {
  const n = y.length; const X = []; for (let i = 0; i < n; i++) { const r = addConst ? [1] : []; for (const c of Xcols) r.push(c[i]); X.push(r); }
  const k = X[0].length; if (n <= k) return null;
  const Xt = T(X); const XtX = mul(Xt, X); const XtXi = inv(XtX); if (!XtXi) return null;
  const b = mulv(XtXi, mulv(Xt, y)); const fit = X.map(r => dot(r, b)); const e = y.map((v, i) => v - fit[i]);
  const sse = dot(e, e); const ym = mean(y); const sst = y.reduce((s, v) => s + (v - ym) ** 2, 0); const s2 = sse / (n - k);
  let V;
  if (se === "hc1") { const S = zeros(k, k); for (let i = 0; i < n; i++) for (let a = 0; a < k; a++) for (let c = 0; c < k; c++) S[a][c] += e[i] * e[i] * X[i][a] * X[i][c]; V = scale(mul(mul(XtXi, S), XtXi), n / (n - k)); }
  else if (se === "nw") { const L = lags != null ? lags : Math.floor(4 * (n / 100) ** (2 / 9)); const S = zeros(k, k);
    for (let l = 0; l <= L; l++) { const w = l === 0 ? 1 : 1 - l / (L + 1); for (let t = l; t < n; t++) for (let a = 0; a < k; a++) for (let c = 0; c < k; c++) { const g = e[t] * e[t - l] * X[t][a] * X[t - l][c]; S[a][c] += l === 0 ? g : w * (g + e[t - l] * e[t] * X[t - l][a] * X[t][c]); } }
    V = mul(mul(XtXi, S), XtXi); }
  else V = scale(XtXi, s2);
  const seb = V.map((r, i) => Math.sqrt(Math.max(r[i], 0))); const tval = b.map((v, i) => v / seb[i]); const df = n - k;
  const nm = names || [...(addConst ? ["const"] : []), ...Xcols.map((_, i) => `x${i + 1}`)];
  const r2 = sst > 0 ? 1 - sse / sst : NaN; const r2a = 1 - (1 - r2) * (n - 1) / df;
  const ll = -n / 2 * (Math.log(2 * Math.PI) + Math.log(sse / n) + 1);
  return { b, se: seb, t: tval, p: tval.map(t => tPval(t, df)), names: nm, resid: e, fitted: fit, n, k, df, r2, r2a, sse, s2, V, XtXi, ll, aic: -2 * ll + 2 * k, bic: -2 * ll + Math.log(n) * k }; };

// ── Nelder-Mead minimiser ──
const nelderMead = (f, x0, { maxIter = 2000, tol = 1e-9, step = 0.1 } = {}) => {
  const n = x0.length; let pts = [x0.slice()]; for (let i = 0; i < n; i++) { const p = x0.slice(); p[i] += p[i] !== 0 ? step * Math.abs(p[i]) + step / 10 : step; pts.push(p); }
  let vals = pts.map(p => { const v = f(p); return isFinite(v) ? v : 1e300; });
  for (let it = 0; it < maxIter; it++) {
    const ord = vals.map((v, i) => i).sort((a, b) => vals[a] - vals[b]); pts = ord.map(i => pts[i]); vals = ord.map(i => vals[i]);
    if (Math.abs(vals[n] - vals[0]) <= tol * (Math.abs(vals[0]) + tol)) break;
    const cen = new Array(n).fill(0); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cen[j] += pts[i][j] / n;
    const at = (c) => cen.map((v, j) => v + c * (pts[n][j] - v)); const fv = (p) => { const v = f(p); return isFinite(v) ? v : 1e300; };
    const xr = at(-1), fr = fv(xr);
    if (fr < vals[0]) { const xe = at(-2), fe = fv(xe); if (fe < fr) { pts[n] = xe; vals[n] = fe; } else { pts[n] = xr; vals[n] = fr; } }
    else if (fr < vals[n - 1]) { pts[n] = xr; vals[n] = fr; }
    else { const xc = fr < vals[n] ? at(-0.5) : at(0.5), fc = fv(xc);
      if (fc < Math.min(fr, vals[n])) { pts[n] = xc; vals[n] = fc; }
      else { for (let i = 1; i <= n; i++) { pts[i] = pts[i].map((v, j) => pts[0][j] + 0.5 * (v - pts[0][j])); vals[i] = fv(pts[i]); } } } }
  const best = vals.indexOf(Math.min(...vals)); return { x: pts[best], f: vals[best] }; };
// numerical Hessian (central differences) for standard errors of MLE estimates
const hessian = (f, x, h = 1e-4) => { const n = x.length; const H = zeros(n, n); const fx = f(x);
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) { const hi = h * Math.max(1, Math.abs(x[i])), hj = h * Math.max(1, Math.abs(x[j]));
    const p = (di, dj) => { const z = x.slice(); z[i] += di; z[j] += dj; return f(z); };
    const v = i === j ? (p(hi, 0) - 2 * fx + p(-hi, 0)) / (hi * hi) : (p(hi, hj) - p(hi, -hj) - p(-hi, hj) + p(-hi, -hj)) / (4 * hi * hj); H[i][j] = H[j][i] = v; }
  return H; };
const mleSE = (negLL, x) => { const Hi = inv(hessian(negLL, x)); return Hi ? Hi.map((r, i) => Math.sqrt(Math.max(r[i], 0))) : x.map(() => NaN); };

export { isNum, sum, mean, variance, sd, skewness, kurtosisEx, quantile, cov, corr, clamp,
  normPdf, normCdf, normInv, lgamma, gammaP, chi2Cdf, chi2Sf, betaI, tCdf, tPval, tInv, tPdf, fPval,
  rng, normalGen, zeros, eye, T, mul, mulv, dot, add, scale, inv, chol, det, eigSym, covMatrix, ols, nelderMead, hessian, mleSE };
