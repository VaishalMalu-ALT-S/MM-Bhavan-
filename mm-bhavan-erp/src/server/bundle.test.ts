// The one-paste Supabase script must build the same database as the numbered files, and the app must not re-run it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const dir = path.resolve(import.meta.dirname, "../../../database");

test("supabase_all.sql runs on an empty database, covers every numbered file and locks the tables", async () => {
  const bundle = readFileSync(path.join(dir, "supabase_all.sql"), "utf8");
  const files = readdirSync(dir).filter((f) => /^\d+.*\.sql$/.test(f)).sort();
  for (const f of files) assert.ok(bundle.includes(`-- ${"=".repeat(8)}`) && bundle.includes(f), `bundle is missing ${f}. Run: npm run sql:bundle`);
  const pg = new PGlite("memory://");
  await pg.exec(bundle);
  const done = (await pg.query<{ name: string }>("select name from _migrations order by name")).rows.map((r) => r.name);
  assert.deepEqual(done, files);
  const open = (await pg.query<{ n: number }>("select count(*)::int n from pg_tables where schemaname='public' and not rowsecurity and tablename <> '_migrations'")).rows[0].n;
  assert.equal(open, 0, "every table should have row level security on");
  const kots = (await pg.query("select column_name from information_schema.columns where table_name='kots' and column_name='taken_by'")).rows.length;
  assert.equal(kots, 1);
  await pg.close();
});
