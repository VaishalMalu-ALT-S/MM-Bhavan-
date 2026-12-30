import { testDb } from "./db.ts";
import { seed } from "./seed.ts";
const db = await testDb(); await seed(db);
console.log(await db.query("select float_total, 1.5::numeric as n, sum(float_total) s, count(*) c from shifts group by float_total"));
console.log(await db.query("select coalesce(sum(amount),0) v from payments"));
