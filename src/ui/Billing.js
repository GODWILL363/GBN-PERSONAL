// ui/Billing.js — Plans & billing (individuals), organisation billing, the return from checkout, and Admin → Billing.
// Prices, trials, codes and renewals are decided on the server (billing_routes.js); this file only shows and asks.
import { useCallback, useEffect, useState } from "react";
import { C, Ico, PLANS, ink } from "../core/theme";
import { btn, inp, pill, sel } from "./login";

const j = async (url, opt) => { const r = await fetch(url, opt ? { method: opt.method || "POST", headers: { "Content-Type": "application/json" }, body: opt.body ? JSON.stringify(opt.body) : undefined } : undefined); const x = await r.json().catch(() => ({})); if (!r.ok) throw new Error(x.error || `Request failed (${r.status})`); return x; };
const fmt = (a, cur) => (a == null ? "—" : `${String(cur).toUpperCase() === "GHS" ? "GH₵" : "$"}${Number(a).toLocaleString(undefined, { minimumFractionDigits: Number(a) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`);
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");
const NAMES = { pro: "Pro", premium: "Premium", organisation: "Organisation" };
const STATUS = { active: ["Active", "teal"], past_due: ["Payment due", "red"], canceled: ["Cancelled", "mid"], expired: ["Ended", "mid"], trial: ["Free trial", "gold"], manual: ["Arranged with EcoScope", "teal"] };
const Badge = ({ s }) => { const [t, k] = STATUS[s] || [s, "mid"]; const col = C[k] || C.mid; return <span style={{ fontSize: 10, fontWeight: 700, color: ink(col), background: `${col}1c`, border: `1px solid ${col}44`, borderRadius: 20, padding: "2px 9px" }}>{t}</span>; };
const Overlay = ({ children, onClose, width = 980 }) => (<div role="dialog" aria-modal="true" onClick={onClose} style={{ position: "fixed", inset: 0, background: C.overlay || "rgba(0,0,0,.55)", zIndex: 9000, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "4vh 16px", overflowY: "auto" }}>
  <div onClick={e => e.stopPropagation()} style={{ background: C.surface, border: `1px solid ${C.borderHi}`, borderRadius: 16, width, maxWidth: "100%", boxShadow: "0 30px 80px rgba(0,0,0,.35)", fontFamily: C.font, color: C.text }}>{children}</div></div>);

