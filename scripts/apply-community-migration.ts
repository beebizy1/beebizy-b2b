import assert from 'node:assert/strict';
import {sql} from 'drizzle-orm';
import {readMigrationFiles} from 'drizzle-orm/migrator';
import {db} from '../src/server/db.ts';
import {installQaNeonDns} from './qa-neon-network.ts';

const close=installQaNeonDns();
try {
  const migrations=readMigrationFiles({migrationsFolder:'./drizzle'});
  const migration=migrations.at(-1)!;
  assert.ok(migration.sql[0].includes('CREATE TABLE "conference_people"'));
  const state=await db.execute<{latest:string;hash:string}>(sql`select created_at::text as latest,hash from drizzle.__drizzle_migrations order by created_at desc limit 1`);
  if(state.rows[0].hash===migration.hash){console.log('Community migration already applied.');}
  else{
    assert.equal(Number(state.rows[0].latest),migrations.at(-2)!.folderMillis);
    assert.equal(state.rows[0].hash,migrations.at(-2)!.hash);
    const operations=[db.execute(sql`select pg_advisory_xact_lock(hashtextextended('beebizy-schema-migrations',0))`),
      db.execute(sql`select 1/(case when (select max(created_at) from drizzle.__drizzle_migrations)=${state.rows[0].latest}::bigint then 1 else 0 end)`),
      ...migration.sql.map(statement=>db.execute(sql.raw(statement))),
      db.execute(sql`insert into drizzle.__drizzle_migrations(hash,created_at) values(${migration.hash},${migration.folderMillis})`)];
    await db.batch(operations as [typeof operations[number],...typeof operations]);
    console.log('Applied additive conference community tables.');
  }
}finally{await close();}
