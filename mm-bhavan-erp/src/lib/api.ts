"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  code: string; status: number;
  constructor(code: string, message: string, status: number) { super(message); this.code = code; this.status = status; }
}

/** Call a named server action. A 401 sends the person back to sign in. */
export async function rpc<T = any>(action: string, body: any = {}): Promise<T> {
  let res: Response;
  try { res = await fetch(`/api/rpc/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
  catch { throw new ApiError("network", "No connection to the server", 0); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && j?.error?.code === "signed_out" && typeof window !== "undefined" && !location.pathname.startsWith("/login")) location.href = "/login";
    throw new ApiError(j?.error?.code ?? "error", j?.error?.message ?? "Something went wrong", res.status);
  }
  return j.data as T;
}

/** Load data on mount and whenever deps change; reload() refreshes. */
export function useLoad<T = any>(action: string | null, body: any = {}, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!action);
  const seq = useRef(0);
  const bodyRef = useRef(body); bodyRef.current = body;
  const reload = useCallback(async () => {
    if (!action) return;
    const my = ++seq.current;
    try { const d = await rpc<T>(action, bodyRef.current); if (my === seq.current) { setData(d); setError(null); } }
    catch (e: any) { if (my === seq.current) setError(e.message); }
    finally { if (my === seq.current) setLoading(false); }
  }, [action]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setLoading(true); reload(); }, [action, reload, ...deps]);
  return { data, error, loading, reload, setData };
}

const REFRESH_MS = 8000;

/** Realtime: calls fn whenever the server publishes one of these event types for the signed-in branches.
 *  fn("refresh", {}) also runs every few seconds and when the screen is opened again, because live events
 *  do not cross server copies (as on Vercel). */
export function useEvents(types: string[], fn: (type: string, data: any) => void) {
  const f = useRef(fn); f.current = fn;
  const key = types.join(",");
  useEffect(() => {
    let es: EventSource | null = null; let dead = false;
    const open = () => {
      es = new EventSource("/api/events");
      for (const t of types) es.addEventListener(t, (e: MessageEvent) => f.current(t, JSON.parse(e.data || "{}")));
      es.onerror = () => { es?.close(); if (!dead) setTimeout(open, 3000); };
    };
    open();
    const tick = () => { if (document.visibilityState === "visible" && navigator.onLine) f.current("refresh", {}); };
    const iv = setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { dead = true; es?.close(); clearInterval(iv); document.removeEventListener("visibilitychange", tick); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export const inr = (n: number | null | undefined, digits = 0) => "\u20B9" + Number(n ?? 0).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits === 0 ? 2 : digits });
export const dt = (v: any) => v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
export const dd = (v: any) => v ? String(v).slice(0, 10) : "";
export const todayIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
