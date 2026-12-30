import { NextRequest, NextResponse } from "next/server";
import { db, COOKIE } from "@/server/boot";
import { loadSession, AppError } from "@/server/core";
import { actions } from "@/server/rpc";


export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  const h = actions[action];
  if (!h) return NextResponse.json({ error: { code: "unknown_action", message: "Unknown action" } }, { status: 404 });
  try {
    const d = await db();
    const s = await loadSession(d, req.cookies.get(COOKIE)?.value);
    if (!s) return NextResponse.json({ error: { code: "signed_out", message: "Please sign in again" } }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const data = await h(d, s, body ?? {});
    return NextResponse.json({ data: data ?? null });
  } catch (e: any) {
    if (e instanceof AppError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status });
    console.error(`[rpc ${action}]`, e);
    return NextResponse.json({ error: { code: "server_error", message: "Something went wrong on our side. Nothing was saved." } }, { status: 500 });
  }
}
