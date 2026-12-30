import Link from "next/link";
import type { ReactNode } from "react";
import { Info, TriangleAlert, CircleCheck } from "lucide-react";

export function PageHeader({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3 mb-6 rise">
      <div className="flex-1 min-w-[min(100%,320px)]">
        <h1 className="t-h1">{title}</h1>
        {sub && <p className="text-[14px] text-ink2 mt-1.5">{sub}</p>}
      </div>
      <div className="flex flex-wrap gap-2 justify-end">{actions}</div>
    </div>
  );
}

export function Tabs({ items, current }: { items: { href: string; label: string }[]; current: string }) {
  return (
    <nav className="tabs-u" aria-label="Sections">
      {items.map((i) => (
        <Link key={i.href} href={i.href} className="tab-u" aria-current={i.href === current ? "page" : undefined}>{i.label}</Link>
      ))}
    </nav>
  );
}

export function Tile({ label, value, sub, tone, icon }: { label: string; value: string; sub?: string; tone?: "success" | "warning" | "danger"; icon?: ReactNode }) {
  const c = tone ? `text-${tone}` : "text-ink2";
  return (
    <div className="card p-4 flex-1 min-w-[160px] lift">
      <div className="flex items-center gap-2 t-caption">{icon}{label}</div>
      <div className="t-metric mt-1">{value}</div>
      {sub && <div className={`t-small mt-1 ${c}`} style={tone ? { color: `var(--${tone})` } : undefined}>{sub}</div>}
    </div>
  );
}

export function Note({ tone = "info", children }: { tone?: "info" | "warning" | "danger" | "success"; children: ReactNode }) {
  const Icon = tone === "warning" || tone === "danger" ? TriangleAlert : tone === "success" ? CircleCheck : Info;
  return (
    <div className="flex items-start gap-2 rounded-xl px-4 py-3 my-4 text-[13px]" style={{ background: `var(--${tone}-soft)`, color: `var(--${tone})` }} role="note">
      <Icon size={16} className="mt-0.5 shrink-0" /><div>{children}</div>
    </div>
  );
}

const TONES: Record<string, string> = {
  Live: "success", Paid: "success", Open: "info", Matched: "success", Approved: "success", Done: "success", OK: "success", Active: "success", Received: "success", Passed: "success", Free: "success",
  Pending: "warning", "Waiting approval": "warning", Unmatched: "warning", "Below reorder": "warning", Scheduled: "info", "In kitchen": "warning", New: "info", Held: "warning", Expiring: "warning",
  Cancelled: "danger", Mismatch: "danger", Blocked: "danger", Short: "danger", Failed: "danger", Overdue: "danger",
};
export function Badge({ children, tone }: { children: string; tone?: string }) {
  const t = tone ?? TONES[children] ?? "info";
  return <span className="badge" style={{ background: `var(--${t}-soft)`, color: `var(--${t})` }}>{children}</span>;
}

export function Table({ cols, rows, empty = "Nothing here yet." }: { cols: string[]; rows: (ReactNode)[][]; empty?: string }) {
  return (
    <div className="card p-2 overflow-x-auto">
      <table className="tbl">
        <thead><tr>{cols.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={cols.length} className="t-small text-center py-10">{empty}</td></tr>}
          {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j === 0 ? "font-bold" : ""}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

export function Card({ title, children, className = "" }: { title?: string; children: ReactNode; className?: string }) {
  return <section className={`card p-5 ${className}`}>{title && <h2 className="t-h3 mb-3">{title}</h2>}{children}</section>;
}

export function Banner({ title, text, art }: { title: string; text: string; art?: string }) {
  return (
    <div className="rounded-2xl px-6 py-5 mb-4 flex items-center gap-6 rise" style={{ background: "var(--primary-soft)" }}>
      <div className="flex-1"><div className="t-h3" style={{ color: "var(--primary)" }}>{title}</div><div className="t-small mt-1">{text}</div></div>
      {art && /* eslint-disable-next-line @next/next/no-img-element */ <img src={art} alt="" width={96} height={96} />}
    </div>
  );
}
