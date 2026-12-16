/** Read-only diagnosis after the WebSocket migration command did not confirm completion. */
import { setDefaultResultOrder } from "node:dns";
import { sql } from "drizzle-orm";
import { db } from "../src/server/db.ts";
setDefaultResultOrder("ipv4first");
const originalFetch=globalThis.fetch;
globalThis.fetch=(input,init)=>originalFetch(input,{...init,signal:AbortSignal.timeout(20000)});
const result=await db.execute(sql`select to_regclass('public.conference_admins')::text as admins,to_regclass('public.conference_access_requests')::text as requests,to_regclass('public.conference_import_batches')::text as imports,(select max(created_at)::text from drizzle.__drizzle_migrations) as latest_migration`);
console.log(JSON.stringify(result.rows));
