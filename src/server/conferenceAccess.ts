import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, or, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, lookupUsers, requireEventAccess, type RequestContext } from "./auth.ts";
import { ownedConference } from "./conferenceWorkflow.ts";
import { canManageConference, requireConferenceOwner, scopedConferenceContactsAllowed } from "./conferencePermissions.ts";
import { publicEventAgenda, throttleAgendaRequest } from "./agendaStore.ts";
import { agendaHash } from "./agendaTokens.ts";
import { conferenceEntryRequestMessage, conferenceEntryRequestSchema, conferenceRequestReviewSchema, conferenceStaffRequestSchema, type ConferenceAccessRequest } from "../data/conferenceAdministration.ts";

function mapped(row:typeof s.conferenceAccessRequests.$inferSelect):ConferenceAccessRequest {
  return {id:row.id,kind:z.enum(['attendee','staff']).parse(row.kind),name:row.name,email:row.email,reason:row.reason,status:z.enum(['pending','approved','declined']).parse(row.status),revision:row.revision,requestedAt:row.requestedAt.toISOString(),reviewedAt:row.reviewedAt?.toISOString()??null,registrationId:row.registrationId};
}
export async function requestConferenceEntry(shareToken:string,raw:unknown,ip:string|null) {
  const body=conferenceEntryRequestSchema.parse(raw),portal=await publicEventAgenda(shareToken),email=body.email.toLowerCase();
  const [event]=await db.select().from(s.events).where(eq(s.events.id,portal.event.id)).limit(1);
  if(!event)throw new HttpError(404,"This event is not available.");
  if(!await throttleAgendaRequest(agendaHash(`conference-join-email:${event.id}:${email}`),3)||(ip&&!await throttleAgendaRequest(agendaHash(`conference-join-ip:${event.id}:${ip}`),20)))return {message:conferenceEntryRequestMessage};
  await db.insert(s.conferenceAccessRequests).values({id:body.id,workspaceId:event.workspaceId,eventId:event.id,kind:'attendee',name:`${body.firstName} ${body.lastName}`,email,reason:body.reason}).onConflictDoNothing();
  return {message:conferenceEntryRequestMessage};
}
async function staffEvent(ctx:RequestContext,eventId:string) {
  requireEventAccess(ctx,eventId);
  const [member]=await db.select({userId:s.workspaceMembers.userId}).from(s.workspaceMembers).where(and(eq(s.workspaceMembers.workspaceId,ctx.workspaceId),eq(s.workspaceMembers.userId,ctx.userId),or(isNull(s.workspaceMembers.eventScopeId),eq(s.workspaceMembers.eventScopeId,eventId)))).limit(1);
  if(!member)throw new HttpError(403,"Join this organization's event team before requesting admin access.");
  const [event]=await db.select({title:s.events.title}).from(s.events).innerJoin(s.conferenceContent,and(eq(s.conferenceContent.eventId,s.events.id),eq(s.conferenceContent.workspaceId,ctx.workspaceId))).where(and(eq(s.events.id,eventId),eq(s.events.workspaceId,ctx.workspaceId),isNotNull(s.conferenceContent.setupDraft))).limit(1);
  if(!event)throw new HttpError(404,"This conference is not available in your organization.");return event;
}
export async function myConferenceStaffRequest(ctx:RequestContext,eventId:string) {
  const event=await staffEvent(ctx,eventId);
  const [request]=await db.select().from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId),eq(s.conferenceAccessRequests.kind,'staff'),eq(s.conferenceAccessRequests.requesterUserId,ctx.userId))).orderBy(desc(s.conferenceAccessRequests.requestedAt),desc(s.conferenceAccessRequests.id)).limit(1);
  return {eventTitle:event.title,canManage:await canManageConference(ctx,eventId),request:request?mapped(request):null};
}
export async function requestConferenceStaffAccess(ctx:RequestContext,eventId:string,raw:unknown) {
  await staffEvent(ctx,eventId);const body=conferenceStaffRequestSchema.parse(raw);
  if(!ctx.email)throw new HttpError(400,"Verify a primary email on your account before requesting admin access.");
  if(await canManageConference(ctx,eventId))throw new HttpError(409,"You already have admin access. Open the conference dashboard.");
  const [existing]=await db.select().from(s.conferenceAccessRequests).where(eq(s.conferenceAccessRequests.id,body.id)).limit(1);
  if(existing){if(existing.workspaceId!==ctx.workspaceId||existing.eventId!==eventId||existing.requesterUserId!==ctx.userId||existing.reason!==body.reason)throw new HttpError(409,"This request was already submitted. Open its saved version or start a new request.");return mapped(existing);}
  const [pending]=await db.select().from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId),eq(s.conferenceAccessRequests.kind,'staff'),eq(s.conferenceAccessRequests.requesterUserId,ctx.userId),eq(s.conferenceAccessRequests.status,'pending'))).limit(1);
  if(pending)return mapped(pending);
  const directory=await lookupUsers([ctx.userId]);
  await db.insert(s.conferenceAccessRequests).values({id:body.id,workspaceId:ctx.workspaceId,eventId,kind:'staff',requesterUserId:ctx.userId,name:directory.get(ctx.userId)?.name??ctx.email,email:ctx.email.toLowerCase(),reason:body.reason}).onConflictDoNothing();
  const [created]=await db.select().from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId),eq(s.conferenceAccessRequests.requesterUserId,ctx.userId),eq(s.conferenceAccessRequests.status,'pending'))).limit(1);
  if(!created)throw new HttpError(409,"The request changed. Reload its saved status before trying again.");return mapped(created);
}
export async function conferenceAccessQueue(ctx:RequestContext,eventId:string) {
  await ownedConference(ctx,eventId);
  return (await db.select().from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId))).orderBy(desc(s.conferenceAccessRequests.requestedAt))).map(mapped);
}
export async function reviewConferenceAccess(ctx:RequestContext,eventId:string,requestId:string,raw:unknown) {
  await ownedConference(ctx,eventId);z.string().uuid().parse(requestId);const body=conferenceRequestReviewSchema.parse(raw);
  const [request]=await db.select().from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.id,requestId),eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId))).limit(1);
  if(!request)throw new HttpError(404,"That access request is not in this conference.");
  if(request.kind==='staff')requireConferenceOwner(ctx);
  if(request.status!=='pending'){if(request.status===body.decision)return mapped(request);throw new HttpError(409,"This request has already been reviewed.");}
  if(request.revision!==body.revision)throw new HttpError(409,"This request changed. Reload it before reviewing.");
  const pending=sql`exists(select 1 from conference_access_requests q where q.id=${requestId} and q.workspace_id=${ctx.workspaceId} and q.event_id=${eventId} and q.status='pending' and q.revision=${body.revision})`;
  const operations=[db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`attendee-agenda:${eventId}`},0))`),db.execute(sql`select 1/(case when ${pending} then 1 else 0 end)` )];
  if(body.decision==='approved'&&request.kind==='staff') {
    operations.push(db.execute(sql`select 1/(case when exists(select 1 from workspace_members m where m.workspace_id=${ctx.workspaceId} and m.user_id=${request.requesterUserId} and (m.event_scope_id is null or m.event_scope_id=${eventId})) then 1 else 0 end)`));
    operations.push(db.execute(sql`insert into conference_admins(id,workspace_id,event_id,user_id,granted_by) select ${randomUUID()},${ctx.workspaceId},${eventId},m.user_id,${ctx.userId} from workspace_members m where m.workspace_id=${ctx.workspaceId} and m.user_id=${request.requesterUserId} and m.role='member' and (m.event_scope_id is null or m.event_scope_id=${eventId}) and ${pending} on conflict(event_id,user_id) do nothing`));
  }
  if(body.decision==='approved'&&request.kind==='attendee') {
    const guestId=`att_conf_access_${randomUUID()}`,registrationId=`reg_conf_access_${randomUUID()}`;
    if(ctx.eventScopeId){
      const check=await db.execute<{allowed:boolean}>(sql`select ${scopedConferenceContactsAllowed(ctx,eventId,[request.email])} as allowed`);
      if(!check.rows[0]?.allowed)throw new HttpError(403,"This email belongs to a person outside your assigned event. Ask the organization owner to review this request.");
    }
    operations.push(db.execute(sql`select 1/(case when exists(select 1 from events e where e.id=${eventId} and e.workspace_id=${ctx.workspaceId} and e.status in ('draft','published')) and not exists(select 1 from registrations r join guests g on g.id=r.guest_id where r.event_id=${eventId} and r.workspace_id=${ctx.workspaceId} and lower(trim(g.contact))=${request.email} and r.status<>'confirmed' and (r.ticket_order_id is not null or r.ticket_type_id is not null)) then 1 else 0 end)`));
    operations.push(db.execute(sql`insert into guests(id,workspace_id,name,contact) select ${guestId},${ctx.workspaceId},${request.name},${request.email} where ${pending} and not exists(select 1 from guests g where g.workspace_id=${ctx.workspaceId} and lower(trim(g.contact))=${request.email}) on conflict do nothing`));
    operations.push(db.execute(sql`select 1/(case when ${scopedConferenceContactsAllowed(ctx,eventId,[request.email],[guestId])} then 1 else 0 end)`));
    operations.push(db.execute(sql`insert into registrations(id,workspace_id,event_id,guest_id,status,quantity) select ${registrationId},${ctx.workspaceId},${eventId},g.id,'confirmed',1 from guests g where g.workspace_id=${ctx.workspaceId} and lower(trim(g.contact))=${request.email} and ${pending} and not exists(select 1 from registrations r join guests p on p.id=r.guest_id where r.event_id=${eventId} and r.workspace_id=${ctx.workspaceId} and lower(trim(p.contact))=${request.email}) order by g.created_at,g.id limit 1 on conflict(event_id,guest_id) do nothing`));
    operations.push(db.execute(sql`update registrations r set status='confirmed',updated_at=now() where r.event_id=${eventId} and r.workspace_id=${ctx.workspaceId} and r.status in ('pending','cancelled') and r.ticket_order_id is null and r.ticket_type_id is null and r.guest_id=(select g.id from guests g where g.workspace_id=${ctx.workspaceId} and lower(trim(g.contact))=${request.email} order by (exists(select 1 from registrations existing where existing.event_id=${eventId} and existing.guest_id=g.id)) desc,g.created_at,g.id limit 1) and ${pending}`));
    operations.push(db.execute(sql`select 1/(case when exists(select 1 from registrations r join guests g on g.id=r.guest_id where r.event_id=${eventId} and r.workspace_id=${ctx.workspaceId} and g.workspace_id=${ctx.workspaceId} and lower(trim(g.contact))=${request.email} and r.status='confirmed') then 1 else 0 end)`));
  }
  operations.push(db.execute(sql`update conference_access_requests q set status=${body.decision},revision=q.revision+1,reviewed_at=now(),reviewed_by=${ctx.userId},registration_id=case when q.kind='attendee' and ${body.decision}='approved' then (select r.id from registrations r join guests g on g.id=r.guest_id where r.event_id=${eventId} and r.workspace_id=${ctx.workspaceId} and lower(trim(g.contact))=q.email and r.status='confirmed' order by r.created_at,r.id limit 1) else q.registration_id end where q.id=${requestId} and q.workspace_id=${ctx.workspaceId} and q.event_id=${eventId} and q.status='pending' and q.revision=${body.revision}`));
  try{await db.batch(operations as [typeof operations[number],...typeof operations]);}
  catch(error){
    const [reviewed]=await db.select().from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.id,requestId),eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId))).limit(1);
    if(reviewed?.status===body.decision)return mapped(reviewed);
    const code=(error as {code?:string;cause?:{code?:string}}).cause?.code??(error as {code?:string}).code;if(code==='22012'||code==='23514')throw new HttpError(409,"The request, membership, event capacity or payment status changed. No approval was applied. Reload and review it again.");throw error;}
  const [saved]=await db.select().from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.id,requestId),eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId))).limit(1);
  if(!saved)throw new HttpError(404,"The reviewed request is no longer available.");
  return mapped(saved);
}