// which way to pay
function ProviderPick({ providers, value, onChange }) {
  const opts = [["stripe", "Card", "US dollars · Visa, Mastercard, Amex · worldwide"], ["paystack", "Mobile money or card", "Ghana cedis · MTN MoMo, Telecel Cash, AirtelTigo Money"]].filter(([k]) => providers[k]);
  if (opts.length < 2) return null;
  return (<div role="radiogroup" aria-label="How to pay" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{opts.map(([k, l, d]) => <button key={k} role="radio" aria-checked={value === k} onClick={() => onChange(k)}
    style={{ textAlign: "left", flex: "1 1 240px", padding: "10px 14px", borderRadius: 10, cursor: "pointer", border: `1.5px solid ${value === k ? C.gold : C.border}`, background: value === k ? `${C.gold}12` : C.card, color: C.text }}>
    <div style={{ fontWeight: 700, fontSize: 13 }}>{l}</div><div style={{ fontSize: 11, color: C.mid, marginTop: 2 }}>{d}</div></button>)}</div>);
}
function IntervalPick({ value, onChange, save }) {
  return (<div role="radiogroup" aria-label="Billing period" style={{ display: "inline-flex", background: C.raised || C.card, border: `1px solid ${C.border}`, borderRadius: 30, padding: 3 }}>
    {[["month", "Monthly"], ["year", `Yearly${save ? ` · save ${save}%` : ""}`]].map(([k, l]) => <button key={k} role="radio" aria-checked={value === k} onClick={() => onChange(k)} style={{ border: "none", borderRadius: 30, padding: "7px 16px", fontSize: 12, fontWeight: 600, cursor: "pointer", background: value === k ? C.gold : "transparent", color: value === k ? C.onGold : C.mid }}>{l}</button>)}</div>);
}
function CodeBox({ plan, onApplied }) {
  const [code, setCode] = useState(""); const [st, setSt] = useState(null);
  const apply = async () => { if (!code.trim()) return; try { const r = await j("/api/billing/code", { body: { code, plan } }); setSt({ ok: true, ...r }); onApplied(r); } catch (e) { setSt({ ok: false, msg: e.message }); onApplied(null); } };
  return (<div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
    <input value={code} onChange={e => { setCode(e.target.value.toUpperCase()); setSt(null); }} onKeyDown={e => e.key === "Enter" && apply()} placeholder="Discount code" aria-label="Discount code" style={{ ...inp, marginBottom: 0, width: 170, padding: "7px 10px", fontSize: 12, textTransform: "uppercase" }} />
    <button onClick={apply} style={{ ...pill(false), padding: "7px 12px", fontSize: 12 }}>Apply</button>
    {st && <span role="status" style={{ fontSize: 12, color: st.ok ? C.teal : C.red }}>{st.ok ? `${st.percent}% off ${st.duration === "forever" ? "every payment" : "your first payment"}` : st.msg}</span>}</div>);
}
function History({ rows }) {
  if (!rows || !rows.length) return null;
  return (<details style={{ marginTop: 6 }}><summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Payment history ({rows.length})</summary>
    <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse", marginTop: 8 }}><thead><tr style={{ color: C.dim, textAlign: "left" }}><th style={{ padding: 6 }}>Date</th><th style={{ padding: 6 }}>Plan</th><th style={{ padding: 6 }}>Paid with</th><th style={{ padding: 6, textAlign: "right" }}>Amount</th><th style={{ padding: 6 }}>Access until</th></tr></thead>
      <tbody>{rows.map(p => <tr key={p.reference} style={{ borderTop: `1px solid ${C.border}` }}><td style={{ padding: 6 }}>{day(p.paid_at)}</td><td style={{ padding: 6 }}>{NAMES[p.plan] || p.plan}{p.seats > 1 ? ` × ${p.seats}` : ""} · {p.interval === "year" ? "yearly" : "monthly"}</td><td style={{ padding: 6 }}>{p.provider === "paystack" ? "Paystack" : "Stripe"}</td><td style={{ padding: 6, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{fmt(p.amount, p.currency)}</td><td style={{ padding: 6 }}>{day(p.period_end)}</td></tr>)}</tbody></table></details>);
}
// the current subscription with its actions
function Current({ data, reload, say, isOrg }) {
  const s = data.subscription; const [busy, setBusy] = useState(""); if (!s || s.status === "expired") return null;
  const act = async (k, url, body, confirmText) => { if (confirmText && !window.confirm(confirmText)) return; setBusy(k); try { const r = await j(url, { body }); if (r.url) { window.location.href = r.url; return; } say(r.now === false ? `Changes start on ${day(r.from)}.` : "Done."); reload(); } catch (e) { say(e.message, true); } setBusy(""); };
  const pay = s.provider === "paystack" ? (s.card ? `${s.card.brand ? s.card.brand.toUpperCase() : "Card"} ending ${s.card.last4}` : "Mobile money (renew by hand)") : "Card via Stripe";
  return (<div style={{ background: C.card, border: `1px solid ${s.status === "past_due" ? C.red : C.border}`, borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
      <b style={{ fontSize: 15 }}>{isOrg ? `Organisation · ${s.seats} seat${s.seats === 1 ? "" : "s"}` : `${NAMES[s.plan] || s.plan}`} · {s.interval === "year" ? "yearly" : "monthly"}</b><Badge s={s.status} />
      {s.cancel_at_period_end && <span style={{ fontSize: 12, color: C.gold }}>Ends {day(s.current_period_end)}</span>}
    </div>
    <div style={{ fontSize: 12, color: C.mid, lineHeight: 1.7 }}>
      {s.cancel_at_period_end ? `Access until ${day(s.current_period_end)}. It will not renew.` : s.status === "past_due" ? `Payment needed. Access continues for ${data.grace_days} days after ${day(s.current_period_end)}.` : `${s.auto_renew ? "Renews" : "Runs until"} ${day(s.current_period_end)} · next payment ${fmt(s.amount, s.currency)}`}
      <br />Paid with: {pay}{s.discount_code ? ` · code ${s.discount_code}` : ""}{s.pending_plan ? ` · from ${day(s.current_period_end)}: ${s.pending_plan.plan ? NAMES[s.pending_plan.plan] : ""}${s.pending_plan.seats ? `${s.pending_plan.seats} seats` : ""}${s.pending_plan.interval ? ` ${s.pending_plan.interval === "year" ? "yearly" : "monthly"}` : ""}` : ""}
    </div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {s.provider === "paystack" && (!s.card || s.status === "past_due") && !s.cancel_at_period_end && <button disabled={!!busy} onClick={() => act("renew", "/api/billing/renew")} style={{ ...btn(C.gold), padding: "7px 14px", fontSize: 12 }}>{busy === "renew" ? "Opening…" : "Renew now"}</button>}
      {s.provider === "stripe" && <button disabled={!!busy} onClick={() => act("portal", "/api/billing/portal")} style={{ ...pill(false), padding: "7px 12px", fontSize: 12 }}>{busy === "portal" ? "Opening…" : "Card details and invoices"}</button>}
      {s.cancel_at_period_end ? <button disabled={!!busy} onClick={() => act("resume", "/api/billing/resume")} style={{ ...pill(false, C.teal), padding: "7px 12px", fontSize: 12 }}>Keep my plan</button>
        : <button disabled={!!busy} onClick={() => act("cancel", "/api/billing/cancel", null, `Cancel? You keep access until ${day(s.current_period_end)}, then the account goes back to Free. Your work is kept.`)} style={{ ...pill(false, C.red), color: C.red, padding: "7px 12px", fontSize: 12 }}>Cancel plan</button>}
    </div></div>);
}

// ══ individuals: Plans & billing ══
export function BillingModal({ onClose, onRequest, onChanged, startNote }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(""); const [interval, setIntervalV] = useState("month"); const [prov, setProv] = useState(null); const [code, setCode] = useState(null); const [busy, setBusy] = useState(""); const [note, setNote] = useState(startNote || null);
  const load = useCallback(() => j("/api/billing/plans").then(d => { setData(d); setProv(p => p || (d.providers.stripe ? "stripe" : d.providers.paystack ? "paystack" : null)); }).catch(e => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const say = (msg, bad) => setNote({ msg, bad });
  const reload = () => { load(); onChanged && onChanged(); };
  if (err) return <Overlay onClose={onClose} width={520}><div style={{ padding: 24 }}><b>Plans & billing</b><p style={{ color: C.red, fontSize: 13 }}>{err}</p><button onClick={onClose} style={{ ...pill(false), padding: "7px 14px" }}>Close</button></div></Overlay>;
  if (!data) return <Overlay onClose={onClose} width={520}><div role="status" style={{ padding: 28, color: C.mid, fontSize: 13 }}>Loading plans…</div></Overlay>;
  const prices = prov === "paystack" ? data.prices.ghs : data.prices.usd; const cur = prov === "paystack" ? "GHS" : "USD"; const any = data.providers.stripe || data.providers.paystack;
  const s = data.subscription && data.subscription.status !== "expired" ? data.subscription : null; const myPlan = (data.me && data.me.plan) || "free";
  const save = prices && prices.pro.month && prices.pro.year ? Math.round((1 - prices.pro.year / (prices.pro.month * 12)) * 100) : 0;
  const buy = async (plan) => { setBusy(plan); setNote(null);
    try { if (s && s.provider === prov && (s.plan !== plan || s.interval !== interval)) { const r = await j("/api/billing/change", { body: { plan, interval } }); say(r.now ? `Changed to ${NAMES[plan]}.` : `You will move to ${NAMES[plan]} on ${day(r.from)}.`); reload(); setBusy(""); return; }
      const r = await j("/api/billing/checkout", { body: { plan, interval, provider: prov, code: code && code.code } }); window.location.href = r.url; }
    catch (e) { say(e.message, true); setBusy(""); } };
  const trial = async () => { setBusy("trial"); try { const r = await j("/api/billing/trial", {}); say(`Your Pro trial is on until ${day(r.until)}. Enjoy!`); reload(); } catch (e) { say(e.message, true); } setBusy(""); };
  const card = (id) => { const p = PLANS[id]; const price = id === "free" ? 0 : prices && prices[id] && prices[id][interval]; const current = myPlan === id && (id === "free" || (s && s.plan === id && s.interval === interval) || (data.me && data.me.plan_source !== "paid"));
    const discounted = code && price && id !== "free" && (!(code.plans || []).length || code.plans.includes(id)) ? Math.round(price * (100 - code.percent)) / 100 : null;
    return (<div key={id} style={{ flex: "1 1 260px", background: C.card, border: `${id === "pro" ? 2 : 1}px solid ${id === "pro" ? C.gold : C.border}`, borderRadius: 14, padding: "18px 18px 16px", display: "flex", flexDirection: "column", gap: 10, position: "relative" }}>
      {id === "pro" && <span style={{ position: "absolute", top: -11, left: 18, background: C.gold, color: C.onGold, fontSize: 10, fontWeight: 800, borderRadius: 20, padding: "3px 10px", letterSpacing: ".06em" }}>MOST CHOSEN</span>}
      <div style={{ fontSize: 13, fontWeight: 800, color: ink(p.color), letterSpacing: ".06em" }}>{p.badge}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>{id === "free" ? <span style={{ fontSize: 28, fontWeight: 700 }}>Free</span> : price ? <>
        {discounted != null && discounted !== price && <span style={{ fontSize: 16, color: C.dim, textDecoration: "line-through" }}>{fmt(price, cur)}</span>}
        <span style={{ fontSize: 28, fontWeight: 700 }}>{fmt(discounted != null ? discounted : price, cur)}</span><span style={{ color: C.mid, fontSize: 12 }}>/ {interval === "year" ? "year" : "month"}</span></> : <span style={{ fontSize: 14, color: C.mid }}>Price coming soon</span>}</div>
      {interval === "year" && !!price && id !== "free" && <div style={{ fontSize: 11, color: C.mid, marginTop: -6 }}>{fmt(Math.round(price / 12 * 100) / 100, cur)} a month, billed yearly</div>}
      <div style={{ fontSize: 12, color: C.mid, lineHeight: 1.55 }}>{p.desc}</div>
      <ul style={{ margin: 0, paddingLeft: 0, listStyle: "none", fontSize: 12, display: "flex", flexDirection: "column", gap: 5, flex: 1 }}>{(p.features || []).slice(0, 7).map(f => <li key={f} style={{ display: "flex", gap: 7 }}><span style={{ color: C.teal }}>✓</span><span>{f}</span></li>)}</ul>
      {id === "free" ? <button disabled style={{ ...pill(false), padding: "9px", fontSize: 12, opacity: .7 }}>{myPlan === "free" ? "Your plan" : "Included"}</button>
        : current && data.me && data.me.plan_source === "manual" ? <button disabled style={{ ...pill(true, C.teal), padding: "9px", fontSize: 12 }}>Your plan (arranged with EcoScope)</button>
        : current && data.me && data.me.plan_source === "trial" ? <button disabled={!price || !prov || !!busy} onClick={() => buy(id)} style={{ ...btn(C.gold), padding: "10px", fontSize: 13 }}>{busy === id ? "Opening checkout…" : `Keep ${p.name} after the trial`}</button>
        : current ? <button disabled style={{ ...pill(true, C.teal), padding: "9px", fontSize: 12 }}>Your plan</button>
        : <button disabled={!price || !prov || !!busy} onClick={() => buy(id)} style={{ ...btn(id === "premium" ? C.teal : C.gold), padding: "10px", fontSize: 13, opacity: !price || !prov ? .5 : 1 }}>{busy === id ? "Opening…" : s && s.provider === prov ? `Switch to ${p.name}` : `Choose ${p.name}`}</button>}
      {id === "pro" && data.trial && data.trial.eligible && <button disabled={!!busy} onClick={trial} style={{ ...pill(false, C.gold), padding: "8px", fontSize: 12 }}>{busy === "trial" ? "Starting…" : `Try Pro free for ${data.trial.days} days · no card`}</button>}
    </div>); };
  return (<Overlay onClose={onClose}>
    <div style={{ padding: "20px 24px 0", display: "flex", alignItems: "center", gap: 10 }}><h2 style={{ margin: 0, fontSize: 20, flex: 1 }}>Plans & billing</h2><button onClick={onClose} aria-label="Close" style={{ border: "none", background: "none", color: C.mid, fontSize: 22, cursor: "pointer" }}>×</button></div>
    <div style={{ padding: "14px 24px 22px", display: "flex", flexDirection: "column", gap: 16 }}>
      {note && <div role="status" style={{ background: note.bad ? `${C.red}14` : `${C.teal}14`, border: `1px solid ${note.bad ? C.red : C.teal}55`, color: note.bad ? C.red : C.text, borderRadius: 10, padding: "9px 12px", fontSize: 13 }}>{note.msg}</div>}
      {data.me && data.me.plan_source === "trial" && <div style={{ fontSize: 13, color: C.text, background: `${C.gold}14`, border: `1px solid ${C.gold}55`, borderRadius: 10, padding: "9px 12px" }}>You are on a free trial of {NAMES[data.me.plan]} until <b>{day(data.me.plan_until)}</b>. Choose a plan to keep the tools afterwards.</div>}
      <Current data={data} reload={reload} say={say} />
      {any ? <>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}><IntervalPick value={interval} onChange={setIntervalV} save={save > 0 ? save : 0} /><span style={{ flex: 1 }} /><CodeBox plan="pro" onApplied={setCode} /></div>
        <ProviderPick providers={data.providers} value={prov} onChange={setProv} />
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "stretch", paddingTop: 6 }}>{["free", "pro", "premium"].map(card)}</div>
        <div style={{ fontSize: 11, color: C.dim, lineHeight: 1.6 }}>{prov === "paystack" ? "Payments in Ghana cedis through Paystack. A card renews by itself; mobile money cannot renew automatically, so we email you a reminder before your plan ends." : "Payments in US dollars through Stripe. Your plan renews automatically; cancel any time and keep access until the end of the paid period."} Prices include no hidden fees. Your work is always kept, whatever your plan.</div>
      </> : <div style={{ fontSize: 13, color: C.mid, background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: 16 }}>Online payment is coming soon. Meanwhile the EcoScope team can give you access.</div>}
      <History rows={data.payments} />
      {onRequest && <div style={{ fontSize: 12, color: C.mid }}>Can't pay online, or need access for a class or a partner? <button onClick={onRequest} style={{ border: "none", background: "none", color: ink(C.gold), cursor: "pointer", textDecoration: "underline", fontSize: 12, padding: 0 }}>Ask the EcoScope team</button>.</div>}
    </div></Overlay>);
}

// ══ organisations: Billing section ══
export function OrgBilling({ onChanged }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(""); const [interval, setIntervalV] = useState("month"); const [prov, setProv] = useState(null); const [seats, setSeats] = useState(null); const [code, setCode] = useState(null); const [busy, setBusy] = useState(""); const [note, setNote] = useState(null);
  const load = useCallback(() => j("/api/billing/plans").then(d => { setData(d); setProv(p => p || (d.providers.stripe ? "stripe" : d.providers.paystack ? "paystack" : null)); setSeats(x => x || Math.max(d.org ? d.org.used || 1 : 1, d.subscription ? d.subscription.seats : (d.org && d.org.seats) || 1)); }).catch(e => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const say = (msg, bad) => setNote({ msg, bad }); const reload = () => { load(); onChanged && onChanged(); };
  if (err) return <div style={{ color: C.red, fontSize: 13 }}>{err}</div>; if (!data || !data.org) return <div role="status" style={{ color: C.mid, fontSize: 13 }}>Loading billing…</div>;
  const o = data.org; const canPay = o.role === "owner" || o.role === "admin"; const prices = prov === "paystack" ? data.prices.ghs : data.prices.usd; const cur = prov === "paystack" ? "GHS" : "USD";
  const unit = prices && prices.seat && prices.seat[interval]; const s = data.subscription && data.subscription.status !== "expired" ? data.subscription : null; const total = unit ? Math.round(unit * (seats || 1) * 100) / 100 : null; const after = total != null && code ? Math.round(total * (100 - code.percent)) / 100 : total;
  const status = s ? s.status : o.billing_status || (o.billing_status === null ? "manual" : "expired");
  const buy = async () => { setBusy("buy"); setNote(null); try { const r = await j("/api/billing/checkout", { body: { provider: prov, interval, seats, code: code && code.code } }); window.location.href = r.url; } catch (e) { say(e.message, true); setBusy(""); } };
  const changeSeats = async () => { setBusy("seats"); try { const r = await j("/api/billing/seats", { body: { seats } }); if (r.url) { window.location.href = r.url; return; } say(r.charged ? `Done. ${fmt(r.charged, s.currency)} charged for the rest of this period.` : r.from ? `You will have ${seats} seats from ${day(r.from)}.` : "Seats updated."); reload(); } catch (e) { say(e.message, true); } setBusy(""); };
  return (<div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    {note && <div role="status" style={{ background: note.bad ? `${C.red}14` : `${C.teal}14`, border: `1px solid ${note.bad ? C.red : C.teal}55`, color: note.bad ? C.red : C.text, borderRadius: 10, padding: "9px 12px", fontSize: 13 }}>{note.msg}</div>}
    <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}><b>Status:</b><Badge s={status} />
      {status === "trial" && <span>Free trial until <b>{day(o.billing_until)}</b>. Choose your seats below to keep the workspace afterwards.</span>}
      {status === "expired" && <span style={{ color: C.red }}>The trial or paid period has ended. Members can sign in, but the paid tools are off until the organisation pays.</span>}
      {status === "manual" && !s && <span>Billing is arranged directly with EcoScope (invoice). Nothing to pay here.</span>}
      <span style={{ color: C.mid }}>{o.used} of {o.seats} seats in use</span></div>
    <Current data={data} reload={reload} say={say} isOrg />
    {!canPay ? <div style={{ fontSize: 13, color: C.mid }}>Only the organisation's owner or admins can pay or change seats.</div> : (data.providers.stripe || data.providers.paystack) ? <>
      <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{s ? "Change the number of seats" : "Pay for your seats"}</div>
        {!s && <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}><IntervalPick value={interval} onChange={setIntervalV} /><span style={{ flex: 1 }} /><CodeBox plan="org" onApplied={setCode} /></div>}
        {!s && <ProviderPick providers={data.providers} value={prov} onChange={setProv} />}
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <label style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 8 }}>Seats<input type="number" min={o.used || 1} max={5000} value={seats || ""} onChange={e => setSeats(Math.max(1, parseInt(e.target.value) || 1))} style={{ ...inp, marginBottom: 0, width: 90, padding: "6px 8px" }} /></label>
          <div style={{ display: "flex", gap: 4 }}>{[-1, 1, 5].map(d => <button key={d} onClick={() => setSeats(x => Math.max(o.used || 1, (x || 1) + d))} style={{ ...pill(false), padding: "5px 10px", fontSize: 12 }}>{d > 0 ? `+${d}` : d}</button>)}</div>
          <span style={{ fontSize: 12, color: C.mid }}>At least {o.used} (members plus open invitations).</span></div>
        {!s && <div style={{ fontSize: 14 }}>{unit ? <>{seats} × {fmt(unit, cur)} = {code && after !== total && <span style={{ textDecoration: "line-through", color: C.dim, marginRight: 6 }}>{fmt(total, cur)}</span>}<b>{fmt(after, cur)}</b> / {interval === "year" ? "year" : "month"}</> : <span style={{ color: C.mid }}>Seat prices are not set yet.</span>}</div>}
        {s && <div style={{ fontSize: 12, color: C.mid }}>{s.provider === "stripe" ? "Stripe charges or credits the difference for the rest of this period." : seats > s.seats ? "You pay now for the extra seats for the rest of this period; the next renewal covers all seats." : "Fewer seats take effect at your next renewal."}</div>}
        <div>{s ? <button disabled={!!busy || seats === s.seats} onClick={changeSeats} style={{ ...btn(C.gold), padding: "9px 18px", fontSize: 13, opacity: seats === s.seats ? .5 : 1 }}>{busy === "seats" ? "Updating…" : `Change to ${seats} seats`}</button>
          : <button disabled={!!busy || !unit || !prov} onClick={buy} style={{ ...btn(C.gold), padding: "10px 20px", fontSize: 13, opacity: !unit ? .5 : 1 }}>{busy === "buy" ? "Opening checkout…" : "Continue to payment"}</button>}</div>
      </div>
      <div style={{ fontSize: 11, color: C.dim }}>{prov === "paystack" ? "Ghana cedis through Paystack: card or mobile money. Cards renew by themselves; with mobile money we email a reminder before each renewal." : "US dollars through Stripe; renews automatically. Cancel any time and keep access until the end of the paid period."} Invoices by bank transfer: write to support@iesgdi.org.</div>
    </> : <div style={{ fontSize: 13, color: C.mid }}>Online payment is coming soon. Write to support@iesgdi.org to arrange billing.</div>}
    <History rows={data.payments} />
  </div>);
}

// ══ coming back from checkout: confirm the payment, then clean the address bar ══
export function useBillingReturn(onDone) {
  const [state, setState] = useState(null);
  useEffect(() => { const q = new URLSearchParams(window.location.search); const b = q.get("billing"); if (!b) return;
    const clean = () => { const u = new URL(window.location.href); ["billing", "session_id", "reference", "trxref"].forEach(k => u.searchParams.delete(k)); window.history.replaceState(null, "", u.pathname + (u.search === "?" ? "" : u.search) + u.hash); };
    const done = (msg, bad) => { setState({ msg, bad, open: true }); clean(); onDone && onDone(); };
    if (b === "stripe" && q.get("session_id")) { setState({ msg: "Confirming your payment…", busy: true, open: true }); j("/api/billing/stripe/confirm", { body: { session_id: q.get("session_id") } }).then(() => done("Payment received. Thank you! Your plan is active.")).catch(e => done(e.message, true)); }
    else if (b === "paystack" && (q.get("reference") || q.get("trxref"))) { setState({ msg: "Confirming your payment…", busy: true, open: true }); j(`/api/billing/paystack/verify?reference=${encodeURIComponent(q.get("reference") || q.get("trxref"))}`).then(() => done("Payment received. Thank you! Your plan is active.")).catch(e => done(e.message, true)); }
    else if (b === "cancelled") done("Checkout was cancelled. Nothing was charged.", false);
    else { setState({ open: true }); clean(); } // billing=plans / renew / portal: just open billing
  }, []); // eslint-disable-line
  return [state, setState];
}

// ══ Admin → Billing (EcoScope owner) ══
export function AdminBilling({ notify }) {
  const [cfg, setCfg] = useState(null); const [ov, setOv] = useState(null); const [codes, setCodes] = useState([]); const [err, setErr] = useState(""); const [saving, setSaving] = useState(false); const [nc, setNc] = useState({ code: "", percent: 20, duration: "once", plans: [], max_uses: "", expires_at: "", note: "" });
  const load = useCallback(() => { j("/api/admin/billing/config").then(setCfg).catch(e => setErr(e.message)); j("/api/admin/billing/overview").then(setOv).catch(() => {}); j("/api/admin/billing/codes").then(r => setCodes(r.codes)).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  const tell = (m, bad) => (notify ? notify(m, bad ? "error" : "success") : window.alert(m));
  if (err) return <div style={{ color: C.red, fontSize: 13 }}>{err}</div>; if (!cfg) return <div role="status" style={{ color: C.mid, fontSize: 13 }}>Loading billing…</div>;
  const c = cfg.config; const setP = (cur, it, iv, v) => setCfg(x => ({ ...x, config: { ...x.config, [cur]: { ...x.config[cur], [it]: { ...x.config[cur][it], [iv]: v === "" ? null : v } } } }));
  const save = async () => { setSaving(true); try { await j("/api/admin/billing/config", { method: "PUT", body: c }); tell("Billing settings saved"); load(); } catch (e) { tell(e.message, true); } setSaving(false); };
  const box = { background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: 16 };
  const keyRow = (ok, label, hint) => <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12 }}><span style={{ color: ok ? C.teal : C.red, fontWeight: 800 }}>{ok ? "✓" : "✗"}</span><span style={{ minWidth: 190 }}>{label}</span><span style={{ color: C.dim }}>{ok ? "set in Railway" : hint}</span></div>;
  const num = (cur, it, iv) => <input type="number" min={0} step="0.01" value={c[cur][it][iv] ?? ""} onChange={e => setP(cur, it, iv, e.target.value)} aria-label={`${cur} ${it} ${iv}`} placeholder="—" style={{ ...inp, marginBottom: 0, width: 96, padding: "5px 8px", fontSize: 12 }} />;
  const addCode = async () => { try { await j("/api/admin/billing/codes", { body: { ...nc, max_uses: nc.max_uses || null, expires_at: nc.expires_at || null } }); tell(`Code ${nc.code.toUpperCase()} created`); setNc({ code: "", percent: 20, duration: "once", plans: [], max_uses: "", expires_at: "", note: "" }); load(); } catch (e) { tell(e.message, true); } };
  return (<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
    {ov && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>{[["Active subscriptions", ov.counts.active], ["Payment due", ov.counts.past_due], ["Cancelling", ov.counts.cancelling], ["Monthly revenue (USD)", fmt(Math.round(ov.mrr.USD || 0), "USD")], ["Monthly revenue (GHS)", fmt(Math.round(ov.mrr.GHS || 0), "GHS")], ["Received, last 30 days", `${fmt(Math.round(ov.last30.USD || 0), "USD")} · ${fmt(Math.round(ov.last30.GHS || 0), "GHS")}`]].map(([l, v]) => <div key={l} style={box}><div style={{ fontSize: 10, color: C.dim, textTransform: "uppercase", letterSpacing: ".08em" }}>{l}</div><div style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>{v}</div></div>)}</div>}
    <div style={box}><div style={{ fontWeight: 700, marginBottom: 8 }}>Payment providers</div>
      {keyRow(cfg.keys.stripe, "Stripe (STRIPE_SECRET_KEY)", "add it in Railway → Variables to take card payments in USD")}
      {keyRow(cfg.keys.stripe_webhook, "Stripe webhook (STRIPE_WEBHOOK_SECRET)", "needed so renewals and cancellations reach EcoScope")}
      {keyRow(cfg.keys.paystack, "Paystack (PAYSTACK_SECRET_KEY)", "add it in Railway → Variables to take mobile money and cards in GHS")}
      <div style={{ fontSize: 12, color: C.mid, marginTop: 8, lineHeight: 1.7 }}>Webhook addresses: Stripe <code style={{ fontFamily: C.mono }}>{cfg.webhooks.stripe}</code> · Paystack <code style={{ fontFamily: C.mono }}>{cfg.webhooks.paystack}</code></div>
      <div style={{ display: "flex", gap: 14, marginTop: 8, fontSize: 12 }}>{["stripe", "paystack"].map(k => <label key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={c.providers[k] !== false} onChange={e => setCfg(x => ({ ...x, config: { ...x.config, providers: { ...x.config.providers, [k]: e.target.checked } } }))} />Offer {k === "stripe" ? "Stripe" : "Paystack"}</label>)}</div></div>
    <div style={box}><div style={{ fontWeight: 700, marginBottom: 8 }}>Prices <span style={{ fontWeight: 400, color: C.dim, fontSize: 12 }}>(empty = not for sale yet; changes apply to new payments and the next renewals)</span></div>
      <table style={{ fontSize: 12, borderCollapse: "collapse" }}><thead><tr style={{ color: C.dim }}><th style={{ textAlign: "left", padding: 6 }}></th><th style={{ padding: 6 }}>USD monthly</th><th style={{ padding: 6 }}>USD yearly</th><th style={{ padding: 6 }}>GHS monthly</th><th style={{ padding: 6 }}>GHS yearly</th></tr></thead>
        <tbody>{[["pro", "Pro"], ["premium", "Premium"], ["seat", "Organisation, per seat"]].map(([it, l]) => <tr key={it}><td style={{ padding: 6, fontWeight: 600 }}>{l}</td><td style={{ padding: 6 }}>{num("usd", it, "month")}</td><td style={{ padding: 6 }}>{num("usd", it, "year")}</td><td style={{ padding: 6 }}>{num("ghs", it, "month")}</td><td style={{ padding: 6 }}>{num("ghs", it, "year")}</td></tr>)}</tbody></table>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginTop: 12, fontSize: 12, alignItems: "center" }}>
        {[["trial_days", "Free trial (days)"], ["org_trial_days", "Organisation trial (days)"], ["grace_days", "Grace after a missed payment (days)"], ["reminder_days", "Renewal reminder (days before)"]].map(([k, l]) => <label key={k} style={{ display: "flex", alignItems: "center", gap: 6 }}>{l}<input type="number" min={0} max={90} value={c[k]} onChange={e => setCfg(x => ({ ...x, config: { ...x.config, [k]: e.target.value } }))} style={{ ...inp, marginBottom: 0, width: 64, padding: "5px 8px", fontSize: 12 }} /></label>)}
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}>Trial plan<select value={c.trial_plan} onChange={e => setCfg(x => ({ ...x, config: { ...x.config, trial_plan: e.target.value } }))} style={{ ...sel, marginBottom: 0, width: 110, padding: "5px 8px", fontSize: 12 }}><option value="pro">Pro</option><option value="premium">Premium</option></select></label></div>
      <button onClick={save} disabled={saving} style={{ ...btn(C.gold), marginTop: 12, padding: "8px 18px", fontSize: 12 }}>{saving ? "Saving…" : "Save billing settings"}</button></div>
    <div style={box}><div style={{ fontWeight: 700, marginBottom: 8 }}>Discount codes</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
        <input value={nc.code} onChange={e => setNc({ ...nc, code: e.target.value.toUpperCase() })} placeholder="CODE" aria-label="New code" style={{ ...inp, marginBottom: 0, width: 120, padding: "5px 8px", fontSize: 12 }} />
        <label style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="number" min={1} max={100} value={nc.percent} onChange={e => setNc({ ...nc, percent: e.target.value })} aria-label="Percent off" style={{ ...inp, marginBottom: 0, width: 60, padding: "5px 8px", fontSize: 12 }} />% off</label>
        <select value={nc.duration} onChange={e => setNc({ ...nc, duration: e.target.value })} aria-label="Duration" style={{ ...sel, marginBottom: 0, width: 150, padding: "5px 8px", fontSize: 12 }}><option value="once">first payment only</option><option value="forever">every payment</option></select>
        {[["pro", "Pro"], ["premium", "Premium"], ["org", "Organisations"]].map(([k, l]) => <label key={k} style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={nc.plans.includes(k)} onChange={e => setNc({ ...nc, plans: e.target.checked ? [...nc.plans, k] : nc.plans.filter(x => x !== k) })} />{l}</label>)}
        <input type="number" min={1} value={nc.max_uses} onChange={e => setNc({ ...nc, max_uses: e.target.value })} placeholder="max uses" aria-label="Maximum uses" style={{ ...inp, marginBottom: 0, width: 90, padding: "5px 8px", fontSize: 12 }} />
        <input type="date" value={nc.expires_at} onChange={e => setNc({ ...nc, expires_at: e.target.value })} aria-label="Expires" style={{ ...inp, marginBottom: 0, width: 150, padding: "5px 8px", fontSize: 12 }} />
        <input value={nc.note} onChange={e => setNc({ ...nc, note: e.target.value })} placeholder="note (e.g. CGU students)" aria-label="Note" style={{ ...inp, marginBottom: 0, width: 180, padding: "5px 8px", fontSize: 12 }} />
        <button onClick={addCode} style={{ ...btn(C.gold), padding: "6px 14px", fontSize: 12 }}>Create code</button></div>
      <div style={{ fontSize: 11, color: C.dim, marginTop: 4 }}>No plan ticked = the code works for every plan.</div>
      {codes.length > 0 && <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse", marginTop: 10 }}><thead><tr style={{ color: C.dim, textAlign: "left" }}><th style={{ padding: 6 }}>Code</th><th style={{ padding: 6 }}>Discount</th><th style={{ padding: 6 }}>Plans</th><th style={{ padding: 6 }}>Used</th><th style={{ padding: 6 }}>Expires</th><th style={{ padding: 6 }}>Note</th><th /></tr></thead>
        <tbody>{codes.map(k => <tr key={k.code} style={{ borderTop: `1px solid ${C.border}`, opacity: k.active ? 1 : .5 }}><td style={{ padding: 6, fontFamily: C.mono, fontWeight: 700 }}>{k.code}</td><td style={{ padding: 6 }}>{Number(k.percent)}% {k.duration === "forever" ? "every payment" : "first payment"}</td><td style={{ padding: 6 }}>{(k.plans || []).length ? k.plans.join(", ") : "all"}</td><td style={{ padding: 6 }}>{k.used}{k.max_uses ? ` / ${k.max_uses}` : ""}</td><td style={{ padding: 6 }}>{k.expires_at ? day(k.expires_at) : "—"}</td><td style={{ padding: 6, color: C.mid }}>{k.note || ""}</td>
          <td style={{ padding: 6 }}><button onClick={async () => { try { await j(`/api/admin/billing/codes/${k.code}`, { method: "PATCH", body: { active: !k.active } }); load(); } catch (e) { tell(e.message, true); } }} style={{ ...pill(false), padding: "3px 9px", fontSize: 11 }}>{k.active ? "Turn off" : "Turn on"}</button></td></tr>)}</tbody></table>}</div>
    {ov && <div style={box}><div style={{ fontWeight: 700, marginBottom: 8 }}>Subscriptions</div>
      {!ov.subscriptions.length ? <div style={{ fontSize: 12, color: C.dim }}>No subscriptions yet.</div> : <div style={{ overflowX: "auto" }}><table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}><thead><tr style={{ color: C.dim, textAlign: "left" }}><th style={{ padding: 6 }}>Who</th><th style={{ padding: 6 }}>Plan</th><th style={{ padding: 6 }}>Status</th><th style={{ padding: 6 }}>Paid with</th><th style={{ padding: 6, textAlign: "right" }}>Next amount</th><th style={{ padding: 6 }}>Period ends</th></tr></thead>
        <tbody>{ov.subscriptions.map(s => <tr key={s.id} style={{ borderTop: `1px solid ${C.border}` }}><td style={{ padding: 6 }}>{s.kind === "org" ? `Organisation ${s.org_id}` : s.username}</td><td style={{ padding: 6 }}>{NAMES[s.plan] || s.plan}{s.seats > 1 ? ` × ${s.seats}` : ""} · {s.interval === "year" ? "yearly" : "monthly"}</td><td style={{ padding: 6 }}><Badge s={s.status} />{s.cancel_at_period_end ? <span style={{ color: C.gold, marginLeft: 6 }}>ending</span> : null}</td><td style={{ padding: 6 }}>{s.provider === "paystack" ? `Paystack${s.card ? ` · ${s.card.channel === "card" ? `card ${s.card.last4}` : s.card.channel}` : " · mobile money"}` : "Stripe"}{s.discount_code ? ` · ${s.discount_code}` : ""}</td><td style={{ padding: 6, textAlign: "right" }}>{fmt(s.amount, s.currency)}</td><td style={{ padding: 6 }}>{day(s.current_period_end)}</td></tr>)}</tbody></table></div>}
      <History rows={ov.payments} /></div>}
    <div style={{ fontSize: 12, color: C.mid }}>Plans you give by hand under User Management stay as they are: billing never changes or removes them. For organisations billed by invoice, approve them with "Invoice (no online payment)".</div>
  </div>);
}
