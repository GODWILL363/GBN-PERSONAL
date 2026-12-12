// formula.js — the small, safe formula language used by Insights indices (no eval, no access to anything but the data).
//
// One definition per line:   Name = expression        (# starts a comment)
// The line called "index" (any case) is the index; without one, the last line is. Every other line is a dimension shown
// in Insights, except helper lines whose name starts with _ (they can be used below but are not shown). Lines may use variables (the short names given to indicators) and any line defined above them.
//
// Operators: + - * / ^  ( )   comparisons > < >= <= == !=   and or not
// Functions (missing values are skipped by mean/sum/min/max/count/geomean/wmean, and make other results missing):
//   scale(x) / scale(x, lower)   0-100 over all countries and years (the index's scaling method); lower = lower is better
//   rank(x)    percentile rank among countries in the same year (0 lowest, 100 highest)
//   zscore(x)  standard score among countries in the same year     minmax(x)  0-100 among countries in the same year
//   lag(x, k)  value k years earlier (k = 1 if left out)            growth(x)  % change on the year before
//   mean, sum, min, max, count, geomean (any number of values), wmean(value1, weight1, value2, weight2, ...)
//   abs, sqrt, log (natural), log10, exp, pow(a, b), round(x, digits), clamp(x, low, high), fill(x, value), if(test, a, b)

const FUNCS = {
  scale: [1, 2], rank: [1, 1], zscore: [1, 1], minmax: [1, 1], lag: [1, 2], growth: [1, 1],
  mean: [1, 99], sum: [1, 99], min: [1, 99], max: [1, 99], count: [1, 99], geomean: [1, 99], wmean: [2, 98],
  abs: [1, 1], sqrt: [1, 1], log: [1, 1], log10: [1, 1], exp: [1, 1], pow: [2, 2], round: [1, 2], clamp: [3, 3], fill: [2, 2], if: [3, 3],
};
const KEYWORDS = new Set(["lower", "higher", "and", "or", "not"]);
const ID = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const label = (name) => name.replace(/_/g, " ").replace(/\s+/g, " ").trim();

function tokenize(src, line) {
  const out = []; let i = 0;
  while (i < src.length) { const ch = src[i];
    if (ch === " " || ch === "\t") { i++; continue; }
    if (ch === "#") break;
    const col = i + 1;
    let m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i)); if (m) { out.push({ k: "num", v: parseFloat(m[0]), col }); i += m[0].length; continue; }
    m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i)); if (m) { out.push({ k: "id", v: m[0], col }); i += m[0].length; continue; }
    const two = src.slice(i, i + 2); if ([">=", "<=", "==", "!="].includes(two)) { out.push({ k: "op", v: two, col }); i += 2; continue; }
    if ("+-*/^(),<>=".includes(ch)) { out.push({ k: "op", v: ch, col }); i++; continue; }
    throw { line, col, msg: `“${ch}” is not allowed here.` };
  }
  return out;
}

