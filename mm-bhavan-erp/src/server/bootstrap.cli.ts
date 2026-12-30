// npm run bootstrap  (with DATABASE_URL set and PLATFORM_PASSWORD in the environment, never in a file)
import { getDb } from "./db.ts";
import { bootstrapPlatform } from "./seed.ts";
const pw = process.env.PLATFORM_PASSWORD ?? "";
if (!pw) { console.error("Set PLATFORM_PASSWORD in the environment first."); process.exit(1); }
console.log(await bootstrapPlatform(await getDb(), pw));
process.exit(0);
