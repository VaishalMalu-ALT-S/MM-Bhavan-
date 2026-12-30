"use client";
// Shared building blocks: modal, spec-driven form, data table, tabs, approval prompt, toasts.
import PhotoPicker from "@/components/PhotoPicker";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { X, Loader2, ShieldCheck } from "lucide-react";
import { ApiError, rpc, useLoad } from "@/lib/api";
import { t as tr, type Lang } from "@/lib/i18n";

// ------------------------------------------------------------------ app context
export type Me = {
  id: string; name: string; staffCode: string; lang: Lang; tenantId: string; platform: boolean; deviceId: string | null;
  roles: { key: string; name: string; perms: Record<string, string> }[]; branchIds: string[];
  brand: { app_name: string; logo_url: string | null; primary_color: string | null; accent_color: string | null; bill_header: string | null; bill_footer: string | null; default_lang: Lang; bill_langs: string } | null;
  branches: { id: string; code: string; name: string; status: string; tax_regime: string; gstin: string | null; fssai_no: string | null; upi_vpa: string | null; bill_langs: string | null; address: string }[];
};
const RANK: Record<string, number> = { "": 0, V: 1, E: 2, A: 3, F: 4 };
type Ctx = {
  me: Me; branchId: string; setBranchId: (id: string) => void; branch: Me["branches"][number] | undefined;
  can: (module: string, min?: string) => boolean; lang: Lang; setLang: (l: Lang) => void; t: (k: string) => string;
  toast: (msg: string, kind?: "ok" | "err") => void; approve: (title: string, opts?: { needReason?: boolean }) => Promise<{ pin: string; reason: string } | null>;
  /** Run an action; if the server asks for manager approval, prompt for it and retry once. */
  guarded: <T = any>(action: string, body: any, title: string) => Promise<T | null>;
  reloadMe: () => void;
};
const C = createContext<Ctx | null>(null);
export const useApp = () => { const c = useContext(C); if (!c) throw new Error("useApp outside provider"); return c; };

export function AppProvider({ me, reloadMe, children }: { me: Me; reloadMe: () => void; children: ReactNode }) {
  const [branchId, setB] = useState<string>("");
  const [lang, setL] = useState<Lang>(me.lang ?? "en");
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);
  const [ask, setAsk] = useState<null | { title: string; needReason: boolean; res: (v: { pin: string; reason: string } | null) => void }>(null);
  useEffect(() => {
    const saved = typeof localStorage !== "undefined" ? localStorage.getItem("mm_branch") : null;
    const ok = me.branches.find((b) => b.id === saved) ?? me.branches.find((b) => b.id === (me as any).deviceBranchId) ?? me.branches[0];
    setB(ok?.id ?? "");
  }, [me]);
  const setBranchId = useCallback((id: string) => { setB(id); localStorage.setItem("mm_branch", id); }, []);
  const setLang = useCallback((l: Lang) => { setL(l); rpc("setLanguage", { lang: l }).catch(() => {}); }, []);
  const can = useCallback((m: string, min = "V") => me.roles.some((r) => (RANK[r.perms[m] ?? ""] ?? 0) >= RANK[min]), [me]);
  const toast = useCallback((msg: string, kind: "ok" | "err" = "ok") => { const id = Date.now() + Math.random(); setToasts((x) => [...x, { id, msg, kind }]); setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), kind === "err" ? 6000 : 3500); }, []);
  const approve = useCallback((title: string, o?: { needReason?: boolean }) => new Promise<{ pin: string; reason: string } | null>((res) => setAsk({ title, needReason: o?.needReason ?? true, res })), []);
  const guarded = useCallback(async (action: string, body: any, title: string) => {
    try { return await rpc(action, body); }
    catch (e: any) {
      if (e instanceof ApiError && e.code === "approval_required") {
        const a = await approve(title);
        if (!a) return null;
        try { return await rpc(action, { ...body, approvalPin: a.pin, approvalReason: a.reason, reason: body.reason ?? a.reason }); }
        catch (e2: any) { toast(e2.message, "err"); return null; }
      }
      toast(e.message, "err"); return null;
    }
  }, [approve, toast]);
  const v = useMemo<Ctx>(() => ({ me, branchId, setBranchId, branch: me.branches.find((b) => b.id === branchId), can, lang, setLang, t: (k) => tr(k, lang), toast, approve, guarded, reloadMe }), [me, branchId, setBranchId, can, lang, setLang, toast, approve, guarded, reloadMe]);
  return (
    <C.Provider value={v}>
      {children}
      <div className="toast" role="status" aria-live="polite">{toasts.map((x) => <div key={x.id} className={x.kind === "err" ? "err" : ""}>{x.msg}</div>)}</div>
      {ask && <ApprovalDialog {...ask} onDone={(r) => { ask.res(r); setAsk(null); }} />}
    </C.Provider>
  );
}