// Pratt parser
function parseExpr(toks, line) {
  let p = 0, nodes = 0; const peek = () => toks[p]; const next = () => toks[p++];
  const err = (msg, t) => { throw { line, col: t ? t.col : (toks.length ? toks[toks.length - 1].col + 1 : 1), msg }; };
  const PREC = { or: 1, and: 2, ">": 4, "<": 4, ">=": 4, "<=": 4, "==": 4, "!=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "^": 8 };
  const opOf = (t) => (t && (t.k === "op" || (t.k === "id" && (t.v === "and" || t.v === "or"))) && PREC[t.v] ? t.v : null);
  const node = (o) => { if (++nodes > 2000) err("The formula is too long."); return o; };
  const prefix = () => { const t = next(); if (!t) err("The line ends too early: something is missing.");
    if (t.k === "num") return node({ t: "num", v: t.v });
    if (t.k === "op" && t.v === "-") return node({ t: "un", op: "-", a: expr(7) });
    if (t.k === "op" && t.v === "+") return expr(7);
    if (t.k === "id" && t.v === "not") return node({ t: "un", op: "not", a: expr(3) });
    if (t.k === "op" && t.v === "(") { const e = expr(0); const c = next(); if (!c || c.v !== ")") err("A “)” is missing.", c || t); return e; }
    if (t.k === "id") { const nx = peek();
      if (nx && nx.k === "op" && nx.v === "(") { next(); const fn = t.v.toLowerCase(); if (!FUNCS[fn]) err(`There is no function called “${t.v}”.`, t); const args = [];
        if (!(peek() && peek().v === ")")) { for (;;) { args.push(expr(0)); const s = next(); if (!s) err("A “)” is missing.", t); if (s.v === ")") break; if (s.v !== ",") err("Expected “,” or “)”.", s); } } else next();
        const [lo, hi] = FUNCS[fn]; if (args.length < lo || args.length > hi) err(`${fn}() takes ${lo === hi ? lo : `${lo} to ${hi}`} value${hi > 1 ? "s" : ""}.`, t);
        if (fn === "wmean" && args.length % 2) err("wmean() takes pairs: value, weight, value, weight…", t);
        return node({ t: "call", fn, args, col: t.col }); }
      return node({ t: "var", name: t.v, col: t.col }); }
    err(`“${t.v}” is not expected here.`, t); };
  const expr = (minP) => { let left = prefix();
    for (;;) { const t = peek(); const op = opOf(t); if (!op) break; const pr = PREC[op]; if (pr < minP || (pr === minP && op !== "^")) break; next();
      const right = expr(op === "^" ? pr : pr + 1); left = node({ t: "bin", op, a: left, b: right }); }
    return left; };
  const e = expr(0); if (p < toks.length) err(`“${toks[p].v}” is not expected here.`, toks[p]); return e;
}

// parse the whole formula; aliases = list of variable names. Returns { lines: [{ name, label, ast }], index, errors }
function parse(text, aliases) {
  const errors = [], lines = []; const vars = new Set(aliases); const names = new Map();
  const src = String(text || "").split(/\r?\n/); if (src.length > 60) errors.push({ line: 61, col: 1, msg: "Use at most 60 lines." });
  src.slice(0, 60).forEach((raw, k) => { const line = k + 1; const s = raw.replace(/#.*$/, ""); if (!s.trim()) return;
    let name = null;
    try { const toks = tokenize(s, line); if (!toks.length) return;
      let body = toks;
      if (toks.length >= 2 && toks[0].k === "id" && toks[1].v === "=") { name = toks[0].v; body = toks.slice(2);
        if (!ID.test(name)) throw { line, col: 1, msg: "Names can use letters, digits and _ (up to 40), and start with a letter." };
        if (FUNCS[name.toLowerCase()] || KEYWORDS.has(name.toLowerCase())) throw { line, col: 1, msg: `“${name}” is a reserved word; choose another name.` };
        if (vars.has(name)) throw { line, col: 1, msg: `“${name}” is already a variable; choose another name for this line.` };
        if (names.has(name.toLowerCase())) throw { line, col: 1, msg: `“${name}” is defined twice.` }; }
      else if (toks.some(t => t.v === "=")) throw { line, col: (toks.find(t => t.v === "=") || {}).col || 1, msg: "Write one definition per line as: Name = expression. Use == to compare." };
      if (!body.length) throw { line, col: s.length + 1, msg: "Nothing after “=”." };
      if (body.some(t => t.v === "=")) throw { line, col: body.find(t => t.v === "=").col, msg: "Only one “=” per line (Name = expression). To compare two values use ==." };
      const ast = parseExpr(body, line);
      // every name used must be a variable, an earlier line, or the keyword lower inside scale()
      const check = (n, inScale2) => { if (!n) return;
        if (n.t === "var") { if (inScale2 && /^(lower|higher)$/i.test(n.name)) return; if (vars.has(n.name)) return; const ln = names.get(n.name.toLowerCase()); if (ln != null) { n.line = ln; return; }
          const near = [...vars, ...[...names.keys()]].find(v => v.toLowerCase() === n.name.toLowerCase());
          throw { line, col: n.col || 1, msg: /^(lower|higher)$/i.test(n.name) ? `“${n.name}” only works as the second value of scale(), e.g. scale(x, lower).` : `Unknown name “${n.name}”.${near ? ` Did you mean “${near}”?` : " Use a variable name from the list, or a line defined above."}` }; }
        if (n.t === "bin") { check(n.a); check(n.b); } else if (n.t === "un") check(n.a);
        else if (n.t === "call") n.args.forEach((a, j) => { if (n.fn === "scale" && j === 1) { if (!(a.t === "var" && /^(lower|higher)$/i.test(a.name))) throw { line, col: n.col, msg: "The second value of scale() must be lower or higher." }; return; } if (n.fn === "lag" && j === 1 && a.t !== "num") throw { line, col: n.col, msg: "lag(x, k): k must be a number of years." }; if (n.fn === "round" && j === 1 && a.t !== "num") throw { line, col: n.col, msg: "round(x, digits): digits must be a number." }; check(a); }); };
      check(ast);
      const nm = name || "index"; if (!name && names.has("index")) throw { line, col: 1, msg: "Give this line a name: Name = expression." };
      names.set(nm.toLowerCase(), lines.length); lines.push({ name: nm, label: name ? label(name) : "Index", ast, line }); }
    catch (e) { errors.push(e && e.msg ? e : { line, col: 1, msg: String(e && e.message || e) });
      // remember the name of a broken line so later lines that use it do not report a second, confusing error
      if (name && ID.test(name) && !names.has(name.toLowerCase()) && !vars.has(name)) names.set(name.toLowerCase(), -1); } });
  if (!errors.length && !lines.length) errors.push({ line: 1, col: 1, msg: "Write at least one line, for example: index = mean(scale(a), scale(b))" });
  let index = lines.findIndex(l => l.name.toLowerCase() === "index"); if (index < 0) index = lines.length - 1;
  const shown = lines.filter((l, k) => k !== index && !l.name.startsWith("_")); if (!errors.length && shown.length > 12) errors.push({ line: shown[12].line, col: 1, msg: "Use at most 12 dimensions plus the index. Start a helper line's name with _ to keep it out of the dimensions." });
  return { lines, index, errors };
}

// evaluate for every country and year. getVar(alias, i, y) → number|null; bounds(alias) → scale bounds for that variable
// (or null); norm = the index's scaling method. Returns vals[lineIdx][y][i].
function evaluate(parsed, { years, n, getVar, varBounds, norm }) {
  const { lines } = parsed; const memo = lines.map(() => ({})); const cross = new Map(); const pooled = new Map(); let ops = 0;
  const y0 = years[0], y1 = years[years.length - 1];
  const guard = () => { if (++ops > 8e6) throw new Error("The formula needs too much work for this many countries and years. Simplify it."); };
  const ok = (v) => v != null && isFinite(v);
  const evLine = (k, i, y) => { const m = memo[k][y] || (memo[k][y] = new Array(n)); if (m[i] === undefined) { m[i] = null; const v = ev(lines[k].ast, i, y); m[i] = ok(v) ? v : null; } return m[i]; };
  const crossArr = (node, y) => { const key = node; let byY = cross.get(key); if (!byY) cross.set(key, byY = {}); if (byY[y]) return byY[y];
    const vs = []; for (let i = 0; i < n; i++) vs.push(ev(node.args[0], i, y)); const have = vs.map((v, i) => [v, i]).filter(([v]) => ok(v)); const out = new Array(n).fill(null);
    if (node.fn === "rank") { const s = have.map(h => h[0]).sort((a, b) => a - b); const m = s.length; have.forEach(([v, i]) => { if (m === 1) { out[i] = 50; return; } let lo = 0, hi = m; while (lo < hi) { const md = (lo + hi) >> 1; if (s[md] < v) lo = md + 1; else hi = md; } let up = lo; while (up < m && s[up] === v) up++; out[i] = ((lo + up - 1) / 2) / (m - 1) * 100; }); }
    else if (node.fn === "zscore") { const m = have.length; if (m > 1) { const mu = have.reduce((a, h) => a + h[0], 0) / m; const sd = Math.sqrt(have.reduce((a, h) => a + (h[0] - mu) ** 2, 0) / m); if (sd) have.forEach(([v, i]) => { out[i] = (v - mu) / sd; }); } }
    else { const lo = Math.min(...have.map(h => h[0])), hi = Math.max(...have.map(h => h[0])); if (have.length && hi > lo) have.forEach(([v, i]) => { out[i] = (v - lo) / (hi - lo) * 100; }); }
    byY[y] = out; return out; };
  const boundsFor = (node) => { const a = node.args[0]; if (a.t === "var" && a.line == null) { const b = varBounds(a.name); if (b !== undefined) return b; }
    if (pooled.has(node)) return pooled.get(node); const all = []; for (const y of years) for (let i = 0; i < n; i++) { const v = ev(a, i, y); if (ok(v)) all.push(v); } all.sort((p, q) => p - q);
    let b = null; if (all.length >= 2) { if (norm === "zscore") { const mu = all.reduce((p, q) => p + q, 0) / all.length; const sd = Math.sqrt(all.reduce((p, q) => p + (q - mu) ** 2, 0) / all.length); b = sd ? { mu, sd } : null; }
      else { const qn = (q) => { const x = (all.length - 1) * q, lo = Math.floor(x), hi = Math.ceil(x); return all[lo] + (all[hi] - all[lo]) * (x - lo); }; const lo = norm === "pct" && all.length >= 20 ? qn(0.02) : all[0], hi = norm === "pct" && all.length >= 20 ? qn(0.98) : all[all.length - 1]; b = hi > lo ? [lo, hi] : null; } }
    pooled.set(node, b); return b; };
  const ev = (nd, i, y) => { guard();
    switch (nd.t) {
      case "num": return nd.v;
      case "var": if (nd.line != null) return evLine(nd.line, i, y); if (y < y0 - 15 || y > y1) return null; return getVar(nd.name, i, y);
      case "un": { const a = ev(nd.a, i, y); if (nd.op === "not") return a == null ? null : (a ? 0 : 1); return ok(a) ? -a : null; }
      case "bin": { const a = ev(nd.a, i, y), b = ev(nd.b, i, y);
        if (nd.op === "and") return a == null || b == null ? null : (a && b ? 1 : 0); if (nd.op === "or") return a == null && b == null ? null : (a || b ? 1 : 0);
        if (!ok(a) || !ok(b)) return null;
        switch (nd.op) { case "+": return a + b; case "-": return a - b; case "*": return a * b; case "/": return b === 0 ? null : a / b; case "^": { const r = Math.pow(a, b); return ok(r) ? r : null; }
          case ">": return a > b ? 1 : 0; case "<": return a < b ? 1 : 0; case ">=": return a >= b ? 1 : 0; case "<=": return a <= b ? 1 : 0; case "==": return a === b ? 1 : 0; case "!=": return a !== b ? 1 : 0; default: return null; } }
      case "call": { const f = nd.fn, A = nd.args;
        if (f === "rank" || f === "zscore" || f === "minmax") return crossArr(nd, y)[i];
        if (f === "scale") { const v = ev(A[0], i, y); if (!ok(v)) return null; const b = boundsFor(nd); if (!b) return null; let s = Array.isArray(b) ? (v - b[0]) / (b[1] - b[0]) * 100 : (v - b.mu) / b.sd * 10 + 50; if (A[1] && /^lower$/i.test(A[1].name)) s = 100 - s; return Math.max(0, Math.min(100, s)); }
        if (f === "lag") { const k = A[1] ? Math.round(A[1].v) : 1; return k < 0 || k > 15 ? null : ev(A[0], i, y - k); }
        if (f === "growth") { const a = ev(A[0], i, y), b = ev(A[0], i, y - 1); return ok(a) && ok(b) && b !== 0 ? (a - b) / Math.abs(b) * 100 : null; }
        if (f === "if") { const c = ev(A[0], i, y); if (c == null) return null; return c ? ev(A[1], i, y) : ev(A[2], i, y); }
        if (f === "fill") { const a = ev(A[0], i, y); return ok(a) ? a : ev(A[1], i, y); }
        const vs = A.map(a => ev(a, i, y));
        switch (f) {
          case "mean": { const h = vs.filter(ok); return h.length ? h.reduce((p, q) => p + q, 0) / h.length : null; }
          case "sum": { const h = vs.filter(ok); return h.length ? h.reduce((p, q) => p + q, 0) : null; }
          case "min": { const h = vs.filter(ok); return h.length ? Math.min(...h) : null; }
          case "max": { const h = vs.filter(ok); return h.length ? Math.max(...h) : null; }
          case "count": return vs.filter(ok).length;
          case "geomean": { const h = vs.filter(ok); return h.length && h.every(v => v > 0) ? Math.exp(h.reduce((p, q) => p + Math.log(q), 0) / h.length) : null; }
          case "wmean": { let s = 0, w = 0; for (let k = 0; k < vs.length; k += 2) if (ok(vs[k]) && ok(vs[k + 1])) { s += vs[k] * vs[k + 1]; w += vs[k + 1]; } return w ? s / w : null; }
          case "abs": return ok(vs[0]) ? Math.abs(vs[0]) : null;
          case "sqrt": return ok(vs[0]) && vs[0] >= 0 ? Math.sqrt(vs[0]) : null;
          case "log": return ok(vs[0]) && vs[0] > 0 ? Math.log(vs[0]) : null;
          case "log10": return ok(vs[0]) && vs[0] > 0 ? Math.log10(vs[0]) : null;
          case "exp": { const r = ok(vs[0]) ? Math.exp(vs[0]) : null; return ok(r) ? r : null; }
          case "pow": { const r = ok(vs[0]) && ok(vs[1]) ? Math.pow(vs[0], vs[1]) : null; return ok(r) ? r : null; }
          case "round": { if (!ok(vs[0])) return null; const d = A[1] ? Math.max(0, Math.min(8, Math.round(A[1].v))) : 0; const f10 = 10 ** d; return Math.round(vs[0] * f10) / f10; }
          case "clamp": return ok(vs[0]) && ok(vs[1]) && ok(vs[2]) ? Math.max(vs[1], Math.min(vs[2], vs[0])) : null;
          default: return null; } }
      default: return null; } };
  const out = lines.map(() => ({})); for (const y of years) lines.forEach((l, k) => { const arr = new Array(n); for (let i = 0; i < n; i++) arr[i] = evLine(k, i, y); out[k][y] = arr; });
  return out;
}

// a variable name from an indicator name: "Unemployment Rate (%)" → unemployment_rate
const aliasOf = (name, taken) => { let a = String(name || "x").toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").split("_").filter(Boolean).slice(0, 3).join("_") || "x";
  if (/^[0-9]/.test(a)) a = `v_${a}`; if (FUNCS[a] || KEYWORDS.has(a) || a === "index") a = `${a}_v`; a = a.slice(0, 32); let b = a, k = 2; while (taken && taken.has(b)) b = `${a}_${k++}`; return b; };

module.exports = { parse, evaluate, aliasOf, FUNCS, ID, label };
