// One SQL interface, two drivers: PGlite (embedded Postgres, zero setup) or node-postgres when DATABASE_URL is set
// (Supabase Postgres). The SQL files in /database run unchanged on both.
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import path from "node:path";

export type Row = Record<string, any>;
export interface Db {
  query<T = Row>(sql: string, params?: any[]): Promise<T[]>;
  tx<R>(fn: (q: Db) => Promise<R>): Promise<R>;
  exec(sql: string): Promise<void>;
}

const g = globalThis as any;
const root = process.env.ERP_ROOT || process.cwd();
const migDir = path.resolve(root, "..", "database");

function fixRow(r: Row): Row {
  return r;
}

async function makePglite(dir: string | undefined): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const parsers = { 1700: (v: string) => parseFloat(v), 20: (v: string) => Number(v) };   // numeric and int8 as JS numbers
  const pg = new PGlite(dir);
  await pg.waitReady;
  const wrap = (c: any, inTx = false): Db => ({
    async query(sql, params) { return (await c.query(sql, params ?? [], { parsers })).rows.map(fixRow) as any; },
    async exec(sql) { await c.exec(sql); },
    // a transaction opened inside a transaction joins it, so service functions can call each other freely
    async tx(fn) { return inTx ? fn(wrap(c, true)) : c.transaction((t: any) => fn(wrap(t, true))); },
  });
  return wrap(pg);
}

async function makePg(url: string): Promise<Db> {
  const pgmod: any = await import("pg");
  const pg = pgmod.default ?? pgmod;
  pg.types.setTypeParser(1700, (v: string) => parseFloat(v));
  pg.types.setTypeParser(20, (v: string) => Number(v));
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const wrap = (c: any, isClient: boolean): Db => ({
    async query(sql, params) { return (await c.query(sql, params ?? [])).rows; },
    async exec(sql) { await c.query(sql); },
    async tx(fn) {
      if (isClient) return fn(wrap(c, true));
      const cl = await c.connect();
      try { await cl.query("begin"); const r = await fn(wrap(cl, true)); await cl.query("commit"); return r; }
      catch (e) { await cl.query("rollback"); throw e; } finally { cl.release(); }
    },
  });
  return wrap(pool, false);
}

export async function migrate(db: Db) {
  await db.exec("create table if not exists _migrations(name text primary key, at timestamptz default now())");
  const files = readdirSync(migDir).filter((f) => /^\d+.*\.sql$/.test(f)).sort();
  for (const f of files) {
    const done = await db.query("select 1 from _migrations where name=$1", [f]);
    if (done.length) continue;
    await db.exec(readFileSync(path.join(migDir, f), "utf8"));
    await db.query("insert into _migrations(name) values($1)", [f]);
  }
}

export async function getDb(): Promise<Db> {
  if (!g.__mmdb) {
    g.__mmdb = (async () => {
      const url = process.env.DATABASE_URL;
      let db: Db;
      if (url) db = await makePg(url);
      else {
        if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. Add it in Vercel > Settings > Environment Variables, then redeploy.");
        const dir = process.env.PGLITE_DIR ?? path.resolve(root, ".data", "pg");
        if (dir !== "memory://") mkdirSync(dir, { recursive: true });
        db = await makePglite(dir === "memory://" ? undefined : dir);
      }
      await migrate(db);
      return db;
    })();
  }
  return g.__mmdb;
}

/** In-memory database for tests. */
export async function testDb(): Promise<Db> {
  const db = await makePglite(undefined);
  await migrate(db);
  return db;
}
