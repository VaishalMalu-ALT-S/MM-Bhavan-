// Guest messages by SMS or WhatsApp. Never blocks or breaks the action that triggered it.
import type { Db } from "../db.ts";
import { require as perm, type Session } from "../core.ts";
import { q1 } from "./common.ts";

type Fetch = typeof fetch;
let fetcher: Fetch = (...a) => fetch(...a);
/** Tests replace the network call. */
export function setFetch(f: Fetch | null) { fetcher = f ?? ((...a) => fetch(...a)); }

export const TEMPLATES: Record<string, (v: Record<string, any>) => string> = {
  wait_joined: (v) => `${v.restaurant}: Hi ${v.name}, you are on the waiting list. Token #${v.no}, ${v.guests} guest${v.guests === 1 ? "" : "s"}.${v.wait ? ` Estimated wait about ${v.wait} min.` : " A table is ready now."}`,
  wait_called: (v) => `${v.restaurant}: ${v.name}, your table is ready. Token #${v.no}. Please come to the counter within ${v.hold} minutes, we are holding it for you.`,
  wait_released: (v) => `${v.restaurant}: ${v.name}, we could not hold your table any longer. Token #${v.no} has been released. You are welcome to join the waiting list again.`,
  order_ready: (v) => `${v.restaurant}: ${v.name}, your order ${v.token ? "(token #" + v.token + ") " : ""}is ready. Please collect it at the counter.`,
  booking_ok: (v) => `${v.restaurant}: Booking confirmed for ${v.name}, ${v.guests} guest${v.guests === 1 ? "" : "s"}, ${v.when}. Table ${v.tables}. We keep it for ${v.grace} minutes after the time.`,
  booking_cancelled: (v) => `${v.restaurant}: Your booking for ${v.when} has been cancelled. We hope to see you soon.`,
};

/** A mobile number in international form. Indian 10 digit numbers get +91. */
export function e164(raw: string): string | null {
  const d = String(raw ?? "").replace(/[^\d+]/g, "");
  if (/^[6-9]\d{9}$/.test(d)) return "+91" + d;
  if (/^91[6-9]\d{9}$/.test(d)) return "+" + d;
  if (/^\+\d{10,14}$/.test(d)) return d;
  return null;
}

async function deliver(channel: "sms" | "whatsapp", to: string, body: string): Promise<{ id?: string }> {
  const p = process.env.NOTIFY_PROVIDER ?? "";
  if (p === "log") return { id: "log-" + Date.now() };
  if (p !== "twilio") throw new Error("Messaging is not set up. Add the provider keys to the server settings.");
  const sid = process.env.TWILIO_ACCOUNT_SID, tok = process.env.TWILIO_AUTH_TOKEN, from = channel === "whatsapp" ? process.env.TWILIO_WHATSAPP_FROM : process.env.TWILIO_FROM;
  if (!sid || !tok || !from) throw new Error(`The ${channel === "whatsapp" ? "WhatsApp" : "SMS"} sender is not set up`);
  const wa = (n: string) => (channel === "whatsapp" ? "whatsapp:" + n.replace(/^whatsapp:/, "") : n);
  const r = await fetcher(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST", headers: { Authorization: "Basic " + Buffer.from(`${sid}:${tok}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ From: wa(from), To: wa(to), Body: body }).toString(), signal: AbortSignal.timeout(8000),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(String(j.message ?? `The provider refused the message (${r.status})`).slice(0, 300));
  return { id: j.sid };
}

async function attempt(db: Db, n: any) {
  try {
    const r = await deliver(n.channel, n.to_phone, n.body);
    await db.query("update notifications set status='sent', attempts=attempts+1, sent_at=now(), error=null, provider_id=$2 where id=$1", [n.id, r.id ?? null]);
  } catch (e: any) {
    await db.query("update notifications set status='failed', attempts=attempts+1, error=$2 where id=$1", [n.id, String(e.message ?? e).slice(0, 300)]);
  }
}

/** Queues a message if the branch has messaging on and the guest left a valid number. Returns the row, or null when nothing was sent. */
export async function send(db: Db, a: { tenantId: string; branchId: string; phone?: string | null; template: keyof typeof TEMPLATES; vars: Record<string, any>; ref?: string }) {
  try {
    const to = a.phone ? e164(a.phone) : null; if (!to) return null;
    const rules = await q1(db, "select notify_channel from floor_rules where branch_id=$1", [a.branchId]);
    const channel = rules?.notify_channel; if (channel !== "sms" && channel !== "whatsapp") return null;
    const b = await q1(db, "select name from branches where id=$1", [a.branchId]);
    const body = TEMPLATES[a.template]({ restaurant: b?.name ?? "Restaurant", ...a.vars });
    const row = (await db.query("insert into notifications(tenant_id,branch_id,channel,to_phone,template,body,ref) values($1,$2,$3,$4,$5,$6,$7) returning *", [a.tenantId, a.branchId, channel, to, a.template, body, a.ref ?? null]))[0];
    await attempt(db, row);
    return q1(db, "select * from notifications where id=$1", [row.id]);
  } catch { return null; }   // a message problem must never undo seating or booking
}

/** Tries failed messages again, at most three times each, and only while they are still fresh. */
export async function retry(db: Db, branchId: string) {
  const rows = await db.query("select * from notifications where branch_id=$1 and status='failed' and attempts < 3 and created_at > now() - interval '30 minutes' and (sent_at is null) order by created_at limit 10", [branchId]);
  for (const n of rows) await attempt(db, n);
  return rows.length;
}
export async function list(db: Db, s: Session, branchId: string) {
  perm(s, "floor", "V", branchId);
  return db.query("select id, channel, to_phone, template, body, status, attempts, error, created_at from notifications where branch_id=$1 and tenant_id=$2 order by created_at desc limit 30", [branchId, s.tenantId]);
}
export async function resend(db: Db, s: Session, id: string) {
  const n = await q1(db, "select * from notifications where id=$1 and tenant_id=$2", [id, s.tenantId]); if (!n) throw new Error("Message not found");
  perm(s, "floor", "E", n.branch_id);
  if (n.status === "sent") return n;
  await attempt(db, n); return q1(db, "select * from notifications where id=$1", [id]);
}
