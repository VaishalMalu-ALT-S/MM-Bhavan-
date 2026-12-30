// Builds database/supabase_all.sql: every numbered migration in order, in one paste-and-run script.
// It also records each file in _migrations, so the app does not run them a second time.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const dir = path.resolve(import.meta.dirname, "../../database");
const files = readdirSync(dir).filter((f) => /^\d+.*\.sql$/.test(f)).sort();
let out = `-- MM Bhavan Restaurant ERP: the complete database in one script.
-- Generated from the numbered files by mm-bhavan-erp/scripts/bundle-sql.mjs. Do not edit by hand: change a numbered file, then run: npm run sql:bundle
-- Paste all of it into the Supabase SQL editor and press Run, once, on an empty database. Running it twice fails on the first object that already exists.
-- Afterwards run "npm run bootstrap" once (it needs PLATFORM_PASSWORD) to create the first platform sign-in.
create table if not exists _migrations(name text primary key, at timestamptz default now());
`;
for (const f of files) out += `\n-- ======================================================== ${f}\n${readFileSync(path.join(dir, f), "utf8").trimEnd()}\ninsert into _migrations(name) values ('${f}') on conflict do nothing;\n`;
writeFileSync(path.join(dir, "supabase_all.sql"), out);
console.log(`wrote database/supabase_all.sql from ${files.length} files`);
