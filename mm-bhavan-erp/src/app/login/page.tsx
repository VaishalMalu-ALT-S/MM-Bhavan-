"use client";
import Image from "next/image";
import { useEffect, useState } from "react";
import { Delete, ArrowRight, ShieldCheck, Building2, UserRound, Check } from "lucide-react";

export default function Login() {
  const [mode, setMode] = useState<"pin" | "password">("pin");
  const [workspace, setWorkspace] = useState(""); const [who, setWho] = useState(""); const [pin, setPin] = useState(""); const [password, setPassword] = useState(""); const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { setWorkspace(localStorage.getItem("mm_ws") ?? process.env.NEXT_PUBLIC_DEFAULT_WORKSPACE ?? ""); setWho(localStorage.getItem("mm_who") ?? ""); }, []);
  // Digits typed on a keyboard go into the PIN when no text box has focus.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (mode !== "pin" || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (/^\d$/.test(e.key)) setPin((p) => (p + e.key).slice(0, 6)); else if (e.key === "Backspace") setPin((p) => p.slice(0, -1));
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [mode]);

  async function go(over?: { pin?: string }) {
    setErr("");
    if (!workspace.trim()) return setErr("Enter your restaurant code");
    if (!who.trim()) return setErr(mode === "pin" ? "Enter your staff code" : "Enter your staff code or email");
    const p = over?.pin ?? pin;
    if (mode === "pin" && !/^\d{4,6}$/.test(p)) return setErr("PIN is 4 to 6 digits");
    if (mode === "password" && password.length < 8) return setErr("Enter your password");
    if (needCode && !/^\d{6}$/.test(code)) return setErr("Enter the 6 digit code");
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(mode === "pin" ? { mode, workspace: workspace.trim().toLowerCase(), staffCode: who.trim(), pin: p } : { mode, workspace: workspace.trim().toLowerCase(), who: who.trim(), password, code: needCode ? code : undefined }) });
      const j = await res.json();
      if (!res.ok) {
        if (j.error?.code === "otp_required") { setNeedCode(true); setErr(""); return; }
        setPin(""); return setErr(j.error?.message ?? "Could not sign in");
      }
      localStorage.setItem("mm_ws", workspace.trim().toLowerCase()); localStorage.setItem("mm_who", who.trim());
      const next = new URLSearchParams(location.search).get("next");
      location.href = next && next.startsWith("/") ? next : mode === "pin" ? "/pos" : "/dashboard";
    } catch { setErr("No connection to the server. Check the network and try again."); }
    finally { setBusy(false); }
  }
  const key = (d: string) => { if (busy) return; const n = (pin + d).slice(0, 6); setPin(n); };

  return (
    <div className="min-h-screen grid place-items-center p-4 sm:p-8 bg-cover bg-center" style={{ backgroundImage: "linear-gradient(rgba(250,248,243,.88), rgba(250,248,243,.92)), url(/images/dining.jpg)" }}>
      <div className="w-full max-w-[1000px] grid md:grid-cols-[1.05fr_1fr] rounded-[28px] overflow-hidden bg-surface shadow-[0_40px_80px_-30px_rgba(6,47,35,.55)] ring-1 ring-[#C9A24A]/50 rise">
        <form onSubmit={(e) => { e.preventDefault(); go(); }} className="p-8 sm:p-11" noValidate>
          <div className="flex items-center gap-3 mb-7"><Image src="/brand/logo.png" alt="" width={44} height={44} className="rounded-lg" /><span className="font-bold text-[19px]">MM Bhavan</span></div>
          <h1 className="t-h1 !text-[34px]">Welcome back</h1>
          <p className="text-[14px] text-ink2 mt-1.5 mb-6">Sign in to start your shift.</p>
          <div className="flex gap-2 mb-5" role="tablist">
            <button type="button" role="tab" aria-selected={mode === "pin"} className={`chip ${mode === "pin" ? "on" : ""}`} onClick={() => { setMode("pin"); setErr(""); setNeedCode(false); }}>At the counter</button>
            <button type="button" role="tab" aria-selected={mode === "password"} className={`chip ${mode === "password" ? "on" : ""}`} onClick={() => { setMode("password"); setErr(""); }}>In the office</button>
          </div>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div><label className="lbl" htmlFor="ws">Restaurant code</label><div className="relative"><Building2 size={15} className="absolute left-3 top-4 text-ink3" /><input id="ws" className="field !pl-9 !bg-[#F4F3EE] !border-transparent" value={workspace} onChange={(e) => setWorkspace(e.target.value)} autoCapitalize="none" autoComplete="organization" placeholder="Your restaurant" /></div></div>
            <div><label className="lbl" htmlFor="who">{mode === "pin" ? "Your staff code" : "Staff code or email"}</label><div className="relative"><UserRound size={15} className="absolute left-3 top-4 text-ink3" /><input id="who" className="field !pl-9 !bg-[#F4F3EE] !border-transparent" value={who} onChange={(e) => setWho(e.target.value)} autoCapitalize="characters" autoComplete="username" placeholder="For example BM1" /></div></div>
          </div>
          {mode === "pin" ? <>
            <label className="lbl">Your PIN <span className="font-normal text-ink3">(4 to 6 digits)</span></label>
            <div className="flex items-center gap-2.5 mb-3 px-1" aria-label={`${pin.length} digits entered`}>{Array.from({ length: Math.max(4, pin.length) }, (_, i) => i).map((i) => <span key={i} className="w-3.5 h-3.5 rounded-full transition-colors" style={{ background: i < pin.length ? "var(--primary)" : "#DDD8C8" }} />)}</div>
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => <button type="button" key={d} className="press h-12 rounded-xl bg-[#F4F3EE] hover:bg-[#ECE9DE] text-[19px] font-semibold num" onClick={() => key(d)}>{d}</button>)}
              <button type="button" className="press h-12 rounded-xl bg-[#F4F3EE] hover:bg-[#ECE9DE] text-[14px] font-semibold" onClick={() => setPin("")}>Clear</button>
              <button type="button" className="press h-12 rounded-xl bg-[#F4F3EE] hover:bg-[#ECE9DE] text-[19px] font-semibold num" onClick={() => key("0")}>0</button>
              <button type="button" className="press h-12 rounded-xl bg-[#F4F3EE] hover:bg-[#ECE9DE] grid place-items-center" onClick={() => setPin(pin.slice(0, -1))} aria-label="Delete last digit"><Delete size={18} /></button>
            </div></> : <>
            <label className="lbl" htmlFor="pw">Password</label>
            <input id="pw" type="password" className="field mb-3 !bg-[#F4F3EE] !border-transparent" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            {needCode && <><label className="lbl" htmlFor="otp">6 digit code from your authenticator app</label><input id="otp" className="field mb-2 num !bg-[#F4F3EE] !border-transparent" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus autoComplete="one-time-code" /></>}
            {!needCode && <p className="text-[12.5px] text-ink2 flex items-center gap-1.5 mb-2"><ShieldCheck size={14} /> Some accounts are asked for a 6 digit code next.</p>}</>}
          {err && <p role="alert" className="text-[13.5px] font-semibold mt-3" style={{ color: "var(--danger)" }}>{err}</p>}
          <button className="btn btn-primary w-full justify-center !min-h-[50px] mt-5 !text-[15px]" disabled={busy}>{busy ? "Please wait" : "Sign in"} <ArrowRight size={16} /></button>
          <p className="text-[12.5px] text-ink2 text-center mt-4">Forgot your PIN? Ask your manager to reset it.</p>
        </form>
        <div className="hidden md:block relative min-h-[560px] bg-cover bg-center" style={{ backgroundImage: "url(/images/login.jpg)" }}>
          <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(0,0,0,0) 35%, rgba(5,46,34,.92))" }} />
          <div className="absolute left-8 right-8 bottom-8 text-white">
            <div className="t-display !text-[30px] !text-white">Run every counter from <span className="hl-chip">one screen</span></div>
            <div className="text-[13.5px] text-white/80 mt-3">Pure vegetarian since 1987</div>
          </div>
        </div>
      </div>
    </div>
  );
}
