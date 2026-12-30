import { NextRequest } from "next/server";
import { db } from "@/server/boot";

// Picture ids are random and unguessable, and hold no personal data, so they can be cached for a year.
export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const r = (await (await db()).query("select mime, data from media where id=$1", [id]))[0];
  if (!r) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(r.data), { headers: { "Content-Type": r.mime, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}
