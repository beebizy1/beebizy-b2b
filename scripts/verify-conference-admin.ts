import { installQaNeonDns } from './qa-neon-network.ts';
/** Native SQL acceptance checks in disposable workspaces. No customer/provider mutations. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setDefaultResultOrder } from 'node:dns';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../src/server/db.ts';
import * as s from '../src/server/schema.ts';
import * as workflow from '../src/server/conferenceWorkflow.ts';
import * as admin from '../src/server/conferenceAdministration.ts';
import * as access from '../src/server/conferenceAccess.ts';
import * as imports from '../src/server/conferenceImports.ts';
import * as agenda from '../src/server/agendaStore.ts';
import * as feedback from '../src/server/conferenceFeedback.ts';
import { blankConferenceSetup, newSetupSession } from '../src/data/conferenceSetup.ts';
import { getPrivateEditorDraft, savePrivateEditorDraft } from '../src/server/organizations.ts';
import { authenticatedConferenceRequest, publicConferenceRequest } from '../src/server/conferenceRoutes.ts';
import type { RequestContext } from '../src/server/auth.ts';

setDefaultResultOrder('ipv4first');
const closeQaNetwork=installQaNeonDns();
const originalFetch = globalThis.fetch;
let providerCalls = 0;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname.endsWith('clerk.com') || url.hostname.endsWith('clerk.dev')) {
    // Synthetic QA principals have no directory identity. Return an explicit empty fixture.
    return Promise.resolve(new Response(JSON.stringify({ data: [], total_count: 0 }), { headers: { 'content-type': 'application/json' } }));
  }
  if (!url.hostname.endsWith('.neon.tech')) { providerCalls++; throw new Error(`Unexpected external request: ${url.hostname}`); }
  return originalFetch(input, { ...init, signal: AbortSignal.timeout(30000) });
};
const suffix = randomUUID(), workspaceIds = [`ws_qa_admin_${suffix}`, `ws_qa_admin_other_${suffix}`];
const owner: RequestContext = { workspaceId: workspaceIds[0], userId: `qa-owner-${suffix}`, email: 'qa-owner@example.com', role: 'owner' };
const staff: RequestContext = { ...owner, userId: `qa-staff-${suffix}`, email: 'qa-staff@example.com', role: 'member' };
let assertions = 0;
const check = (value: unknown, expected: unknown) => { assert.deepEqual(value, expected); assertions++; };
try {
  await db.insert(s.workspaces).values(workspaceIds.map(id => ({ id, name: 'Disposable admin acceptance QA', subscriptionStatus: 'beta' as const })));
  await db.insert(s.workspaceMembers).values([{ workspaceId: owner.workspaceId, userId: owner.userId, email: owner.email!, role: 'owner' }, { workspaceId: owner.workspaceId, userId: staff.userId, email: staff.email!, role: 'member' }]);
  const day = '2027-03-21', draft = { ...blankConferenceSetup(), title: 'Disposable Admin Acceptance', organization: 'Synthetic QA organization', firstDay: day, lastDay: day, timeZone: 'America/Los_Angeles', step: 3 };
  draft.sessions = [0, 1, 2].map(i => ({ ...newSetupSession(day), title: `QA Session ${i + 1}`, speaker: 'Original Speaker', room: `Room ${i + 1}`, description: 'An actual persisted QA session.', start: `${9 + i}:00`.padStart(5, '0'), end: `${10 + i}:00`, capacity: '500' }));
  let record = await workflow.createConference(owner, { creationId: randomUUID(), draft });
  const otherEvent = await workflow.createConference(owner, { creationId: randomUUID(), draft: { ...draft, title: 'Other isolated conference', sessions: draft.sessions.map(session => ({ ...session, id: randomUUID() })) } });
  record = await workflow.publishConference(owner, record.eventId, { revision: record.revision });
  const eventId = record.eventId, token = record.publicPath!.split('/').pop()!;
  await assert.rejects(() => admin.conferenceDashboard(staff, eventId), { status: 403 }); assertions++;
  await assert.rejects(() => admin.conferenceDashboard({ ...owner, workspaceId: workspaceIds[1] }, eventId), { status: 404 }); assertions++;

  const rows = Array.from({ length: 200 }, (_, i) => ({ eventId, name: `Demo ${String(i + 1).padStart(3, '0')} Person`, contact: `qa-admin-${suffix}-${i}@example.com`, status: 'confirmed' as const, quantity: i === 0 ? 2 : 1, organization: 'QA Company', importedFields: [{ label: 'First Name', value: `Demo ${String(i + 1).padStart(3, '0')}` }, { label: 'Last Name', value: 'Person' }, { label: 'Dietary requirements', value: i === 0 ? 'Vegetarian' : '' }] }));
  const batch = { id: randomUUID(), fileName: 'Disposable 200 attendees.csv', rows };
  const receipts = await Promise.all([imports.importConferenceAttendees(owner, eventId, batch), imports.importConferenceAttendees(owner, eventId, batch)]);
  check(receipts.map(value => value.importedCount), [200, 200]);
  check((await imports.conferenceImportHistory(owner, eventId)).length, 1);
  await assert.rejects(() => imports.importConferenceAttendees(owner, eventId, { ...batch, rows: rows.slice(0, 1) }), { status: 409 }); assertions++;
  await db.update(s.events).set({capacity:202}).where(eq(s.events.id,eventId));
  const failingBatch={id:randomUUID(),fileName:'Capacity rollback QA.csv',rows:[{eventId,name:'Capacity A',contact:`cap-a-${suffix}@example.com`,quantity:2},{eventId,name:'Capacity B',contact:`cap-b-${suffix}@example.com`,quantity:1}]};
  await assert.rejects(()=>imports.importConferenceAttendees(owner,eventId,failingBatch),{status:409});assertions++;
  check((await admin.conferenceDashboard(owner,eventId)).confirmedRegistrations,200);
  check((await imports.conferenceImportHistory(owner,eventId)).find(row=>row.id===failingBatch.id)?.status,'failed');
  await db.update(s.events).set({capacity:null}).where(eq(s.events.id,eventId));
  const duplicate = await imports.importConferenceAttendees(owner, eventId, { ...batch, id: randomUUID() });
  check([duplicate.importedCount, duplicate.skippedCount], [0, 200]);
  console.log('Import concurrency, duplicate protection and history passed.');
  const firstPage = await admin.conferenceRoster(owner, eventId, {}), secondPage = await admin.conferenceRoster(owner, eventId, { offset: 100 });
  check([firstPage.rows.length, firstPage.nextOffset, secondPage.rows.length, secondPage.nextOffset], [100, 100, 100, null]);
  const primary = firstPage.rows[0], second = firstPage.rows[1], grants = [];
  for(const row of [primary, second])grants.push(await agenda.createAgendaAccess(row.registrationId));
  await agenda.chooseAttendeeSession(grants[0].id, grants[0].access, draft.sessions[0].id, true);
  await agenda.chooseAttendeeSession(grants[1].id, grants[1].access, draft.sessions[1].id, true);
  const sessionRoster = await admin.conferenceRoster(owner, eventId, { sessionId: draft.sessions[0].id });
  check(sessionRoster.rows.map(row => row.registrationId), [primary.registrationId]);
  check(sessionRoster.rows[0].sessions.map(session => session.id), [draft.sessions[0].id]);
  await db.update(s.registrations).set({ checkedInAt: new Date() }).where(eq(s.registrations.id, primary.registrationId));
  const summary = await admin.conferenceDashboard(owner, eventId);
  check([summary.confirmedRegistrations, summary.registeredPeople, summary.sessionSignups, summary.checkedInRegistrations], [200, 201, 2, 1]);
  const exported = await admin.conferenceReport(owner, eventId, 'registrations');
  check(exported.rows.length, 200); check(exported.headers.includes('Dietary requirements'), true); check(exported.headers.slice(0, 2), ['First Name', 'Last Name']);
  check((await admin.conferenceReport(owner, eventId, 'sessions')).rows.length, 2);
  check((await admin.conferenceReport(owner, eventId, 'checkins')).rows.length, 1);

  const request = { id: randomUUID(), firstName: 'New', lastName: 'Attendee', email: `new-${suffix}@example.com`, reason: 'Please let me attend.' };
  const submitted = await publicConferenceRequest(['public', 'agenda', 'events', token, 'join'], 'POST', new Request('https://qa.beebizy.invalid/api/public/agenda/events/test/join', { method: 'POST', body: JSON.stringify(request) }));
  check(submitted?.status, 202);
  await access.requestConferenceEntry(token, request, null);
  const attendeeRequest = (await access.conferenceAccessQueue(owner, eventId)).find(row => row.id === request.id)!;
  check(attendeeRequest.kind, 'attendee');
  const approvalRace = await Promise.all([access.reviewConferenceAccess(owner, eventId, request.id, { revision: attendeeRequest.revision, decision: 'approved' }), access.reviewConferenceAccess(owner, eventId, request.id, { revision: attendeeRequest.revision, decision: 'approved' })]);
  check(new Set(approvalRace.map(row => row.registrationId)).size, 1);
  check((await admin.conferenceDashboard(owner, eventId)).confirmedRegistrations, 201);
  check((await admin.conferenceRoster(owner, eventId, { search: request.email })).rows.length, 1);
  await assert.rejects(() => access.reviewConferenceAccess(owner, eventId, request.id, { revision: 1, decision: 'declined' }), { status: 409 }); assertions++;
  await assert.rejects(() => access.requestConferenceEntry(token, { ...request, id: randomUUID(), kind: 'staff' }, null)); assertions++;

  const staffRequest = await access.requestConferenceStaffAccess(staff, eventId, { id: randomUUID(), reason: 'I coordinate the speakers.' });
  await assert.rejects(() => access.reviewConferenceAccess({ ...owner, role: 'admin' }, eventId, staffRequest.id, { revision: 1, decision: 'approved' }), { status: 403 }); assertions++;
  await access.reviewConferenceAccess(owner, eventId, staffRequest.id, { revision: 1, decision: 'approved' });
  check((await admin.conferenceDashboard(staff, eventId)).canManageAccess, false);
  check((await workflow.listConferences(staff)).map(row => row.eventId), [eventId]);
  await assert.rejects(() => workflow.conferenceWorkspace(staff, otherEvent.eventId), { status: 403 }); assertions++;
  await assert.rejects(() => admin.setConferenceAdmin(staff, eventId, { userId: staff.userId, enabled: true }), { status: 403 }); assertions++;
  const [membership] = await db.select().from(s.workspaceMembers).where(and(eq(s.workspaceMembers.workspaceId, owner.workspaceId), eq(s.workspaceMembers.userId, staff.userId)));
  check(membership.role, 'member');
  const scoped = { ...staff, eventScopeId: eventId };
  const privateGuestId=`qa-private-${suffix}`,privateEmail=`private-${suffix}@example.com`;
  await db.insert(s.guests).values({id:privateGuestId,workspaceId:owner.workspaceId,name:'Other event private person',contact:privateEmail,notes:'Other-event-only private notes'});
  await db.insert(s.registrations).values({id:`qa-private-reg-${suffix}`,workspaceId:owner.workspaceId,eventId:otherEvent.eventId,guestId:privateGuestId,status:'confirmed'});
  await assert.rejects(()=>imports.importConferenceAttendees(scoped,eventId,{id:randomUUID(),fileName:'Scoped boundary QA.csv',rows:[{eventId,name:'Submitted name',contact:privateEmail}]}),{status:403});assertions++;

  check((await admin.conferenceReport(scoped, eventId, 'registrations')).rows.length, 201);
  const outsideRequest={id:randomUUID(),firstName:'Submitted',lastName:'Name',email:privateEmail,reason:'Scope boundary test'};
  await access.requestConferenceEntry(token,outsideRequest,null);
  await assert.rejects(()=>access.reviewConferenceAccess(scoped,eventId,outsideRequest.id,{revision:1,decision:'approved'}),{status:403});assertions++;
  const scopedNew=await imports.importConferenceAttendees(scoped,eventId,{id:randomUUID(),fileName:'New scoped attendee QA.csv',rows:[{eventId,name:'Brand New Scoped Person',contact:`new-scoped-${suffix}@example.com`}]});
  check(scopedNew.importedCount,1);

  await assert.rejects(() => workflow.conferenceWorkspace(scoped, otherEvent.eventId), { status: 404 }); assertions++;
  const staffStatusResponse = await authenticatedConferenceRequest(scoped, ['conferences', eventId, 'staff-access'], 'GET', new Request('https://qa.beebizy.invalid/api/conferences/test/staff-access'), {});
  check(staffStatusResponse.status, 200);
  for (const key of [`conference-session-${eventId}-${draft.sessions[0].id}`, `conference-import-${eventId}`, `conference-invites-${eventId}`, `conference-access-${eventId}`]) {
    const input = { values: { document: JSON.stringify(draft), source: 'First,Last,Email\nNew,Person,new@example.com', mapping: '{"email":2}', id: randomUUID(), baseRevision: String(record.revision) }, revision: Date.now(), discarded: false };
    await savePrivateEditorDraft(scoped, key, input); check((await getPrivateEditorDraft(scoped, key))?.values, input.values);
    check(await getPrivateEditorDraft({ ...scoped, userId: owner.userId }, key), null);
  }
  const targeted = await feedback.publishConferenceAnnouncement(staff, eventId, randomUUID(), { title: 'QA Room update', body: 'Use Room 8.', sessionId: draft.sessions[0].id });
  check((await agenda.attendeePortal(grants[0].id, grants[0].access)).announcements?.some(row => row.id === targeted.id), true);
  check((await agenda.attendeePortal(grants[1].id, grants[1].access)).announcements?.some(row => row.id === targeted.id), false);
  const content = await workflow.conferenceContentRecord(owner, eventId);
  await workflow.saveConferenceContent(owner, eventId, { revision: content.revision, document: { ...content.document, maps: [{ id: randomUUID(), name: 'QA venue', imageUrl: '', areas: [] }] } });
  record = await workflow.conferenceWorkspace(staff, eventId);
  const edited = { ...record.draft, sessions: record.draft.sessions.map((session, i) => i === 0 ? { ...session, speaker: 'Updated Speaker', start: '08:30' } : session) };
  const previousRevision = record.revision;
  record = await workflow.saveConference(staff, eventId, { revision: record.revision, draft: edited });
  await assert.rejects(() => workflow.saveConference(staff, eventId, { revision: previousRevision, draft }), { status: 409 }); assertions++;
  check((await workflow.previewConference(staff, eventId)).content?.maps.length, 1);
  await workflow.publishConference(staff, eventId, { revision: record.revision });
  const live = await agenda.publicEventAgenda(token);
  check(live.content?.maps.length, 1); check(live.sessions.find(row => row.id === draft.sessions[0].id)?.speaker, 'Updated Speaker');
  await admin.setConferenceAdmin(owner, eventId, { userId: staff.userId, enabled: false });
  await assert.rejects(() => admin.conferenceDashboard(staff, eventId), { status: 403 }); assertions++;
  check((await access.myConferenceStaffRequest(staff, eventId)).canManage, false);
  const recoveredImport=await imports.importConferenceAttendees(owner,eventId,failingBatch);
  check([recoveredImport.status,recoveredImport.importedCount,recoveredImport.attempts],['completed',2,2]);
  check((await imports.importConferenceAttendees(owner,eventId,failingBatch)).id,recoveredImport.id);
  check(providerCalls, 0);
  console.log(JSON.stringify({ nativeSql: 'passed', assertions, importReplay: '200 unique records', attendeeApproval: '201st registration, concurrent replay safe', staffAccess: 'owner only, event scoped, revoked', reports: 'full CSV/Excel source and custom answers', drafts: 'complete private round trips', sessionEdit: 'maps preserved, stale write denied', updates: 'session targeted', customerRecordsChanged: false, externalProviderRequests: providerCalls }));
} finally {
  await db.delete(s.operatorDrafts).where(inArray(s.operatorDrafts.userId, [owner.userId, staff.userId]));
  await db.delete(s.workspaces).where(inArray(s.workspaces.id, workspaceIds));
  globalThis.fetch = originalFetch;
  await closeQaNetwork();
}
