// Binds this browser to a registered device (counter, KDS, captain tablet) with a long-lived httpOnly cookie.
// Only a signed-in user with branch edit rights can bind, and the token must belong to a device of their own workspace.
import { NextRequest, NextResponse } from "next/server";
import { db, COOKIE, DEVICE_COOKIE } from "@/server/boot";
import { loadSession, readToken, levelFor, RANK } from "@/server/core";

export async function POST(req: NextRequest) {
  const d = await db();
  const s = await loadSession(d, req.cookies.get(COOKIE)?.value);
  if (!s) return NextResponse.json({ error: { code: "signed_out", message: "Please sign in again" } }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  if (b.unbind) { const res = NextResponse.json({ data: { ok: true } }); res.cookies.delete(DEVICE_COOKIE); return res; }
  const t = readToken<{ d: string }>(String(b.token ?? ""));
  if (!t?.d) return NextResponse.json({ error: { code: "bad_token", message: "That device code is not valid" } }, { status: 400 });
  const dev = (await d.query("select id, name, branch_id, active from devices where id=$1 and tenant_id=$2", [t.d, s.tenantId]))[0];
  if (!dev) return NextResponse.json({ error: { code: "not_found", message: "Device not found" } }, { status: 404 });
  if (RANK[levelFor(s, "branch", dev.branch_id)] < RANK.E) return NextResponse.json({ error: { code: "forbidden", message: "Your role cannot register devices here" } }, { status: 403 });
  if (!dev.active) return NextResponse.json({ error: { code: "disabled", message: "This device is disabled" } }, { status: 409 });
  const res = NextResponse.json({ data: { ok: true, name: dev.name } });
  res.cookies.set(DEVICE_COOKIE, String(b.token), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 3650 * 86400 });
  return res;
}
