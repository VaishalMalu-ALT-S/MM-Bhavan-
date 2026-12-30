"use client";
// Offline billing queue (BR-POS-01, AC-POS-02). Bills made without a connection use numbers from a block the server
// reserved for this counter, wait in IndexedDB, and are flushed in order when the connection returns. Replay is idempotent
// on offlineId, so a retry never creates a duplicate bill.
import Dexie, { type Table } from "dexie";
import { rpc } from "@/lib/api";

export type Block = { key: string; blockId: string; counterId: string; fy: string; from: number; to: number; prefix: string; next: number };
export type Queued = { offlineId: string; blockId: string; seq: number; at: string; order: any; payments: any[]; billNo: string; state: "waiting" | "failed"; error?: string };
class Q extends Dexie {
  blocks!: Table<Block, string>; queue!: Table<Queued, string>; menu!: Table<{ key: string; data: any }, string>;
  constructor() { super("mm-erp-offline"); this.version(1).stores({ blocks: "key, counterId", queue: "offlineId, seq, state", menu: "key" }); }
}
let q: Q | null = null;
const dbx = () => (q ??= new Q());
export const queued = () => dbx().queue.orderBy("seq").toArray();
export const queueCount = () => dbx().queue.count();
export async function cacheMenu(branchId: string, data: any) { await dbx().menu.put({ key: branchId, data }); }
export async function cachedMenu(branchId: string) { return (await dbx().menu.get(branchId))?.data ?? null; }

/** Make sure a counter has a number block on this device. Call while online (the POS does this on load). */
export async function ensureBlock(counterId: string, low = 15) {
  const d = dbx(); const cur = await d.blocks.get(counterId);
  if (cur && cur.to - cur.next + 1 > low) return cur;
  if (!navigator.onLine) return cur ?? null;
  const b = await rpc("offline.reserve", { counterId });
  const nb: Block = { key: counterId, blockId: b.blockId, counterId, fy: b.fy, from: b.from, to: b.to, prefix: b.prefix, next: b.from };
  // an older block with numbers left stays usable until used up, so keep it queued behind the new one only if still needed
  if (cur && cur.next <= cur.to) await d.blocks.put({ ...cur, key: `${counterId}:${cur.blockId}` });
  await d.blocks.put(nb); return nb;
}
async function take(counterId: string): Promise<{ block: Block; seq: number } | null> {
  const d = dbx(); const all = (await d.blocks.where("counterId").equals(counterId).toArray()).filter((b) => b.next <= b.to).sort((a, b) => a.from - b.from);
  const b = all[0]; if (!b) return null; const seq = b.next; await d.blocks.put({ ...b, next: b.next + 1 }); return { block: b, seq };
}
export async function enqueueOffline(counterId: string, order: any, payments: any[]) {
  const t = await take(counterId);
  if (!t) throw new Error("This counter has no bill numbers left offline. Reconnect to reserve more.");
  const offlineId = `${counterId.slice(0, 8)}-${t.block.blockId.slice(0, 6)}-${t.seq}`;
  const billNo = `${t.block.prefix}/${t.block.fy}/${String(t.seq).padStart(5, "0")}`;
  await dbx().queue.put({ offlineId, blockId: t.block.blockId, seq: t.seq, at: new Date().toISOString(), order, payments, billNo, state: "waiting" });
  return { offlineId, billNo, seq: t.seq };
}
let flushing = false;
/** Send waiting bills in number order. Returns how many were accepted. */
export async function flush(): Promise<{ sent: number; failed: number }> {
  if (flushing || !navigator.onLine) return { sent: 0, failed: 0 };
  flushing = true; let sent = 0, failed = 0;
  try {
    const items = await dbx().queue.orderBy("seq").toArray();
    if (!items.length) return { sent, failed };
    const res: any[] = await rpc("offline.sync", { orders: items.map(({ offlineId, blockId, seq, at, order, payments }) => ({ offlineId, blockId, seq, at, order, payments })) });
    for (const r of res) {
      if (!r.error) { await dbx().queue.delete(r.offlineId); sent++; }
      else { await dbx().queue.update(r.offlineId, { state: "failed", error: r.error }); failed++; }
    }
  } catch { /* still offline; try again on the next signal */ } finally { flushing = false; }
  return { sent, failed };
}
export async function discard(offlineId: string) { await dbx().queue.delete(offlineId); }
