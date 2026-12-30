"use client";
import { Minus, Plus } from "lucide-react";
import { inr } from "@/lib/api";

export const DENOMS = [500, 200, 100, 50, 20, 10, 5, 2, 1];
export const denomTotal = (c: Record<string, number>) => Object.entries(c).reduce((t, [k, v]) => t + Number(k) * (v || 0), 0);

/** One-tap note and coin counter with 48px targets (shift open, close, drops). */
export function DenomCounter({ value, onChange }: { value: Record<string, number>; onChange: (v: Record<string, number>) => void }) {
  const set = (d: number, n: number) => onChange({ ...value, [d]: Math.max(0, Math.min(100000, n)) });
  return (
    <div>
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(230px,1fr))" }}>
        {DENOMS.map((d) => <div key={d} className="flex items-center gap-2 rounded-2xl border border-line p-2 bg-surface">
          <div className="w-16 font-extrabold text-[17px] num pl-1">{inr(d)}</div>
          <button type="button" className="btn !p-0 w-12 h-12 justify-center press" aria-label={`Remove one ${d} rupee`} onClick={() => set(d, (value[d] ?? 0) - 1)}><Minus size={16} /></button>
          <input className="field !w-16 text-center !font-extrabold num !px-1 touch" inputMode="numeric" aria-label={`Count of ${d} rupee`} value={value[d] ?? ""} placeholder="0" onChange={(e) => set(d, parseInt(e.target.value.replace(/\D/g, "") || "0", 10))} />
          <button type="button" className="btn !p-0 w-12 h-12 justify-center press" aria-label={`Add one ${d} rupee`} onClick={() => set(d, (value[d] ?? 0) + 1)}><Plus size={16} /></button>
        </div>)}
      </div>
      <div className="flex items-center mt-3 px-1"><span className="t-small flex-1">Total counted</span><span className="t-metric num">{inr(denomTotal(value), 2)}</span></div>
    </div>
  );
}
