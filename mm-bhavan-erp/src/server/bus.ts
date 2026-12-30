// In-process event bus for realtime screens (KDS, floor, orders). On a multi-instance deployment swap the
// publish side for Supabase Realtime or Postgres LISTEN/NOTIFY; subscribers (the SSE route) stay the same.
type Fn = (e: BusEvent) => void;
export type BusEvent = { tenantId: string; branchId: string | null; type: string; data?: any; at: number };
const g = globalThis as any;
const subs: Set<Fn> = (g.__mmsubs ??= new Set());
export const publish = (e: Omit<BusEvent, "at">) => { const ev = { ...e, at: Date.now() }; for (const f of subs) { try { f(ev); } catch {} } };
export const subscribe = (f: Fn) => { subs.add(f); return () => subs.delete(f); };
