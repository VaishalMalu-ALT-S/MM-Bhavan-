import { getDb } from "./db.ts";
import { seed } from "./seed.ts";
const db = await getDb();
console.log(await seed(db));
process.exit(0);
