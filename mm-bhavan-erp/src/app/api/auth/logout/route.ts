import { NextRequest, NextResponse } from "next/server";
import { db, COOKIE } from "@/server/boot";
import { loadSession, signOut } from "@/server/core";
export async function POST(req: NextRequest) {
  const d = await db();
  const s = await loadSession(d, req.cookies.get(COOKIE)?.value);
  if (s) await signOut(d, s);
  const res = NextResponse.json({ data: { ok: true } });
  res.cookies.delete(COOKIE);
  return res;
}
