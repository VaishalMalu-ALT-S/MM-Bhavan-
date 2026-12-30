// Guest messages: off by default, queued with the right words, never break the action, retry on failure.
import { test, before, afterEach } from "node:test";
import assert from "node:assert/strict";
import { testDb, type Db } from "./db.ts";
import { seed, SEED_LOGINS } from "./seed.ts";
import { signInPin, loadSession, type Session } from "./core.ts";
import * as wait from "./svc/waitlist.ts";
import * as seating from "./svc/seating.ts";
import * as msg from "./svc/notify.ts";

let db: Db; let B1: string, s: Session; let calls: { url: string; body: string; auth: string }[] = []; let fail = false;
const fakeFetch = (async (url: any, init: any) => { calls.push({ url: String(url), body: String(init.body), auth: String(init.headers.Authorization) }); return fail ? new Response(JSON.stringify({ message: "Invalid number" }), { status: 400 }) : new Response(JSON.stringify({ sid: "SM123" }), { status: 201 }); }) as typeof fetch;
const rows = () => db.query("select * from notifications order by created_at");

before(async () => {
  db = await testDb(); await seed(db);
  B1 = (await db.query("select id from branches where code='TN01'"))[0].id;
  s = (await loadSession(db, (await signInPin(db, { workspace: "mmbhavan", staffCode: "BM1", pin: (SEED_LOGINS.pin as any).BM1 })).token))!;
  msg.setFetch(fakeFetch);
  Object.assign(process.env, { NOTIFY_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "secret", TWILIO_FROM: "+15550001111", TWILIO_WHATSAPP_FROM: "+15550002222" });
  await seating.setRules(db, s, B1, { open_hour: 0, close_hour: 24 });
});
afterEach(() => { calls = []; fail = false; });

test("phone numbers are made international; bad ones are dropped", () => {
  assert.equal(msg.e164("98765 00001"), "+919876500001"); assert.equal(msg.e164("919876500001"), "+919876500001"); assert.equal(msg.e164("+14155550123"), "+14155550123");
  assert.equal(msg.e164("12345"), null); assert.equal(msg.e164(""), null);
});

test("nothing is sent while messaging is off", async () => {
  await wait.join(db, s, { branchId: B1, name: "Quiet", phone: "9876500001", guests: 2 });
  assert.equal(calls.length, 0); assert.equal((await rows()).length, 0);
});

test("SMS on: joining and being called send the right words to the right number", async () => {
  await seating.setRules(db, s, B1, { notify_channel: "sms" } as any);
  const a = await wait.join(db, s, { branchId: B1, name: "Meena", phone: "9876500002", guests: 4 });
  assert.equal(calls.length, 1); assert.match(calls[0].body, /To=%2B919876500002/); assert.match(calls[0].body, /From=%2B15550001111/); assert.match(decodeURIComponent(calls[0].body.replace(/\+/g, " ")), /Token #\d+/);
  assert.equal(calls[0].auth, "Basic " + Buffer.from("ACtest:secret").toString("base64"));
  await wait.notify(db, s, a.id);
  assert.equal(calls.length, 2); assert.match(decodeURIComponent(calls[1].body.replace(/\+/g, " ")), /your table is ready/);
  const r = await rows(); assert.deepEqual(r.map((x: any) => [x.template, x.status, x.provider_id]), [["wait_joined", "sent", "SM123"], ["wait_called", "sent", "SM123"]]);
  await wait.join(db, s, { branchId: B1, name: "No number", guests: 2 }); assert.equal(calls.length, 2, "a guest with no number gets no message");
});

test("WhatsApp uses the whatsapp sender and prefix; a failing provider never breaks seating or booking", async () => {
  await seating.setRules(db, s, B1, { notify_channel: "whatsapp" } as any);
  await wait.join(db, s, { branchId: B1, name: "Wa", phone: "9876500003", guests: 2 });
  assert.match(calls[0].body, /To=whatsapp%3A%2B919876500003/); assert.match(calls[0].body, /From=whatsapp%3A%2B15550002222/);
  fail = true;
  const b = await seating.reserve(db, s, { branchId: B1, name: "Bad", phone: "9876500004", guests: 2, at: new Date(Date.now() + 26 * 3600e3).toISOString() });
  assert.ok(b.id, "the booking is saved even when the message fails");
  const f = (await rows()).find((x: any) => x.template === "booking_ok")!; assert.equal(f.status, "failed"); assert.match(f.error, /Invalid number/);
  fail = false; const again = await msg.resend(db, s, f.id); assert.equal(again.status, "sent"); assert.equal(again.attempts, 2);
});

test("no keys means a clear message, not a crash", async () => {
  delete process.env.NOTIFY_PROVIDER;
  const a = await wait.join(db, s, { branchId: B1, name: "NoKeys", phone: "9876500005", guests: 2 }); assert.ok(a.id);
  const f = (await rows()).filter((x: any) => x.status === "failed").pop()!; assert.match(f.error, /not set up/);
  process.env.NOTIFY_PROVIDER = "twilio";
});
