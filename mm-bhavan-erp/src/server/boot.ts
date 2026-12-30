// One shared database per server process; an empty local database is seeded on first use.
import { getDb, type Db } from "./db.ts";
const g = globalThis as any;
export function db(): Promise<Db> {
  return (g.__mmboot ??= (async () => {
    const d = await getDb();
    const n = (await d.query("select count(*)::int n from tenants"))[0].n;
    if (!n && process.env.ERP_NO_SEED !== "1") { const { seed } = await import("./seed.ts"); await seed(d); }
    return d;
  })());
}
export const COOKIE = "mm_session";
export const DEVICE_COOKIE = "mm_device";