function ApprovalDialog({ title, needReason, onDone }: { title: string; needReason: boolean; onDone: (v: { pin: string; reason: string } | null) => void }) {
  const [pin, setPin] = useState(""); const [reason, setReason] = useState("");
  const ok = /^\d{4,6}$/.test(pin) && (!needReason || reason.trim().length >= 3);
  return (
    <Modal title="Manager approval" onClose={() => onDone(null)} small>
      <p className="t-small mb-3 flex items-start gap-2"><ShieldCheck size={16} className="mt-0.5 shrink-0" style={{ color: "var(--primary)" }} />{title}. A different manager must enter their own PIN. This is recorded in the audit log.</p>
      {needReason && <><label className="lbl" htmlFor="ar">Reason</label><input id="ar" className="field mb-3" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></>}
      <label className="lbl" htmlFor="ap">Manager PIN</label>
      <input id="ap" type="password" inputMode="numeric" className="field mb-4 num" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus={!needReason} autoComplete="off" onKeyDown={(e) => e.key === "Enter" && ok && onDone({ pin, reason })} />
      <div className="flex justify-end gap-2"><button className="btn" onClick={() => onDone(null)}>Cancel</button><button className="btn btn-primary" disabled={!ok} onClick={() => onDone({ pin, reason })}>Approve</button></div>
    </Modal>
  );
}

// ------------------------------------------------------------------ modal
export function Modal({ title, children, onClose, wide, small }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="modal-back no-print" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={`modal ${wide ? "wide" : ""}`} style={small ? { maxWidth: 400 } : undefined} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-center mb-4"><h2 className="t-h2 flex-1">{title}</h2><button className="btn !p-2" onClick={onClose} aria-label="Close"><X size={16} /></button></div>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ small pieces
export function Busy({ children, busy, className = "btn btn-primary", ...p }: { busy?: boolean; className?: string; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={className} {...p} disabled={busy || p.disabled}>{busy && <Loader2 size={15} className="animate-spin" />}{children}</button>;
}
export function Loading({ error, retry }: { error?: string | null; retry?: () => void }) {
  if (error && /^Your role cannot/.test(error)) return <div className="card p-8 text-center"><p className="font-semibold">You do not have access to this screen.</p><p className="t-small mt-1">Ask the owner or a manager to give your role access.</p></div>;
  if (error) return <div className="card p-6 text-center"><p style={{ color: "var(--danger)" }} className="font-semibold">{error}</p>{retry && <button className="btn mt-3" onClick={retry}>Try again</button>}</div>;
  return <div className="p-10 text-center t-small"><Loader2 className="animate-spin inline mr-2" size={16} />Loading</div>;
}
export function Empty({ text, art }: { text: string; art?: string }) {
  return <div className="text-center py-10 t-small">{art && /* eslint-disable-next-line @next/next/no-img-element */ <img src={art} alt="" width={80} className="mx-auto mb-2 opacity-80" />}{text}</div>;
}
export function Seg<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; count?: number }[] }) {
  return <div className="tabs-u" role="tablist">{options.map((o) => <button key={o.id} role="tab" aria-selected={value === o.id} className="tab-u" onClick={() => onChange(o.id)}>{o.label}{o.count != null && <span className="tab-n num">{o.count}</span>}</button>)}</div>;
}
const TINTS = ["var(--tint-1)", "var(--tint-2)", "var(--tint-3)"];
export function Stat({ label, value, sub, tone, icon }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "success" | "warning" | "danger"; icon?: ReactNode }) {
  const bg = tone === "danger" ? "var(--tint-4)" : tone === "warning" ? "var(--tint-2)" : TINTS[[...label].reduce((n, c) => n + c.charCodeAt(0), 0) % 3];
  return <div className="tile" style={{ background: bg }}>{icon && <div className="tile-ico">{icon}</div>}<div className="text-[12.5px] font-semibold text-ink2">{label.charAt(0) + label.slice(1).toLowerCase()}</div><div className="t-metric mt-1 num">{value}</div>{sub && <div className="text-[12.5px] mt-1 font-medium" style={{ color: tone ? `var(--${tone})` : "var(--ink-2)" }}>{sub}</div>}</div>;
}
export function Pill({ children, tone = "info" }: { children: ReactNode; tone?: "success" | "warning" | "danger" | "info" | "accent" }) {
  return <span className="badge" style={{ background: `var(--${tone}-soft)`, color: `var(--${tone})` }}>{children}</span>;
}
const STATUS_TONE: Record<string, any> = { paid: "success", live: "success", active: "success", approved: "success", done: "success", closed: "success", received: "success", confirmed: "success", delivered: "success", free: "success", served: "success", ready: "success", passed: "success", invoiced: "info",
  placed: "info", open: "info", new: "info", draft: "info", billed: "accent", in_kitchen: "warning", pending: "warning", held: "warning", pending_confirm: "warning", unpaid: "warning", needs_cleaning: "warning", reserved: "accent", occupied: "info", bill_requested: "accent",
  cancelled: "danger", failed: "danger", rejected: "danger", overdue: "danger", blocked: "danger", refunded: "danger", short: "danger" };
