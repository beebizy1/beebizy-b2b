/** Apply the single reviewed additive migration atomically over Neon's HTTPS driver. */
import assert from "node:assert/strict";
import { setDefaultResultOrder } from "node:dns";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { db } from "../src/server/db.ts";
setDefaultResultOrder("ipv4first");
const originalFetch=globalThis.fetch;
globalThis.fetch=(input,init)=>originalFetch(input,{...init,signal:AbortSignal.timeout(30000)});
const journal=JSON.parse(await readFile('drizzle/meta/_journal.json','utf8'));
assert.equal(journal.entries.at(-1).tag,'0109_conference_admin_workspace');
const [state]=(await db.execute<{latest:string;admins:string|null;requests:string|null;imports:string|null}>(sql`select (select max(created_at)::text from drizzle.__drizzle_migrations) as latest,to_regclass('public.conference_admins')::text as admins,to_regclass('public.conference_access_requests')::text as requests,to_regclass('public.conference_import_batches')::text as imports`)).rows;
const migrations=readMigrationFiles({migrationsFolder:'./drizzle'}),pending=migrations.filter(migration=>migration.folderMillis>Number(state.latest));
if(!pending.length){assert.ok(state.admins&&state.requests&&state.imports);console.log('The conference admin migration is already applied.');}
else {
  assert.equal(pending.length,1);assert.equal(pending[0].folderMillis,journal.entries.at(-1).when);
  assert.ok(!state.admins&&!state.requests&&!state.imports,'Unexpected partial schema. Inspect it before applying anything.');
  const migration=pending[0];
  const operations=[db.execute(sql`select pg_advisory_xact_lock(hashtextextended('beebizy-schema-migrations',0))`),db.execute(sql`select 1/(case when (select max(created_at) from drizzle.__drizzle_migrations)=${state.latest}::bigint then 1 else 0 end)`),...migration.sql.map(statement=>db.execute(sql.raw(statement))),db.execute(sql`insert into drizzle.__drizzle_migrations(hash,created_at) values(${migration.hash},${migration.folderMillis})`)];
  await db.batch(operations as [typeof operations[number],...typeof operations]);
  console.log('Applied 0109 atomically: three empty admin tables, constraints and indexes. Existing customer rows unchanged.');
}
