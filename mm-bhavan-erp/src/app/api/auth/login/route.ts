import { NextRequest, NextResponse } from "next/server";
import { db, COOKIE, DEVICE_COOKIE } from "@/server/boot";
import { signInPin, signInPassword, AppError } from "@/server/core";

export async function POST(req: NextRequest) {
  try {
    const b = await req.json();
    const d = await db();
    const ses = b.mode === "password"
      ? await signInPassword(d, { workspace: String(b.workspace ?? ""), who: String(b.who ?? ""), password: String(b.password ?? ""), code: b.code })
      : await signInPin(d, { workspace: String(b.workspace ?? ""), staffCode: String(b.staffCode ?? ""), pin: String(b.pin ?? ""), deviceToken: req.cookies.get(DEVICE_COOKIE)?.value });
    const res = NextResponse.json({ data: { ok: true } });
    res.cookies.set(COOKIE, ses.token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 12 * 3600 });
    return res;
  } catch (e: any) {
    if (e instanceof AppError) return NextResponse.json({ error: { code: e.code, message: e.message } }, { status: e.status });
    console.error("[login]", e);
    return NextResponse.json({ error: { code: "server_error", message: "Could not sign in right now" } }, { status: 500 });
  }
}