export function Status({ v }: { v: string }) { return <Pill tone={STATUS_TONE[v] ?? "info"}>{String(v).replace(/_/g, " ")}</Pill>; }

// ------------------------------------------------------------------ data table
export type Col<R> = { key: string; label: string; render?: (r: R) => ReactNode; right?: boolean; sort?: (r: R) => number | string };
export type RowAction<R> = { label: string; onClick: (r: R) => void; danger?: boolean; show?: (r: R) => boolean };
export function DataTable<R extends Record<string, any>>({ cols, rows, empty = "Nothing here yet.", onRow, dense, actions }: { cols: Col<R>[]; rows: R[]; empty?: string; onRow?: (r: R) => void; dense?: boolean; actions?: RowAction<R>[] }) {
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null);
  const sorted = useMemo(() => {
    if (!sort) return rows; const c = cols.find((x) => x.key === sort.k); const f = c?.sort ?? ((r: R) => r[sort.k]);
    return [...rows].sort((a, b) => { const x = f(a), y = f(b); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
  }, [rows, sort, cols]);
  return (
    <div className="card p-2 overflow-x-auto">
      <table className="tbl">
        <thead><tr>{cols.map((c) => <th key={c.key} scope="col" className={c.right ? "!text-right" : ""}><button className="font-bold" onClick={() => setSort((s) => (s?.k === c.key ? { k: c.key, dir: (s.dir * -1) as 1 | -1 } : { k: c.key, dir: 1 }))}>{c.label}{sort?.k === c.key ? (sort.dir === 1 ? " \u2191" : " \u2193") : ""}</button></th>)}{actions && <th scope="col" className="!text-right"><span className="sr-only">Actions</span></th>}</tr></thead>
        <tbody>
          {!sorted.length && <tr><td colSpan={cols.length + (actions ? 1 : 0)}><Empty text={empty} /></td></tr>}
          {sorted.map((r, i) => <tr key={r.id ?? i} onClick={onRow ? () => onRow(r) : undefined} style={onRow ? { cursor: "pointer" } : undefined}>{cols.map((c, j) => <td key={c.key} className={`${c.right ? "text-right num" : ""} ${j === 0 ? "font-bold" : ""} ${dense ? "!py-2" : ""}`}>{c.render ? c.render(r) : r[c.key] ?? ""}</td>)}{actions && <td className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}><span className="inline-flex gap-1.5">{actions.filter((a) => !a.show || a.show(r)).map((a) => <button key={a.label} className="btn !py-1 !px-2.5 !text-[12.5px]" style={a.danger ? { color: "var(--danger)" } : undefined} onClick={() => a.onClick(r)}>{a.label}</button>)}</span></td>}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ spec-driven form
export type F = { key: string; label: string; type?: "photo" | "text" | "number" | "date" | "select" | "textarea" | "checkbox" | "password" | "tel" | "time" | "datetime"; options?: { v: string; l: string }[]; required?: boolean; hint?: string; placeholder?: string; min?: number; max?: number; step?: number; show?: (v: any) => boolean; half?: boolean; pattern?: RegExp; patternMsg?: string };
export function FormDialog({ title, fields, initial = {}, submit = "Save", onSubmit, onClose, wide }: { title: string; fields: F[]; initial?: Record<string, any>; submit?: string; onSubmit: (v: any) => Promise<any>; onClose: () => void; wide?: boolean }) {
  const [v, setV] = useState<Record<string, any>>(() => Object.fromEntries(fields.map((f) => [f.key, initial[f.key] ?? (f.type === "checkbox" ? false : f.type === "select" ? (f.options?.[0]?.v ?? "") : "")])));
  const [err, setErr] = useState<string>(""); const [busy, setBusy] = useState(false);
  const vis = fields.filter((f) => !f.show || f.show(v));
  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    for (const f of vis) {
      const x = v[f.key];
      if (f.required && (x === "" || x == null)) return setErr(`${f.label} is required`);
      if (f.pattern && x && !f.pattern.test(String(x))) return setErr(f.patternMsg ?? `${f.label} looks wrong`);
      if (f.type === "number" && x !== "" && (isNaN(Number(x)) || (f.min != null && Number(x) < f.min) || (f.max != null && Number(x) > f.max))) return setErr(`${f.label} must be ${f.min != null ? `at least ${f.min}` : "a number"}${f.max != null ? ` and at most ${f.max}` : ""}`);
    }
    const out: any = {}; for (const f of vis) { const x = v[f.key]; out[f.key] = f.type === "number" ? (x === "" ? undefined : Number(x)) : x === "" ? undefined : x; }
    setBusy(true);
    try { await onSubmit(out); onClose(); } catch (e: any) { setErr(e.message ?? "Could not save"); } finally { setBusy(false); }
  }
  return (
    <Modal title={title} onClose={onClose} wide={wide}>
      <form onSubmit={go} noValidate>
        <div className="grid grid-cols-2 gap-3">
          {vis.map((f) => (
            <div key={f.key} className={f.type === "textarea" ? "col-span-2" : f.half ? "" : "col-span-2 sm:col-span-1"}>
              {f.type === "checkbox" ? <label className="flex items-center gap-2 text-[13.5px] font-semibold py-2"><input type="checkbox" className="w-5 h-5" checked={!!v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.checked })} />{f.label}</label> : <>
                <label className="lbl" htmlFor={`f-${f.key}`}>{f.label}{f.required && " *"}</label>
                {f.type === "photo" ? <PhotoPicker value={v[f.key]} onChange={(u) => setV({ ...v, [f.key]: u })} label={f.label} />
                  : f.type === "select" ? <select id={`f-${f.key}`} className="field" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>{!f.required && !f.options?.some((o) => o.v === "") && <option value="">None</option>}{f.options?.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>
                  : f.type === "textarea" ? <textarea id={`f-${f.key}`} className="field" rows={3} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />
                  : <input id={`f-${f.key}`} className="field num" type={f.type === "datetime" ? "datetime-local" : f.type === "number" ? "number" : f.type ?? "text"} inputMode={f.type === "number" ? "decimal" : undefined} min={f.min} max={f.max} step={f.step ?? (f.type === "number" ? "any" : undefined)} placeholder={f.placeholder} value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} autoComplete="off" />}
                {f.hint && <p className="t-small mt-1">{f.hint}</p>}</>}
            </div>
          ))}
        </div>
        {err && <p role="alert" className="mt-3 text-[13px] font-semibold" style={{ color: "var(--danger)" }}>{err}</p>}
        <div className="flex justify-end gap-2 mt-5"><button type="button" className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} type="submit">{submit}</Busy></div>
      </form>
    </Modal>
  );
}
export const opts = (xs: any[] | null | undefined, v = "id", l = "name") => (xs ?? []).map((x) => ({ v: x[v], l: x[l] }));

/** Confirm a destructive or irreversible action with one clear question. */
export function Confirm({ title, text, ok = "Confirm", danger, onYes, onClose }: { title: string; text: string; ok?: string; danger?: boolean; onYes: () => Promise<any>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  return <Modal title={title} onClose={onClose} small><p className="t-small mb-4">{text}</p><div className="flex justify-end gap-2"><button className="btn" onClick={onClose}>Cancel</button><Busy busy={busy} className={`btn ${danger ? "btn-danger" : "btn-primary"}`} onClick={async () => { setBusy(true); try { await onYes(); onClose(); } finally { setBusy(false); } }}>{ok}</Busy></div></Modal>;
}

/** Run an async action with toast feedback. */
export function useAct() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | null> => {
    setBusy(true);
    try { const r = await fn(); if (ok) toast(ok); return r; } catch (e: any) { toast(e.message ?? "Failed", "err"); return null; } finally { setBusy(false); }
  }, [toast]);
  return { run, busy };
}

export { useLoad };
