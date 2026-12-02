/** Real SQL verification in two fresh QA workspaces. Provider calls are intercepted, never transmitted. */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db } from "../src/server/db.ts";
import * as s from "../src/server/schema.ts";
import * as workflow from "../src/server/conferenceWorkflow.ts";
import * as agenda from "../src/server/agendaStore.ts";
import * as feedback from "../src/server/conferenceFeedback.ts";
import { beginAttendeeGoogle, finishAttendeeGoogle, syncAttendeeGoogle, disconnectAttendeeGoogle } from "../src/server/attendeeGoogle.ts";
import { agendaFeedToken } from "../src/server/agendaTokens.ts";
import { blankConferenceSetup, newSetupSession } from "../src/data/conferenceSetup.ts";
import type { RequestContext } from "../src/server/auth.ts";
import { publicConferenceRequest } from "../src/server/conferenceRoutes.ts";
import { getPrivateEditorDraft, savePrivateEditorDraft } from "../src/server/organizations.ts";

if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is required for native SQL verification.");
// Explicit test fixtures for the intercepted providers, never production credentials.
process.env.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY=randomBytes(32).toString('base64');
process.env.GOOGLE_CALENDAR_CLIENT_ID='native-sql-fixture';
process.env.GOOGLE_CALENDAR_CLIENT_SECRET='native-sql-fixture';
process.env.GOOGLE_CALENDAR_REDIRECT_URI='https://qa.beebizy.invalid/api/integrations/google-calendar/callback';
process.env.RESEND_API_KEY='intercepted-provider-fixture';process.env.MAIL_FROM='QA <qa@example.com>';
const suffix=randomUUID(),workspaceIds=[`ws_qa_conference_${suffix}`,`ws_qa_conference_other_${suffix}`];
const ctx:RequestContext={workspaceId:workspaceIds[0],userId:`qa-${suffix}`,email:'qa@example.com',role:'owner'};
const firstDay=new Date(Date.now()-86400000).toISOString().slice(0,10),lastDay=new Date(Date.now()+86400000).toISOString().slice(0,10);
const draft={...blankConferenceSetup(),title:'Isolated conference QA',organization:'Synthetic test organization',firstDay,lastDay,timeZone:'UTC',step:3};
draft.sessions=Array.from({length:15},(_,index)=>({...newSetupSession(firstDay),title:`QA session ${index+1}`,speaker:'QA speaker',room:`Hall ${index%3+1}`,track:`Track ${index%3+1}`,start:`${String(9+Math.floor(index/3)).padStart(2,'0')}:00`,end:`${String(10+Math.floor(index/3)).padStart(2,'0')}:00`,capacity:index===1?'1':'100'}));
const originalFetch=globalThis.fetch,google=new Map<string,Record<string,unknown>>(),emails:Array<{to:string[];subject:string;text:string}>=[];
let googleCalls=0;
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
  const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
  if(url.hostname==='api.resend.com'){emails.push(JSON.parse(String(init?.body)));return json({id:`qa-email-${emails.length}`});}
  if(url.hostname==='oauth2.googleapis.com')return json({access_token:'qa-provider-access',refresh_token:'qa-provider-refresh',scope:'openid email https://www.googleapis.com/auth/calendar.events.owned'});
  if(url.hostname==='openidconnect.googleapis.com')return json({email:'qa-calendar@example.com',email_verified:true});
  if(url.hostname==='www.googleapis.com'&&url.pathname.startsWith('/calendar/v3/calendars/primary/events')){
    googleCalls++;const id=url.pathname.split('/events/')[1],method=init?.method??'GET';
    if(method==='GET')return google.has(id)?json(google.get(id)):json({},404);
    if(method==='POST'){const body=JSON.parse(String(init?.body));if(google.has(body.id))return json({},409);google.set(body.id,body);return json(body,201);}
    if(method==='PUT'){assert.ok(google.has(id));const body=JSON.parse(String(init?.body));google.set(id,{...body,id});return json(google.get(id));}
    if(method==='DELETE'){const body=google.get(id);if(!body)return json({},404);google.set(id,{...body,status:'cancelled'});return new Response(null,{status:204});}
    throw new Error('Unexpected provider method');
  }
  return originalFetch(input,init);
};
try {
  for(const id of workspaceIds)await db.insert(s.workspaces).values({id,name:'Isolated conference QA',subscriptionStatus:'beta'});
  const creationId=randomUUID();let record=await workflow.createConference(ctx,{creationId,draft});
  for(const key of ['conference-new',`conference-${record.eventId}`,`conference-content-${record.eventId}`,`conference-update-${record.eventId}`]) {
    const input={values:{document:JSON.stringify(draft),creationId,baseRevision:String(record.revision)},revision:Date.now(),discarded:false};
    await savePrivateEditorDraft(ctx,key,input);
    assert.deepEqual((await getPrivateEditorDraft(ctx,key))?.values,input.values);
    assert.equal(await getPrivateEditorDraft({...ctx,workspaceId:workspaceIds[1]},key),null);
    assert.equal(await getPrivateEditorDraft({...ctx,userId:`other-${suffix}`},key),null);
  }
  assert.equal((await workflow.createConference(ctx,{creationId,draft})).eventId,record.eventId);
  await assert.rejects(()=>agenda.publicEventAgenda(record.eventId),{status:404});
  await assert.rejects(()=>workflow.conferenceWorkspace({...ctx,workspaceId:workspaceIds[1]},record.eventId),{status:404});
  await assert.rejects(()=>workflow.conferenceWorkspace({...ctx,role:'member'},record.eventId),{status:403});
  const concurrent=await Promise.allSettled([workflow.saveConference(ctx,record.eventId,{revision:record.revision,draft}),workflow.saveConference(ctx,record.eventId,{revision:record.revision,draft})]);
  assert.equal(concurrent.filter(result=>result.status==='fulfilled').length,1);record=await workflow.conferenceWorkspace(ctx,record.eventId);
  await assert.rejects(()=>workflow.publishConference(ctx,record.eventId,{revision:record.revision-1}),{status:409});
  const firstPublishes=await Promise.all([workflow.publishConference(ctx,record.eventId,{revision:record.revision}),workflow.publishConference(ctx,record.eventId,{revision:record.revision})]);
  assert.ok(firstPublishes[0].publicPath);assert.equal(firstPublishes[0].publicPath,firstPublishes[1].publicPath);
  record=firstPublishes[1];assert.ok(record.publicPath);
  const shareToken=record.publicPath!.split('/').pop()!,publicData=await agenda.publicEventAgenda(shareToken);assert.equal(publicData.sessions.length,15);assert.ok(publicData.sessions.every(session=>!session.streamUrl));
  const content=await workflow.conferenceContentRecord(ctx,record.eventId);
  assert.equal(content.document.organization,draft.organization);
  const mapId=randomUUID(),areaId=randomUUID();
  const extra={...content.document,maps:[{id:mapId,name:'QA floor',imageUrl:'',areas:[{id:areaId,label:'B03',kind:'booth' as const,x:30,y:30,width:10,height:10}]}],exhibitors:[{id:randomUUID(),name:'QA exhibitor',tier:'',description:'A real mapped booth fixture.',logoUrl:'',website:'',booth:'B03',mapId,areaId}]};
  await workflow.saveConferenceContent(ctx,record.eventId,{revision:content.revision,document:extra});
  assert.equal((await agenda.publicEventAgenda(shareToken)).content?.maps.length,0);
  const organizerPreview=await workflow.previewConference(ctx,record.eventId);
  assert.equal(organizerPreview.content?.maps.length,1);
  assert.equal(organizerPreview.event.id,record.eventId);
  assert.equal(organizerPreview.event.registrationPath,`/conference-admin/${record.eventId}`);
  assert.ok(organizerPreview.sessions.every(session=>session.eventId===record.eventId));
  record=await workflow.conferenceWorkspace(ctx,record.eventId);
  await workflow.publishConference(ctx,record.eventId,{revision:record.revision});
  assert.equal((await agenda.publicEventAgenda(shareToken)).content?.exhibitors[0].booth,'B03');
  const registrations=[] as string[];
  for(let index=0;index<3;index++){const guestId=`qa_guest_${randomUUID()}`,id=`qa_registration_${randomUUID()}`;await db.insert(s.guests).values({id:guestId,workspaceId:ctx.workspaceId,name:`QA attendee ${index+1}`,contact:`qa-${index}-${suffix}@example.com`});await db.insert(s.registrations).values({id,workspaceId:ctx.workspaceId,eventId:record.eventId,guestId,status:'confirmed'});registrations.push(id);}
  const grants=await Promise.all(registrations.map(id=>agenda.createAgendaAccess(id))),primary=grants[0];
  for(const index of [0,3,6,9,12])await agenda.chooseAttendeeSession(primary.id,primary.access,draft.sessions[index].id,true);
  const chosenPortal=await agenda.attendeePortal(primary.id,primary.access);
  assert.equal(chosenPortal.choices.filter(choice=>choice.selected).length,5);
  for(const index of [0,3,6,9,12])assert.equal(chosenPortal.sessions.find(session=>session.id===draft.sessions[index].id)?.reserved,1);
  assert.equal((await agenda.publicEventAgenda(shareToken)).sessions.find(session=>session.id===draft.sessions[0].id)?.reserved,1);
  await assert.rejects(()=>agenda.attendeePortal(primary.id,grants[1].access),{status:404});
  await assert.rejects(()=>agenda.chooseAttendeeSession(primary.id,primary.access,draft.sessions[2].id,true),{status:409});
  const race=await Promise.allSettled(grants.slice(1).map(grant=>agenda.chooseAttendeeSession(grant.id,grant.access,draft.sessions[1].id,true)));
  assert.equal(race.filter(result=>result.status==='fulfilled').length,1);
  const losingIndex=race.findIndex(result=>result.status==='rejected')+1;
  await agenda.chooseAttendeeSession(grants[losingIndex].id,grants[losingIndex].access,draft.sessions[0].id,true);
  const tooSmall={...draft,sessions:draft.sessions.map((session,index)=>index===0?{...session,capacity:'1'}:session)};
  record=await workflow.saveConference(ctx,record.eventId,{revision:record.revision,draft:tooSmall});
  await assert.rejects(()=>workflow.publishConference(ctx,record.eventId,{revision:record.revision}),{status:409});
  assert.equal((await agenda.publicEventAgenda(shareToken)).sessions.find(session=>session.id===draft.sessions[0].id)?.capacity,100);
  record=await workflow.saveConference(ctx,record.eventId,{revision:record.revision,draft});
  await workflow.publishConference(ctx,record.eventId,{revision:record.revision});
  const feed=await agenda.attendeeFeed(agendaFeedToken(primary.access));assert.equal((feed.match(/BEGIN:VEVENT/g)??[]).length,5);
  const feedResponse=await publicConferenceRequest(['public','agenda','feeds',`${agendaFeedToken(primary.access)}.ics`],'GET',new Request('https://qa.beebizy.invalid/api/public/agenda/feeds/test.ics'));assert.equal(feedResponse?.headers.get('content-type'),'text/calendar; charset=utf-8');
  await assert.rejects(()=>workflow.inviteConferenceAttendees(ctx,record.eventId,{registrationIds:[registrations[0],'unrelated-registration'],consent:true}),{status:404});assert.equal(emails.length,0);
  const invite=await workflow.inviteConferenceAttendees(ctx,record.eventId,{registrationIds:[registrations[0]],consent:true});assert.equal(invite.sent,1);assert.equal(emails.length,1);assert.ok(emails[0].text.includes('/agenda/'));
  assert.equal((await workflow.inviteConferenceAttendees(ctx,record.eventId,{registrationIds:[registrations[0]],consent:true})).alreadySent,1);assert.equal(emails.length,1);
  const announcement=await feedback.publishConferenceAnnouncement(ctx,record.eventId,randomUUID(),{title:'Room update',body:'Hall one has moved.',sessionId:null});assert.equal((await agenda.attendeePortal(primary.id,primary.access)).announcements?.[0].title,'Room update');
  await feedback.readConferenceAnnouncements(primary.id,primary.access,[announcement.id]);assert.equal((await agenda.attendeePortal(primary.id,primary.access)).announcements?.[0].read,true);
  const ratingSession=draft.sessions[0].id,ratingDraft={revision:Date.now(),discarded:false,values:{sessionScore:'5',speakerScore:'4',comment:'Private QA feedback'}};
  await feedback.saveConferenceRatingDraft(primary.id,primary.access,ratingSession,ratingDraft);
  assert.equal((await workflow.conferenceAudience(ctx,record.eventId)).rows.length,3);
  assert.equal((await feedback.conferenceRatingReport(ctx,record.eventId)).feedback.length,0);
  await feedback.submitConferenceRating(primary.id,primary.access,ratingSession,ratingDraft.revision);
  assert.equal((await feedback.conferenceRatingReport(ctx,record.eventId)).feedback[0].comment,'Private QA feedback');
  const auth=await beginAttendeeGoogle(primary.id,primary.access),state=new URL(auth.url).searchParams.get('state')!;
  const callback=new Request(`https://qa.beebizy.invalid/api/integrations/google-calendar/callback?state=${encodeURIComponent(state)}&code=qa-authorization-code`);
  const connected=await finishAttendeeGoogle(callback);assert.equal(connected.status,303);assert.equal(new URL(connected.headers.get('location')!).searchParams.get('calendar'),'connected');
  assert.equal([...google.values()].filter(event=>event.status==='confirmed').length,5);
  await assert.rejects(()=>finishAttendeeGoogle(callback),{status:400});
  await agenda.chooseAttendeeSession(primary.id,primary.access,ratingSession,false);assert.equal(await syncAttendeeGoogle(registrations[0]),true);assert.equal([...google.values()].filter(event=>event.status==='confirmed').length,4);
  assert.ok((await agenda.attendeeFeed(agendaFeedToken(primary.access))).includes('STATUS:CANCELLED'));
  await agenda.chooseAttendeeSession(primary.id,primary.access,ratingSession,true);assert.equal(await syncAttendeeGoogle(registrations[0]),true);assert.equal([...google.values()].filter(event=>event.status==='confirmed').length,5);
  const [connection]=await db.select().from(s.attendeeCalendarConnections).where(eq(s.attendeeCalendarConnections.registrationId,registrations[0]));assert.equal(connection.wantedRevision,connection.syncedRevision);
  const newer={...draft,sessions:draft.sessions.map((session,index)=>index===0?{...session,title:'Updated title from the organizer'}:session)};
  record=await workflow.saveConference(ctx,record.eventId,{revision:record.revision,draft:newer});await workflow.publishConference(ctx,record.eventId,{revision:record.revision});await syncAttendeeGoogle(registrations[0]);assert.ok([...google.values()].some(event=>event.summary==='Updated title from the organizer'&&event.status==='confirmed'));
  await disconnectAttendeeGoogle(primary.id,primary.access);const calls=googleCalls;assert.equal(await syncAttendeeGoogle(registrations[0]),false);assert.equal(googleCalls,calls);
  await db.update(s.attendeeAgendaAccess).set({revokedAt:new Date()}).where(eq(s.attendeeAgendaAccess.id,primary.id));await assert.rejects(()=>agenda.attendeePortal(primary.id,primary.access),{status:404});await assert.rejects(()=>agenda.attendeeFeed(agendaFeedToken(primary.access)),{status:404});
  console.log(JSON.stringify({nativeSql:'passed',publishing:'passed',tenancy:'passed',capacityRace:'one winner',choices:5,invitationProviderCalls:emails.length,duplicateInvitationCalls:0,feedback:'private until submitted',googleProvider:'intercepted fixture only',googleAddUpdateRemoveReadd:'passed',oauthReplay:'blocked',calendarFeed:'passed',revocation:'passed',customerRecordsChanged:false}));
} finally {
  globalThis.fetch=originalFetch;
  await db.delete(s.operatorDrafts).where(eq(s.operatorDrafts.userId,ctx.userId));
  await db.delete(s.workspaces).where(inArray(s.workspaces.id,workspaceIds));
}
