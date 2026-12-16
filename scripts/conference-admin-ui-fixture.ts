import { installQaNeonDns } from './qa-neon-network.ts';
/** User-approved, disposable UI fixture. Uses the operator's existing owner seat only. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setDefaultResultOrder } from 'node:dns';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../src/server/db.ts';
import * as s from '../src/server/schema.ts';
import { createConference, publishConference } from '../src/server/conferenceWorkflow.ts';
import { blankConferenceSetup, newSetupSession } from '../src/data/conferenceSetup.ts';
import type { RequestContext } from '../src/server/auth.ts';

setDefaultResultOrder('ipv4first');
const closeQaNetwork=installQaNeonDns();
const originalFetch=globalThis.fetch;
globalThis.fetch=(input,init)=>originalFetch(input,{...init,signal:AbortSignal.timeout(30000)});
const file='/private/tmp/beebizy-conference-admin-ui-fixture.json';
if(process.argv[2]==='prepare'){
  const [source]=await db.select().from(s.events).where(eq(s.events.id,'evt_conference_dec35f82-ba0f-4605-94ed-d0518bb4ede2')).limit(1);
  assert.ok(source && ['Forward Summit (Demo)','PCC Future of Work Conference'].includes(source.title));
  const [seat]=await db.select().from(s.workspaceMembers).where(and(eq(s.workspaceMembers.workspaceId,source.workspaceId),eq(s.workspaceMembers.email,'tarang@beebizy.com'))).limit(1);
  assert.equal(seat?.role,'owner');assert.equal(seat.eventScopeId,null);
  const ctx:RequestContext={workspaceId:source.workspaceId,userId:seat.userId,email:seat.email,role:'owner'};
  const id=randomUUID(),day='2027-03-21',title=`Disposable Admin UI QA ${id.slice(0,8)}`;
  const draft={...blankConferenceSetup(),title,organization:'Synthetic QA only',venue:'QA Hall',firstDay:day,lastDay:day,timeZone:'America/Los_Angeles',step:3};
  draft.sessions=[0,1].map(index=>({...newSetupSession(day),title:index?'QA Afternoon Workshop':'QA Opening Session',speaker:'QA Speaker',room:`QA Room ${index+1}`,description:'Disposable session for organizer workflow verification.',start:index?'13:00':'09:00',end:index?'14:00':'10:00',capacity:'200'}));
  const created=await createConference(ctx,{creationId:id,draft});
  const record=await publishConference(ctx,created.eventId,{revision:created.revision});
  const fixture={eventId:record.eventId,workspaceId:ctx.workspaceId,userId:ctx.userId,title,publicPath:record.publicPath,marker:`qa-admin-ui-${id.slice(0,8)}`,sessions:draft.sessions.map(row=>({id:row.id,title:row.title}))};
  await writeFile(file,JSON.stringify(fixture,null,2),{mode:0o600});
  console.log(JSON.stringify({eventId:fixture.eventId,title,publicPath:fixture.publicPath,marker:fixture.marker,existingOwnerSeatUnchanged:true,emailsSent:0}));
}else if(process.argv[2]==='cleanup'){
  const fixture=JSON.parse(await readFile(file,'utf8'));
  const [event]=await db.select().from(s.events).where(and(eq(s.events.id,fixture.eventId),eq(s.events.workspaceId,fixture.workspaceId))).limit(1);
  assert.equal(event?.title,fixture.title);assert.ok(event.title.startsWith('Disposable Admin UI QA '));
  const people=await db.select({id:s.guests.id,email:s.guests.contact}).from(s.registrations).innerJoin(s.guests,eq(s.guests.id,s.registrations.guestId)).where(eq(s.registrations.eventId,fixture.eventId));
  assert.ok(people.every(row=>row.email?.startsWith(fixture.marker)&&row.email.endsWith('@example.com')),'Unexpected real attendee. Stop cleanup.');
  const keys=['conference','conference-content','conference-update','conference-import','conference-invites','conference-access','conference-team'].map(prefix=>`${fixture.workspaceId}:${prefix}-${fixture.eventId}`);
  const operations=[db.delete(s.events).where(and(eq(s.events.id,fixture.eventId),eq(s.events.workspaceId,fixture.workspaceId))),db.delete(s.operatorDrafts).where(and(eq(s.operatorDrafts.userId,fixture.userId),sql`(${s.operatorDrafts.key} in (${sql.join(keys.map(key=>sql`${key}`),sql`,`)}) or ${s.operatorDrafts.key} like ${`${fixture.workspaceId}:conference-session-${fixture.eventId}-%`})`))];
  if(people.length)operations.push(db.delete(s.guests).where(and(eq(s.guests.workspaceId,fixture.workspaceId),inArray(s.guests.id,people.map(row=>row.id)),sql`not exists(select 1 from registrations r where r.guest_id=${s.guests.id})`)));
  await db.batch(operations as [typeof operations[number],...typeof operations]);
  console.log(JSON.stringify({removedDisposableEvent:fixture.eventId,removedSyntheticContacts:people.length,customerRecordsChanged:false}));
}else throw new Error('Use prepare or cleanup.');

await closeQaNetwork();
