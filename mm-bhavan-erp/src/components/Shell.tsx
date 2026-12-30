"use client";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { Bell, LogOut, WifiOff, RefreshCw, Menu as MenuIcon, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { NAV } from "@/lib/nav";
import { FigmaIcon } from "@/components/FigmaIcon";
import { AppProvider, useApp, type Me, Loading } from "@/components/kit";
import { rpc, useEvents } from "@/lib/api";
import { flush, queueCount } from "@/lib/offline";
import { LANGS, t as tr, type Lang } from "@/lib/i18n";

export default function Shell({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null); const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { rpc<Me>("me").then(setMe).catch((e) => setErr(e.message)); }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!me?.brand) return; const r = document.documentElement.style;
    if (me.brand.primary_color) r.setProperty("--primary", me.brand.primary_color);
    if (me.brand.accent_color) r.setProperty("--accent", me.brand.accent_color);
  }, [me]);
  if (err) return <div className="p-10"><Loading error={err} retry={load} /></div>;
  if (!me) return <Loading />;
  return <AppProvider me={me} reloadMe={load}><Frame>{children}</Frame></AppProvider>;
}

function Frame({ children }: { children: React.ReactNode }) {
  const { me, can, branchId, setBranchId, lang, setLang, toast } = useApp();
  const path = usePathname(); const router = useRouter();
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => setNavOpen(false), [path]);
  const [online, setOnline] = useState(true); const [pending, setPending] = useState(0); const [alerts, setAlerts] = useState(0);
  const GROUPS = ["", "Selling", "Money", "Stock and kitchen", "Insights", "Manage"];
  const items = NAV.filter((n) => (n.module === "__platform" ? me.platform : can(n.module))).sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
  const refreshPending = useCallback(() => { queueCount().then(setPending).catch(() => {}); }, []);
  useEffect(() => {
    const sync = async () => { const r = await flush(); refreshPending(); if (r.sent) toast(`${r.sent} offline bill${r.sent > 1 ? "s" : ""} synced`); if (r.failed) toast(`${r.failed} offline bill${r.failed > 1 ? "s" : ""} need attention`, "err"); };
    const up = () => { setOnline(true); sync(); }, down = () => setOnline(false);
    setOnline(navigator.onLine); refreshPending(); sync();
    window.addEventListener("online", up); window.addEventListener("offline", down);
    const iv = setInterval(() => { refreshPending(); if (navigator.onLine) sync(); }, 20000);
    const hb = setInterval(() => { if (navigator.onLine) rpc("heartbeat").catch(() => {}); }, 60000);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); clearInterval(iv); clearInterval(hb); };
  }, [refreshPending, toast]);
  useEffect(() => { if (online) rpc<{ n: number }>("alerts.count").then((r) => setAlerts(r.n)).catch(() => {}); }, [path, online]);
  const brand = me.brand;
  const initials = me.name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const role = me.roles.map((r) => r.name).join(", ");
  async function signOut() { await fetch("/api/auth/logout", { method: "POST" }); router.replace("/login"); }
  const [wide, setWide] = useState(false); const [slim, setSlim] = useState(false);
  useEffect(() => { setSlim(localStorage.getItem("nav_slim") === "1"); }, []);
  const toggleNav = () => { if (wide) { const v = !slim; setSlim(v); localStorage.setItem("nav_slim", v ? "1" : "0"); } else setNavOpen(true); };
  useEffect(() => { const m = window.matchMedia("(min-width:1100px)"); const f = () => setWide(m.matches); f(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);
  // Tell the floor and the counter when the kitchen finishes or calls an order. It compares the "ready" list
  // each time, so an alert is shown once whether it arrives by live event or by the timed refresh.
  const ready = useRef<{ branch: string; keys: Set<string> } | null>(null);
  const watch = !!branchId && can("kds") && (can("floor") || can("pos")) && !path.startsWith("/kitchen");
  const checkReady = useCallback(async () => {
    if (!watch) { ready.current = null; return; }
    const list = await rpc<any[]>("kds.pass", { branchId }).catch(() => null);
    if (!list) return;
    const before = ready.current?.branch === branchId ? ready.current.keys : null;
    ready.current = { branch: branchId!, keys: new Set(list.map((k) => `${k.id}:${k.call_count ?? 0}`)) };
    const fresh = before ? list.filter((k) => !before.has(`${k.id}:${k.call_count ?? 0}`)) : [];
    if (!fresh.length) return;
    for (const k of fresh) {
      const label = k.table_name ? `Table ${k.table_name}` : k.token_no ? `Token ${k.token_no}` : "An order";
      toast(k.call_count ? `Kitchen is calling: ${label} is ready` : `${label} is ready in the kitchen`);
    }
    try { const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain(); o.connect(g); g.connect(c.destination); o.frequency.value = 660; g.gain.setValueAtTime(0.12, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.45); o.start(); o.stop(c.currentTime + 0.5); } catch { /* no sound allowed yet */ }
  }, [watch, branchId, toast]);
  useEffect(() => { checkReady(); }, [checkReady]);
  useEvents(["kot"], checkReady);
  const kiosk = path.startsWith("/kitchen");
  const TOP = ["/dashboard", "/pos", "/floor", "/orders", "/kitchen", "/delivery", "/inventory", "/reports"];
  const tabs = TOP.map((h) => items.find((n) => n.href === h)).filter(Boolean) as typeof items;
  const isOn = (h: string) => path === h || path.startsWith(h + "/");
  return (
    <div className={`min-h-screen bg-white ${slim ? "min-[1100px]:pl-[76px]" : "min-[1100px]:pl-[260px]"}`}>
      {navOpen && <div className="fixed inset-0 z-30 bg-black/35 min-[1100px]:hidden" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <aside data-slim={slim ? "1" : undefined} className={`side fixed inset-y-0 left-0 z-40 w-[260px] bg-white border-r border-line px-3 py-4 overflow-y-auto no-print transition-transform min-[1100px]:translate-x-0 ${navOpen ? "" : "-translate-x-full"}`} aria-label="Main">
        <div className="flex items-center gap-3 px-2 pb-4">
          <Image src={slim && wide ? "/brand/mark.png" : brand?.logo_url || "/brand/logo.png"} alt="" width={40} height={40} className="object-contain" />
          <div className="leading-tight side-text"><div className="font-bold text-[15px]">{brand?.app_name ?? "Restaurant"}</div><div className="text-[12px] text-ink3">{role}</div></div>
          {me.branches.length > 1 && <select aria-label="Branch" className="field !w-auto !py-1 !text-[12px] min-[1600px]:hidden" value={branchId} onChange={(e) => setBranchId(e.target.value)}>{me.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
          <span className="ml-auto min-[1100px]:hidden"><button className="btn !p-2" aria-label="Close menu" onClick={() => setNavOpen(false)}>x</button></span>
        </div>
        {items.map((n, i) => (
          <div key={n.href}>
            {n.group && items[i - 1]?.group !== n.group && <div className="nav-group side-text !text-ink3">{tr("group_" + n.group, lang)}</div>}
            <Link href={n.href} title={slim && wide ? tr(n.key, lang) : undefined} className="nav-item !text-ink2 hover:!bg-[#F1F4F2]" aria-current={isOn(n.href) ? "page" : undefined} tabIndex={navOpen || wide ? 0 : -1}><span className="nav-ico">{typeof n.icon === "string" ? <FigmaIcon name={n.icon} /> : <n.icon size={17} strokeWidth={1.8} />}</span><span className="ta side-text">{tr(n.key, lang)}</span></Link>
          </div>
        ))}
      </aside>
      <header className="sticky top-0 z-20 bg-white border-b border-line no-print">
        <div className="flex items-center gap-2 px-3 h-[60px]">
          <button className="btn !p-2 !border-0 !shadow-none" aria-label={wide ? (slim ? "Open the side menu" : "Close the side menu") : "Open menu"} aria-expanded={wide ? !slim : navOpen} title={wide ? (slim ? "Open the side menu" : "Close the side menu") : "Menu"} onClick={toggleNav}>{wide ? (slim ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />) : <MenuIcon size={20} />}</button>
          <Link href={tabs[0]?.href ?? "/"} className="flex items-center gap-2 mr-3 shrink-0 min-[1100px]:hidden"><Image src={brand?.logo_url || "/brand/logo.png"} alt="" width={34} height={34} className="object-contain" /><span className="font-display font-bold text-[18px] max-[560px]:hidden" style={{ color: "var(--primary)" }}>{brand?.app_name ?? "Restaurant"}</span></Link>
          <nav className="flex items-stretch h-[60px] overflow-x-auto flex-1 min-w-0 max-[640px]:hidden min-[1100px]:hidden" aria-label="Sections">
            {tabs.map((n) => <Link key={n.href} href={n.href} className="topnav" aria-current={isOn(n.href) ? "page" : undefined}>{tr(n.key, lang).toUpperCase()}</Link>)}
          </nav>
          <span className="flex-1 min-[641px]:max-[1099px]:hidden font-semibold text-[15px] truncate min-[1100px]:text-[18px] min-[1100px]:font-bold">{(() => { const c = items.find((n) => isOn(n.href)); return c ? tr(c.key, lang) : ""; })()}</span>
          {!online && <span className="badge" style={{ background: "var(--danger-soft)", color: "var(--danger)" }}><WifiOff size={13} /> Offline</span>}
          {pending > 0 && <button className="badge press" style={{ background: "var(--warning-soft)", color: "var(--warning)" }} onClick={async () => { const r = await flush(); setPending(await queueCount()); toast(r.sent ? `${r.sent} synced` : "Nothing synced yet"); }}><RefreshCw size={12} /> {pending}</button>}
          {me.branches.length > 0 && <select aria-label="Branch" className="field !w-auto !py-1.5 !text-[12.5px] font-bold max-[1599px]:hidden" value={branchId} onChange={(e) => setBranchId(e.target.value)}>{me.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}
          <select aria-label="Language" className="field !w-auto !py-1.5 !text-[12.5px] font-bold max-[560px]:hidden" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>{LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select>
          <Link href="/dashboard" className="btn !py-1.5 !px-3" aria-label={`${alerts} open alerts`}><Bell size={15} /> {alerts}</Link>
          <div className="w-9 h-9 rounded-full grid place-items-center text-[12px] font-bold text-white shrink-0" style={{ background: "var(--primary)" }} title={`${me.name}, ${role}`}>{initials}</div>
          <button className="btn !p-2" aria-label={tr("signout", lang)} onClick={signOut}><LogOut size={15} /></button>
        </div>
      </header>
      <main className={kiosk ? "p-4" : "px-5 pb-10 pt-4 max-w-[1680px] mx-auto"}>{children}</main>
    </div>
  );
}
