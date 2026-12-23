// ui/Art.js — EcoScope's own banner artwork (SVG), shared by the organisation workspace and the individual workspace.
// ── original banner artwork (SVG): a city at golden hour, hills at dusk, and a data grid ──
const rnd = (seed) => { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; };
export function Art({ kind }) {
  const r = rnd(kind === "city" ? 7 : kind === "dusk" ? 11 : 23);
  if (kind === "city") { const blds = []; let x = -20; while (x < 1600) { const w = 40 + r() * 90, h = 90 + r() * 230, hue = [36, 30, 42, 18, 200][Math.floor(r() * 5)], light = 55 + r() * 25; blds.push({ x, w, h, col: `hsl(${hue} ${hue === 200 ? 25 : 55}% ${light}%)` }); x += w - 4; }
    return (<svg viewBox="0 0 1600 360" preserveAspectRatio="xMidYMid slice" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden="true">
      <defs><linearGradient id="skyA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6fa8d6" /><stop offset=".65" stopColor="#f3c98b" /><stop offset="1" stopColor="#f0a35e" /></linearGradient></defs>
      <rect width="1600" height="360" fill="url(#skyA)" />
      {blds.map((b, i) => <g key={i}><rect x={b.x} y={360 - b.h} width={b.w} height={b.h} fill={b.col} />
        {Array.from({ length: Math.floor(b.h / 26) }, (_, j) => Array.from({ length: Math.floor(b.w / 18) }, (_, k) => <rect key={`${j}-${k}`} x={b.x + 6 + k * 18} y={360 - b.h + 10 + j * 26} width="9" height="13" fill={(i + j + k) % 5 ? "#3b3a45" : "#ffe7a8"} opacity=".55" />))}</g>)}
      <rect width="1600" height="360" fill="#000" opacity=".06" /></svg>); }
  if (kind === "dusk") return (<svg viewBox="0 0 1600 360" preserveAspectRatio="xMidYMid slice" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden="true">
    <defs><linearGradient id="skyB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c98a5a" /><stop offset=".55" stopColor="#efa35a" /><stop offset="1" stopColor="#f6c77d" /></linearGradient><radialGradient id="sunB" cx="50%" cy="50%" r="50%"><stop offset="0" stopColor="#fff4d6" /><stop offset="1" stopColor="#fff4d6" stopOpacity="0" /></radialGradient></defs>
    <rect width="1600" height="360" fill="url(#skyB)" /><circle cx="1180" cy="250" r="160" fill="url(#sunB)" /><circle cx="1180" cy="250" r="46" fill="#fff1cf" opacity=".85" />
    <path d="M0 300 C 200 220 380 240 560 280 S 900 230 1100 270 S 1400 240 1600 260 V360 H0Z" fill="#6b3e2e" opacity=".55" />
    <path d="M0 330 C 260 260 420 300 640 310 S 1000 270 1240 320 S 1500 300 1600 310 V360 H0Z" fill="#3a2420" opacity=".8" />
    <path d="M0 250 C 120 180 240 210 330 260 L 0 360Z" fill="#2a1a17" /></svg>);
  const pts = Array.from({ length: 46 }, () => [r() * 1600, 30 + r() * 300]);
  return (<svg viewBox="0 0 1600 360" preserveAspectRatio="xMidYMid slice" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} aria-hidden="true">
    <defs><linearGradient id="skyC" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1f4f66" /><stop offset=".6" stopColor="#2f7d86" /><stop offset="1" stopColor="#79bf96" /></linearGradient></defs>
    <rect width="1600" height="360" fill="url(#skyC)" />
    {Array.from({ length: 33 }, (_, i) => <line key={i} x1={i * 50} y1="0" x2={i * 50} y2="360" stroke="#fff" opacity=".05" />)}{Array.from({ length: 8 }, (_, i) => <line key={i} x1="0" y1={i * 50} x2="1600" y2={i * 50} stroke="#fff" opacity=".05" />)}
    {pts.map((p, i) => { const q = pts[(i * 7 + 3) % pts.length]; return <line key={i} x1={p[0]} y1={p[1]} x2={q[0]} y2={q[1]} stroke="#cfeee6" opacity=".14" />; })}
    {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={2 + (i % 5) * 1.6} fill={["#f0a654", "#cfeee6", "#79bf96", "#ffffff"][i % 4]} opacity=".7" />)}
    {Array.from({ length: 28 }, (_, i) => { const h = 30 + r() * 120; return <rect key={i} x={40 + i * 56} y={360 - h} width="30" height={h} fill="#ffffff" opacity=".1" rx="3" />; })}</svg>);
}

// which artwork fits the time of day: city by day, hills at dusk, the data grid at night
export const artForNow = (d = new Date()) => { const h = d.getHours(); return h >= 6 && h < 17 ? "city" : h >= 17 && h < 20 ? "dusk" : "grid"; };
export const greeting = (d = new Date()) => { const h = d.getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };
