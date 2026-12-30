"use client";
import { useState } from "react";
import { Download, KeyRound, LifeBuoy } from "lucide-react";
import { rpc, useLoad, dt } from "@/lib/api";
import { Busy, DataTable, FormDialog, Loading, Pill, Seg, useApp, useAct } from "@/components/kit";
import { PageHeader } from "@/components/ui";

type Spec = { key: string; label: string; kind: "text" | "color" | "bool" | "pct" | "num" | "int" | "enum" | "month"; options?: [string, string][]; hint?: string };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const GROUPS: { id: string; title: string; note?: string; fields: Spec[] }[] = [
  { id: "brand", title: "Brand", note: "Shown on the sign in page, the app header and printed bills.", fields: [
    { key: "app_name", label: "App name", kind: "text" }, { key: "logo_url", label: "Logo address", kind: "text", hint: "A link to an image file" }, { key: "primary_color", label: "Primary colour", kind: "color" }, { key: "accent_color", label: "Accent colour", kind: "color" },
    { key: "bill_header", label: "Bill header line", kind: "text" }, { key: "bill_footer", label: "Bill footer line", kind: "text", hint: "For example Thank you. Visit again." }, { key: "default_lang", label: "Default language", kind: "enum", options: [["en", "English"], ["ta", "Tamil"], ["hi", "Hindi"]] }, { key: "bill_langs", label: "Bill language", kind: "enum", options: [["en", "English"], ["en+ta", "English and Tamil"], ["en+hi", "English and Hindi"]] }] },
  { id: "tax", title: "Billing and tax", fields: [
    { key: "prices_tax_inclusive", label: "Menu prices include GST", kind: "bool", hint: "Off means GST is added on top at billing." }, { key: "rounding", label: "Round the bill total", kind: "enum", options: [["rupee", "To the nearest rupee"], ["none", "No rounding"]] }, { key: "service_charge_on", label: "Charge service charge", kind: "bool", hint: "Confirm with your CA. Off by default." }, { key: "service_charge_pct", label: "Service charge percent", kind: "pct" },
    { key: "packing_default", label: "Default packing charge", kind: "num" }, { key: "e_invoice_enabled", label: "E-invoice for business invoices", kind: "bool", hint: "Needs a GST Suvidha Provider connection." }, { key: "fy_start_month", label: "Financial year starts in", kind: "month" }] },
  { id: "control", title: "Controls and limits", fields: [
    { key: "discount_limit_default", label: "Discount a cashier may give, percent", kind: "pct", hint: "Above this needs a manager PIN." }, { key: "cash_diff_limit", label: "Cash difference allowed at shift close", kind: "num", hint: "Above this needs a manager PIN." }, { key: "negative_stock_allowed", label: "Allow stock to go below zero", kind: "bool", hint: "Off blocks sales when a recipe ingredient runs out." },
    { key: "po_receipt_tolerance_pct", label: "Over receipt allowed on purchase orders, percent", kind: "pct" }, { key: "yield_variance_pct", label: "Production yield variance alert, percent", kind: "pct" }, { key: "seat_wise_ordering", label: "Seat wise ordering at tables", kind: "bool" }, { key: "reserve_hold_min", label: "Hold a reserved table for, minutes", kind: "int" }] },
  { id: "offline", title: "Offline and devices", fields: [
    { key: "reserve_block_size", label: "Bill numbers reserved per device", kind: "int", hint: "A device with no internet keeps billing from its reserved block." }, { key: "sync_interval_s", label: "Sync every, seconds", kind: "int" }] },
  { id: "loyalty", title: "Loyalty", fields: [
    { key: "loyalty_earn_pct", label: "Points earned, percent of bill", kind: "pct" }, { key: "loyalty_point_value", label: "Value of one point in rupees", kind: "num" }, { key: "loyalty_expiry_days", label: "Points expire after, days", kind: "int" }, { key: "points_same_bill", label: "Allow earning and using points on the same bill", kind: "bool" }] },
];

const OPEN = [
  ["Franchise terms: royalty percent and base, marketing fund, minimum, software fee", "Set per franchise group in Branch Setup. Starts at 5 percent royalty and 1 percent marketing, over net sales without GST."],
  ["Who owns customer data at franchise branches", "Set per franchise group. Starts as the brand. Franchise owners then see only their own customers."],
  ["Own batter and chutneys, or a central kitchen", "Both work. Production plans, batches, quality sign off and dispatch challans are built; use a central store to supply outlets."],
  ["Payment provider and accounting system", "UPI is shown as a QR from the branch UPI ID and confirmed by UTR. Settlement files can be imported. Both Tally XML and Zoho Books CSV exports are provided."],
  ["Aggregators at launch: Swiggy, Zomato, ONDC", "Swiggy and Zomato are built, with a queue until partner credentials are connected. ONDC is not built."],
  ["Bill language at the Tamil Nadu outlet", "Set per branch. Starts as English and Tamil together."],
  ["Hardware: Android terminals or Windows touch PCs, counters at the first outlet", "The app runs in a browser on either. Receipts print at 58 mm or 80 mm. Counters are added in Branch Setup."],
  ["Service charge", "Off. Switch it on under Billing and tax once decided."],
  ["Pricing, product name and platform ownership for outside restaurants", "Each tenant has a plan field and its own branding. Pricing and ownership are not decided."],
  ["Timeline of about one month", "Not a software setting. All MVP modules and the later phases are built so the scope can be trimmed by turning modules off for roles."],
  ["Which suggested additions to keep, and in which phase", "All are built and available. Trimming is a business decision."],
];

export default function Settings() {
  const { can, toast, reloadMe } = useApp(); const d = useLoad<any>("settings.get", {}, []);
  const [tab, setTab] = useState<"general" | "integrations" | "templates" | "data" | "history" | "open">("general");
  const [dlg, setDlg] = useState<any>(null); const F = can("settings", "F");
  if (!d.data) return <Loading error={d.error} retry={d.reload} />;
  const s = d.data.settings;
  return (
    <>
      <PageHeader title="Settings" sub={`Workspace ${d.data.slug}. Every change keeps the old value, the new value, who changed it and when.`} />
      <Seg value={tab} onChange={setTab} options={[{ id: "general", label: "General" }, { id: "integrations", label: "Integrations" }, { id: "templates", label: "Messages" }, { id: "data", label: "Data and support" }, { id: "history", label: "Change history" }, { id: "open", label: "Open questions", count: OPEN.length }]} />

      {tab === "general" && <div className="grid gap-5">{GROUPS.map((g) => <Group key={g.id} g={g} values={s} editable={F} onSaved={() => { d.reload(); reloadMe(); }} />)}</div>}

      {tab === "integrations" && <>
        <p className="t-small mb-3">Keys are stored encrypted and only the last characters are shown after saving.</p>
        {F && <button className="btn btn-primary mb-3" onClick={() => setDlg({ k: "integ" })}><KeyRound size={15} />Add or replace a key</button>}
        <DataTable rows={d.data.integrations} empty="No integrations connected." cols={[{ key: "kind", label: "Type" }, { key: "name", label: "Provider" }, { key: "secret_hint", label: "Key", render: (r: any) => <span className="num">{r.secret_hint}</span> }, { key: "active", label: "", render: (r: any) => (r.active ? <Pill tone="success">Active</Pill> : <Pill>Off</Pill>) }]} /></>}

      {tab === "templates" && <>
        <p className="t-small mb-3">Messages sent to guests. Placeholders in curly braces are filled in when sending.</p>
        <DataTable rows={d.data.templates} empty="No templates." onRow={F ? (t) => setDlg({ k: "tpl", t }) : undefined} cols={[{ key: "kind", label: "Message", render: (t: any) => String(t.kind).replace(/_/g, " ") }, { key: "channel", label: "Channel" }, { key: "body", label: "Text" }]} />
        {F && <button className="btn mt-3" onClick={() => setDlg({ k: "tpl" })}>New template</button>}</>}

      {tab === "data" && <div className="grid gap-4 md:grid-cols-2">
        <section className="card p-5"><h2 className="t-h2 mb-1">Backup and export</h2><p className="t-small mb-3">Download your workspace data as one file. You own your data, including on exit.</p>{F ? <a className="btn btn-primary" href="/api/export/backup" download><Download size={15} />Download backup</a> : <p className="t-small">Needs owner rights.</p>}</section>
        <section className="card p-5"><h2 className="t-h2 mb-1">Support access</h2><p className="t-small mb-3">{d.data.supportAccessUntil && new Date(d.data.supportAccessUntil) > new Date() ? `The platform team can view your workspace until ${dt(d.data.supportAccessUntil)}.` : "The platform team cannot view your workspace unless you allow it for a limited time. Every view is logged."}</p>{F && <button className="btn" onClick={() => setDlg({ k: "support" })}><LifeBuoy size={15} />Allow support access</button>}</section>
        <section className="card p-5 md:col-span-2"><h2 className="t-h2 mb-1">Data protection</h2><p className="text-[13.5px]">Customer personal data can be exported or erased from the Customers page on request under the DPDP Act 2023. Bills, tax records and audit entries are kept for 8 years.</p></section></div>}

      {tab === "history" && <DataTable dense rows={d.data.changes} empty="No setting has been changed." cols={[{ key: "at", label: "When", render: (r: any) => dt(r.at) }, { key: "entity_id", label: "Setting", render: (r: any) => String(r.entity_id).replace(/_/g, " ") }, { key: "old_value", label: "Before", render: (r: any) => String(Object.values(r.old_value ?? {})[0] ?? "") }, { key: "new_value", label: "After", render: (r: any) => String(Object.values(r.new_value ?? {})[0] ?? "") }, { key: "by_name", label: "By" }]} />}

      {tab === "open" && <><p className="t-small mb-3">These questions from the requirements document are not yet answered. The app uses the behaviour shown until they are.</p>
        <div className="grid gap-2">{OPEN.map(([q, a], i) => <div key={i} className="card p-4 flex gap-4"><span className="num font-extrabold text-ink3 w-6">{i + 1}</span><div className="flex-1"><div className="font-bold">{q}</div><div className="t-small mt-1">{a}</div></div><Pill tone="warning">Unconfirmed</Pill></div>)}</div></>}

      {dlg?.k === "integ" && <FormDialog title="Connect a service" onClose={() => setDlg(null)} fields={[{ key: "kind", label: "Type", type: "select", required: true, options: [["payment", "Payments (UPI, cards)"], ["aggregator", "Swiggy and Zomato"], ["accounting", "Accounting"], ["sms", "SMS"], ["whatsapp", "WhatsApp"]].map(([v, l]) => ({ v, l })) }, { key: "name", label: "Provider name", required: true }, { key: "secret", label: "API key or secret", type: "password", required: true, hint: "Stored encrypted. Never shown in full again." }]} onSubmit={async (v) => { await rpc("settings.integration", v); d.reload(); toast("Saved securely"); }} />}
      {dlg?.k === "tpl" && <FormDialog title={dlg.t ? "Edit message" : "New message"} initial={dlg.t ? { kind: dlg.t.kind, channel: dlg.t.channel, body: dlg.t.body } : { channel: "whatsapp" }} onClose={() => setDlg(null)} fields={[{ key: "kind", label: "Message name", required: true, hint: "bill_receipt, order_ready, birthday" }, { key: "channel", label: "Channel", type: "select", required: true, options: [{ v: "sms", l: "SMS" }, { v: "whatsapp", l: "WhatsApp" }, { v: "email", l: "Email" }] }, { key: "body", label: "Text", type: "textarea", required: true, hint: "600 characters at most" }]} onSubmit={async (v) => { await rpc("settings.template", { ...v, kind: String(v.kind).trim().toLowerCase().replace(/\s+/g, "_") }); d.reload(); toast("Message saved"); }} />}
      {dlg?.k === "support" && <FormDialog title="Allow support access" submit="Allow" onClose={() => setDlg(null)} initial={{ hours: 4 }} fields={[{ key: "hours", label: "For how many hours", type: "number", min: 1, max: 72, required: true, hint: "It ends on its own. You can see every view in the audit log." }]} onSubmit={async (v) => { await rpc("settings.supportAccess", { hours: v.hours }); d.reload(); toast("Support access allowed"); }} />}
    </>
  );
}

function Group({ g, values, editable, onSaved }: { g: (typeof GROUPS)[number]; values: any; editable: boolean; onSaved: () => void }) {
  const init = () => Object.fromEntries(g.fields.map((f) => [f.key, values[f.key] ?? (f.kind === "bool" ? false : "")]));
  const [v, setV] = useState<Record<string, any>>(init); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const { toast } = useApp();
  const changed = g.fields.filter((f) => String(v[f.key] ?? "") !== String(values[f.key] ?? (f.kind === "bool" ? false : "")));
  const save = async () => {
    setErr(""); setBusy(true);
    try {
      const patch: Record<string, any> = {};
      for (const f of changed) { const x = v[f.key]; patch[f.key] = ["pct", "num", "int", "month"].includes(f.kind) ? Number(x) : x; if (["pct", "num", "int", "month"].includes(f.kind) && (x === "" || isNaN(Number(x)))) throw new Error(`${f.label} must be a number`); }
      await rpc("settings.save", patch); toast("Settings saved"); onSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <section className="card p-5"><h2 className="t-h2">{g.title}</h2>{g.note && <p className="t-small mb-3">{g.note}</p>}
    <div className="grid gap-4 md:grid-cols-2 mt-3">{g.fields.map((f) => <div key={f.key}>
      {f.kind === "bool" ? <label className="flex items-start gap-3 text-[14px] font-semibold"><input type="checkbox" className="w-5 h-5 mt-0.5" checked={!!v[f.key]} disabled={!editable} onChange={(e) => setV({ ...v, [f.key]: e.target.checked })} /><span>{f.label}{f.hint && <span className="block t-small font-normal">{f.hint}</span>}</span></label> : <>
        <label className="lbl" htmlFor={`s-${f.key}`}>{f.label}</label>
        {f.kind === "enum" ? <select id={`s-${f.key}`} className="field" value={v[f.key]} disabled={!editable} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>{f.options!.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          : f.kind === "month" ? <select id={`s-${f.key}`} className="field" value={v[f.key]} disabled={!editable} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          : f.kind === "color" ? <div className="flex gap-2"><input type="color" aria-label={f.label} className="h-12 w-14 rounded-xl border border-line" value={v[f.key] || "#02553B"} disabled={!editable} onChange={(e) => setV({ ...v, [f.key]: e.target.value.toUpperCase() })} /><input id={`s-${f.key}`} className="field num" value={v[f.key] ?? ""} disabled={!editable} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} /></div>
          : <input id={`s-${f.key}`} className="field" type={["pct", "num", "int"].includes(f.kind) ? "number" : "text"} min={0} step={f.kind === "int" ? 1 : "any"} value={v[f.key] ?? ""} disabled={!editable} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}
        {f.hint && <p className="t-small mt-1">{f.hint}</p>}</>}</div>)}</div>
    {err && <p role="alert" className="text-[13px] mt-3" style={{ color: "var(--danger)" }}>{err}</p>}
    {editable ? <div className="flex justify-end gap-2 mt-4">{changed.length > 0 && <button className="btn" onClick={() => setV(init())}>Undo changes</button>}<Busy busy={busy} onClick={save} disabled={!changed.length}>Save {g.title.toLowerCase()}</Busy></div> : <p className="t-small mt-3">Only the owner can change these.</p>}</section>;
}
