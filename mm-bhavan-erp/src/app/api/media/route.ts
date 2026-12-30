// Picture upload. The browser shrinks the picture first; the server still checks type, size and signature.
import { NextRequest, NextResponse } from "next/server";
import { db, COOKIE } from "@/server/boot";
import { loadSession, levelFor, RANK } from "@/server/core";

const err = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status });
const sniff = (b: Buffer) => b.length > 12 && b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b.subarray(1, 4).toString() === "PNG" ? "image/png" : b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP" ? "image/webp" : null;

export async function POST(req: NextRequest) {
  const d = await db();
  const s = await loadSession(d, req.cookies.get(COOKIE)?.value);
  if (!s) return err(401, "signed_out", "Please sign in again");
  if (RANK[levelFor(s, "menu")] < RANK.E) return err(403, "forbidden", "Your role cannot change the menu");
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return err(400, "invalid", "Choose a picture first");
  if (buf.length > 2 * 1024 * 1024) return err(413, "too_big", "That picture is too large. Use one under 2 MB.");
  const mime = sniff(buf);
  if (!mime) return err(400, "invalid", "Use a JPG, PNG or WebP picture");
  const r = await d.query("insert into media(tenant_id,mime,bytes,data,by_user) values($1,$2,$3,$4,$5) returning id", [s.tenantId, mime, buf.length, buf, s.userId]);
  return NextResponse.json({ data: { url: `/api/media/${r[0].id}` } });
}
