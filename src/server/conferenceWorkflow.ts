import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, requireEventAccess, requireWorkspaceAccess, type RequestContext } from "./auth.ts";
import { events } from "./repos.ts";
import { conferenceSetupSchema, eventSetupError, setupAttendeePreview, setupContent } from "../data/conferenceSetup.ts";
import { conferenceContentSchema, emptyConferenceContent } from "../data/conference.ts";
import type { ConferenceAudience, ConferenceWorkspace } from "../data/conferenceWorkflow.ts";
import { fromDateTimeLocalInputInZone } from "../lib/datetime.ts";
import { agendaOrigin, attendeeGoogleConfig } from "./agendaTokens.ts";
import { createAgendaAccess } from "./agendaStore.ts";
import { openToken, sealToken } from "./googleCalendar.ts";
import { sendEmail } from "./notify.ts";
import { requireConferenceManagement } from "./conferencePermissions.ts";

function manage(ctx:RequestContext,eventId?:string) {
  if(eventId)requireEventAccess(ctx,eventId);else requireWorkspaceAccess(ctx);
  if(ctx.role!=='owner'&&ctx.role!=='admin')throw new HttpError(403,"Only an organization owner or administrator can manage conference publishing and invitations.");
}
export async function ownedConference(ctx:RequestContext,eventId:string) {
  await requireConferenceManagement(ctx,eventId);
  const [row]=await db.select({config:s.conferenceContent,event:s.events}).from(s.conferenceContent).innerJoin(s.events,and(eq(s.events.id,s.conferenceContent.eventId),eq(s.events.workspaceId,s.conferenceContent.workspaceId))).where(and(eq(s.conferenceContent.eventId,eventId),eq(s.conferenceContent.workspaceId,ctx.workspaceId))).limit(1);
  if(!row?.config.setupDraft)throw new HttpError(404,"This conference is not available in your organization.");
  return row;
}
export async function conferenceWorkspace(ctx:RequestContext,eventId:string):Promise<ConferenceWorkspace> {
  const {config,event}=await ownedConference(ctx,eventId);
  return {eventId,title:config.setupDraft!.title,revision:config.revision,publishedRevision:config.publishedRevision,draft:config.setupDraft!,publicPath:config.publishedRevision&&event.shareToken?`/conference/${event.shareToken}`:null,registrationPath:config.publishedRevision&&event.shareToken?`/e/${event.shareToken}`:null};
}
export async function listConferences(ctx:RequestContext) {
  return (await db.select().from(s.conferenceContent).where(and(eq(s.conferenceContent.workspaceId,ctx.workspaceId),isNotNull(s.conferenceContent.setupDraft),ctx.eventScopeId?eq(s.conferenceContent.eventId,ctx.eventScopeId):undefined,ctx.role==='member'?sql`exists(select 1 from conference_admins a where a.workspace_id=${ctx.workspaceId} and a.event_id=${s.conferenceContent.eventId} and a.user_id=${ctx.userId})`:undefined)).orderBy(desc(s.conferenceContent.updatedAt))).map(row=>({eventId:row.eventId,title:row.setupDraft!.title,revision:row.revision,publishedRevision:row.publishedRevision}));
}
export async function createConference(ctx:RequestContext,raw:unknown) {
  manage(ctx);const body=z.object({creationId:z.string().uuid(),draft:conferenceSetupSchema}).parse(raw),draft=body.draft;
  const error=eventSetupError(draft);if(error)throw new HttpError(400,error);
  const eventId=`evt_conference_${body.creationId}`;
  const [existing]=await db.select().from(s.events).where(and(eq(s.events.id,eventId),eq(s.events.workspaceId,ctx.workspaceId))).limit(1);
  if(!existing) {
    try {await events.create(ctx,{title:draft.title,date:fromDateTimeLocalInputInZone(`${draft.firstDay}T00:00`,draft.timeZone),endDate:fromDateTimeLocalInputInZone(`${draft.lastDay}T23:59`,draft.timeZone),timeZone:draft.timeZone,location:draft.venue,category:"Conference",status:"draft"},eventId);}
    catch(error) {const [created]=await db.select({id:s.events.id}).from(s.events).where(and(eq(s.events.id,eventId),eq(s.events.workspaceId,ctx.workspaceId))).limit(1);if(!created)throw error;}
  }
  await db.insert(s.conferenceContent).values({eventId,workspaceId:ctx.workspaceId,document:emptyConferenceContent(),setupDraft:draft}).onConflictDoNothing();
  return conferenceWorkspace(ctx,eventId);
}
export async function saveConference(ctx:RequestContext,eventId:string,raw:unknown) {
  await ownedConference(ctx,eventId);const body=z.object({revision:z.number().int().positive(),draft:conferenceSetupSchema}).parse(raw);
  const result=await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`attendee-agenda:${eventId}`},0))`),
    db.update(s.conferenceContent).set({setupDraft:body.draft,revision:body.revision+1,updatedAt:new Date()}).where(and(eq(s.conferenceContent.eventId,eventId),eq(s.conferenceContent.workspaceId,ctx.workspaceId),eq(s.conferenceContent.revision,body.revision))).returning({id:s.conferenceContent.eventId}),
  ]);
  if(!result[1].length)throw new HttpError(409,"Someone saved a newer version. Your unfinished changes are kept. Reload before publishing.");
  return conferenceWorkspace(ctx,eventId);
}
export async function previewConference(ctx:RequestContext,eventId:string) {
  const {config}=await ownedConference(ctx,eventId);const preview=setupAttendeePreview(config.setupDraft!);
  preview.event={...preview.event,id:eventId,registrationPath:`/conference-admin/${eventId}`};
  preview.sessions=preview.sessions.map(session=>({...session,eventId}));
  preview.content={...preview.content!,maps:config.document.maps,exhibitors:config.document.exhibitors,supportEmail:config.document.supportEmail,accent:config.document.accent};return preview;
}
export async function publishConference(ctx:RequestContext,eventId:string,raw:unknown) {
  const {config}=await ownedConference(ctx,eventId),body=z.object({revision:z.number().int().positive()}).parse(raw);
  if(body.revision!==config.revision)throw new HttpError(409,"This conference has changed. Reload the latest draft before publishing.");
  const portal=setupAttendeePreview(config.setupDraft!);
  portal.content={...portal.content!,maps:config.document.maps,exhibitors:config.document.exhibitors,supportEmail:config.document.supportEmail,accent:config.document.accent};
  const ids=portal.sessions.map(session=>z.string().uuid().parse(session.id));
  if(new Set(ids).size!==ids.length)throw new HttpError(400,"Each session needs its own identity.");
  const sessionQueries=portal.sessions.map(({id,title,description,speaker,room,track,startsAt,endsAt,capacity,streamUrl})=>db.insert(s.eventSessions).values({id,eventId,workspaceId:ctx.workspaceId,title,description,speaker,room,track,startsAt:new Date(startsAt),endsAt:new Date(endsAt),capacity,streamUrl:streamUrl??"",status:"published"}).onConflictDoUpdate({target:s.eventSessions.id,set:{title,description,speaker,room,track,startsAt:new Date(startsAt),endsAt:new Date(endsAt),capacity,streamUrl:streamUrl??"",status:"published",revision:sql`${s.eventSessions.revision}+1`,updatedAt:new Date()},where:and(eq(s.eventSessions.eventId,eventId),eq(s.eventSessions.workspaceId,ctx.workspaceId),sql`(${capacity}::int is null or ${capacity}::int >= (select count(*) from session_rsvps r join registrations a on a.id=r.registration_id where r.session_id=${id} and r.selected and a.status='confirmed'))`)}));
  try {
    await db.batch([
      db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`attendee-agenda:${eventId}`},0))`),
      db.execute(sql`select 1/(case when exists(select 1 from conference_content where event_id=${eventId} and workspace_id=${ctx.workspaceId} and revision=${body.revision}) then 1 else 0 end)`),
      ...portal.sessions.map(session=>db.execute(sql`select 1/(case when not exists(select 1 from event_sessions where id=${session.id} and (event_id<>${eventId} or workspace_id<>${ctx.workspaceId} or (${session.capacity}::int is not null and ${session.capacity}::int < (select count(*) from session_rsvps r join registrations a on a.id=r.registration_id where r.session_id=${session.id} and r.selected and a.status='confirmed')))) then 1 else 0 end)`)),
      ...sessionQueries,
      db.update(s.eventSessions).set({status:"cancelled",revision:sql`${s.eventSessions.revision}+1`,updatedAt:new Date()}).where(and(eq(s.eventSessions.eventId,eventId),sql`${s.eventSessions.id} not in (${sql.join(ids.map(id=>sql`${id}`),sql`,`)})`)),
      db.update(s.events).set({title:portal.event.title,
        ...(config.publishedDocument?.accent!==portal.content!.accent?{registrationPage:sql`coalesce(${s.events.registrationPage},'{}'::jsonb) || jsonb_build_object('accentColor',${portal.content!.accent}::text)`}:{}),
        description:portal.content!.tagline,venue:portal.content!.venueName,startsAt:new Date(portal.event.startsAt),endsAt:new Date(portal.event.endsAt!),timeZone:portal.event.timeZone,status:"published",shareToken:sql`coalesce(${s.events.shareToken},${randomUUID()})`,updatedAt:new Date()}).where(and(eq(s.events.id,eventId),eq(s.events.workspaceId,ctx.workspaceId))),
      db.update(s.conferenceContent).set({document:portal.content!,publishedDocument:portal.content!,publishedRevision:body.revision,updatedAt:new Date()}).where(eq(s.conferenceContent.eventId,eventId)),
      db.update(s.attendeeCalendarConnections).set({wantedRevision:sql`${s.attendeeCalendarConnections.wantedRevision}+1`,updatedAt:new Date()}).where(eq(s.attendeeCalendarConnections.eventId,eventId)),
    ]);
  } catch(error) {
    const code=(error as {cause?:{code?:string};code?:string}).cause?.code??(error as {code?:string}).code;
    if(code==='22012')throw new HttpError(409,"The draft changed, a session belongs to another event, or capacity is below existing reservations. Your live event was not changed.");
    throw error;
  }
  return conferenceWorkspace(ctx,eventId);
}
export async function conferenceAudience(ctx:RequestContext,eventId:string,offset=0):Promise<ConferenceAudience> {
  await ownedConference(ctx,eventId);z.number().int().min(0).max(1000000).parse(offset);
  const rows=await db.select({registrationId:s.registrations.id,name:s.guests.name,email:s.guests.contact,invitationStatus:s.conferenceInvitations.status,error:s.conferenceInvitations.error}).from(s.registrations).innerJoin(s.guests,eq(s.registrations.guestId,s.guests.id)).leftJoin(s.conferenceInvitations,and(eq(s.conferenceInvitations.registrationId,s.registrations.id),eq(s.conferenceInvitations.eventId,eventId))).where(and(eq(s.registrations.eventId,eventId),eq(s.registrations.workspaceId,ctx.workspaceId),eq(s.registrations.status,"confirmed"))).orderBy(s.registrations.id).limit(101).offset(offset);
  return {rows:rows.slice(0,100).map(row=>({...row,email:row.email??""})),nextOffset:rows.length>100?offset+100:null};
}
export async function inviteConferenceAttendees(ctx:RequestContext,eventId:string,raw:unknown) {
  const {config,event}=await ownedConference(ctx,eventId);
  if(!config.publishedRevision||!event.shareToken||event.status!=='published')throw new HttpError(409,"Publish this conference before sending invitations.");
  const body=z.object({registrationIds:z.array(z.string().min(1)).min(1).max(25),consent:z.literal(true)}).parse(raw);
  if(!process.env.RESEND_API_KEY?.trim()||!(process.env.EMAIL_FROM?.trim()||process.env.MAIL_FROM?.trim()))throw new HttpError(503,"Email delivery is not configured.");
  const key=attendeeGoogleConfig().key;
  let sent=0,failed=0,alreadySent=0;
  const ids=[...new Set(body.registrationIds)];
  const recipients=await db.select({registration:s.registrations,guest:s.guests}).from(s.registrations).innerJoin(s.guests,eq(s.guests.id,s.registrations.guestId)).where(and(inArray(s.registrations.id,ids),eq(s.registrations.eventId,eventId),eq(s.registrations.workspaceId,ctx.workspaceId),eq(s.registrations.status,'confirmed')));
  if(recipients.length!==ids.length)throw new HttpError(404,"One of those registrations is no longer available. No invitations were sent.");
  for(const registrationId of ids) {
    const row=recipients.find(row=>row.registration.id===registrationId)!;
    const email=z.string().trim().email().safeParse(row.guest.contact);if(!email.success){failed++;continue;}
    let [invitation]=await db.select().from(s.conferenceInvitations).where(and(eq(s.conferenceInvitations.registrationId,registrationId),eq(s.conferenceInvitations.eventId,eventId))).limit(1);
    if(invitation?.status==='sent'){alreadySent++;continue;}
    if(!invitation) {
      const grant=await createAgendaAccess(registrationId),text=`Hi ${row.guest.name},\n\nYou’re invited to build your personal agenda for ${event.title}.\n\n1. Choose an event day.\n2. Add the sessions you want to attend.\n3. Open My agenda and connect your calendar.\n\n${agendaOrigin()}/agenda/${grant.id}#access=${grant.access}\n\nThis link is private to you. Keep it for returning to your agenda.\n\nThe event team`;
      const [saved]=await db.insert(s.conferenceInvitations).values({id:randomUUID(),eventId,workspaceId:ctx.workspaceId,registrationId,to:email.data,subject:`Your personal agenda - ${event.title.replace(/[\r\n]/g,' ')}`,bodyCiphertext:sealToken(text,key)}).onConflictDoNothing().returning();
      invitation=saved??(await db.select().from(s.conferenceInvitations).where(and(eq(s.conferenceInvitations.registrationId,registrationId),eq(s.conferenceInvitations.eventId,eventId))).limit(1))[0];
    }
    const [claimed]=await db.update(s.conferenceInvitations).set({status:'sending',error:null,updatedAt:new Date()}).where(and(eq(s.conferenceInvitations.id,invitation.id),or(inArray(s.conferenceInvitations.status,['draft','failed']),and(eq(s.conferenceInvitations.status,'sending'),lt(s.conferenceInvitations.updatedAt,new Date(Date.now()-300000)))))).returning();
    if(!claimed){alreadySent++;continue;}
    const outcome=await sendEmail({to:claimed.to,subject:claimed.subject,text:openToken(claimed.bodyCiphertext,key),replyTo:config.publishedDocument?.supportEmail||"hello@beebizy.com",idempotencyKey:`conference-invitation-${claimed.id}`});
    await db.update(s.conferenceInvitations).set({status:outcome.status==='sent'?'sent':'failed',error:outcome.status==='sent'?null:'The email provider did not accept this invitation. You can retry.',sentAt:outcome.status==='sent'?new Date():null,updatedAt:new Date()}).where(eq(s.conferenceInvitations.id,claimed.id));
    if(outcome.status==='sent')sent++;else failed++;
  }
  return {sent,failed,alreadySent};
}
export async function publishedConferenceContent(eventId:string) {
  const [row]=await db.select({document:s.conferenceContent.publishedDocument}).from(s.conferenceContent).where(and(eq(s.conferenceContent.eventId,eventId),isNotNull(s.conferenceContent.publishedRevision))).limit(1);
  if(!row?.document)throw new HttpError(404,"This conference has not been published.");
  return row.document;
}
export async function conferenceContentRecord(ctx:RequestContext,eventId:string) {
  const {config}=await ownedConference(ctx,eventId);
  return {document:{...config.document,...setupContent(config.setupDraft!),maps:config.document.maps,exhibitors:config.document.exhibitors,supportEmail:config.document.supportEmail,accent:config.document.accent},publishedDocument:config.publishedDocument,revision:config.revision,publishedRevision:config.publishedRevision};
}
export async function saveConferenceContent(ctx:RequestContext,eventId:string,raw:unknown) {
  const {config}=await ownedConference(ctx,eventId),body=z.object({revision:z.number().int().positive(),document:conferenceContentSchema}).parse(raw);
  const document=body.document;
  const saved=await db.batch([db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`attendee-agenda:${eventId}`},0))`),db.update(s.conferenceContent).set({document,setupDraft:{...config.setupDraft!,organization:document.organization,venue:document.venueName,tagline:document.tagline,logoUrl:document.logoUrl,sponsors:document.sponsors},revision:body.revision+1,updatedAt:new Date()}).where(and(eq(s.conferenceContent.eventId,eventId),eq(s.conferenceContent.workspaceId,ctx.workspaceId),eq(s.conferenceContent.revision,body.revision))).returning({id:s.conferenceContent.eventId})]);
  if(!saved[1].length)throw new HttpError(409,"This conference changed. Your draft is kept; reload before saving these details.");
  return conferenceContentRecord(ctx,eventId);
}
