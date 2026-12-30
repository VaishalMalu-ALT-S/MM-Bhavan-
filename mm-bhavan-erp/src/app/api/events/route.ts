// Server-sent events for realtime screens. Each client only receives events for its own tenant and branches.
import { NextRequest } from "next/server";
import { db, COOKIE } from "@/server/boot";
import { loadSession } from "@/server/core";
import { subscribe } from "@/server/bus";
export async function GET(req: NextRequest) {
  const s = await loadSession(await db(), req.cookies.get(COOKIE)?.value);
  if (!s) return new Response("signed out", { status: 401 });
  const enc = new TextEncoder();
  let off = () => {}; let beat: any;
  const stream = new ReadableStream({
    start(c) {
      const send = (x: string) => { try { c.enqueue(enc.encode(x)); } catch {} };
      send("retry: 2000\n\n");
      off = subscribe((e) => { if (e.tenantId === s.tenantId && (!e.branchId || s.branchIds.includes(e.branchId))) send(`event: ${e.type}\ndata: ${JSON.stringify({ branchId: e.branchId, ...e.data })}\n\n`); });
      beat = setInterval(() => send(": ping\n\n"), 20000);
      req.signal.addEventListener("abort", () => { off(); clearInterval(beat); try { c.close(); } catch {} });
    },
    cancel() { off(); clearInterval(beat); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", Connection: "keep-alive" } });
}
