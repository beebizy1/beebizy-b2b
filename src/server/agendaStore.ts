import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { agendaAccessMessage, attendeeCalendar, type AgendaChoice, type AgendaEvent, type AgendaSession, type AttendeePortal } from "../data/attendeeAgenda.ts";
import { HttpError } from "./auth.ts";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { agendaFeedToken, agendaHash, agendaOrigin, agendaToken, attendeeGoogleConfigured } from "./agendaTokens.ts";
import { sendEmail } from "./notify.ts";
import { attendeeAnnouncements, attendeeRatings } from "./conferenceFeedback.ts";

const uuid=z.string().uuid();
type SessionRow=typeof s.eventSessions.$inferSelect;
export function agendaSession(row:SessionRow,reserved=0):AgendaSession {
  return {id:row.id,eventId:row.eventId,title:row.title,description:row.description,speaker:row.speaker,room:row.room,track:row.track,startsAt:row.startsAt.toISOString(),endsAt:row.endsAt.toISOString(),capacity:row.capacity,status:row.status as AgendaSession["status"],revision:row.revision,reserved,updatedAt:row.updatedAt.toISOString(),streamUrl:row.streamUrl};
}
export async function eventRecord(eventId:string,workspaceId?:string) {
  const [row]=await db.select({event:s.events,timeZone:s.workspaces.timeZone}).from(s.events).innerJoin(s.workspaces,eq(s.events.workspaceId,s.workspaces.id)).where(and(eq(s.events.id,eventId),workspaceId?eq(s.events.workspaceId,workspaceId):undefined)).limit(1);
  if(!row)throw new HttpError(404,"This event is not available.");
  return row;
}
export async function agendaEvent(eventId:string):Promise<AgendaEvent> {
  const {event,timeZone}=await eventRecord(eventId);
  if(!event.shareToken)throw new HttpError(404,"The attendee agenda is not shared.");
  return {id:event.id,title:event.title,timeZone:event.timeZone??timeZone,startsAt:event.startsAt.toISOString(),endsAt:event.endsAt?.toISOString()??null,imageUrl:event.imageUrl,registrationPath:`/e/${encodeURIComponent(event.shareToken)}`};
}
export async function agendaSessions(eventId:string,includeDrafts=false):Promise<AgendaSession[]> {
  // Keep the outer reference qualified. A column in a single-table select is
  // otherwise rendered as "id", which resolves to the inner registration ID.
  const rows=await db.select({session:s.eventSessions,reserved:sql<number>`(select count(*)::int from session_rsvps r inner join registrations a on a.id=r.registration_id where r.session_id=event_sessions.id and r.selected and a.status='confirmed')`}).from(s.eventSessions).where(and(eq(s.eventSessions.eventId,eventId),includeDrafts?undefined:sql`${s.eventSessions.status} <> 'draft'`)).orderBy(asc(s.eventSessions.startsAt),asc(s.eventSessions.id));
  return rows.map(r=>agendaSession(r.session,Number(r.reserved)));
}
export async function publicEventAgenda(shareToken:string) {
  const [row]=await db.select({id:s.events.id,status:s.events.status}).from(s.events).where(eq(s.events.shareToken,shareToken)).limit(1);
  if(!row||row.status!=='published')throw new HttpError(404,"This agenda link is no longer active.");
  const [published]=await db.select({content:s.conferenceContent.publishedDocument}).from(s.conferenceContent).where(and(eq(s.conferenceContent.eventId,row.id),sql`${s.conferenceContent.publishedRevision} is not null`)).limit(1);
  if(!published?.content)throw new HttpError(404,'This conference has not been published.');
  return {event:await agendaEvent(row.id),content:published.content,sessions:(await agendaSessions(row.id)).filter(session=>session.status==='published').map(session=>({...session,streamUrl:''}))};
}
export async function authorizeAgendaAccess(id:string,access:string) {
  uuid.parse(id);if(!access||access.length>200)throw new HttpError(404,"This private schedule link is not active.");
  const [row]=await db.select({grant:s.attendeeAgendaAccess,registration:s.registrations,guest:s.guests,event:s.events}).from(s.attendeeAgendaAccess)
    .innerJoin(s.registrations,and(eq(s.attendeeAgendaAccess.registrationId,s.registrations.id),eq(s.attendeeAgendaAccess.eventId,s.registrations.eventId),eq(s.attendeeAgendaAccess.workspaceId,s.registrations.workspaceId)))
    .innerJoin(s.guests,eq(s.registrations.guestId,s.guests.id)).innerJoin(s.events,eq(s.registrations.eventId,s.events.id))
    .where(and(eq(s.attendeeAgendaAccess.id,id),eq(s.attendeeAgendaAccess.tokenHash,agendaHash(access)),isNull(s.attendeeAgendaAccess.revokedAt),gt(s.attendeeAgendaAccess.expiresAt,new Date()),eq(s.registrations.status,"confirmed"))).limit(1);
  if(!row||!row.event.shareToken||!['published','cancelled','completed'].includes(row.event.status))throw new HttpError(404,"This private schedule link is not active. Request a new link from the event agenda.");
  return row;
}
export async function registrationChoices(registrationId:string):Promise<AgendaChoice[]> {
  const rows=await db.select().from(s.sessionRsvps).where(eq(s.sessionRsvps.registrationId,registrationId));
  return rows.map(row=>({...row,updatedAt:row.updatedAt.toISOString()}));
}
export async function attendeePortal(id:string,access:string):Promise<AttendeePortal> {
  const {registration,guest,event}=await authorizeAgendaAccess(id,access);
  const [sessions,choices,connections]=await Promise.all([agendaSessions(event.id),registrationChoices(registration.id),db.select().from(s.attendeeCalendarConnections).where(eq(s.attendeeCalendarConnections.registrationId,registration.id)).limit(1)]);
  const connection=connections[0];
  const [content]=await db.select({document:s.conferenceContent.publishedDocument}).from(s.conferenceContent).where(eq(s.conferenceContent.eventId,event.id)).limit(1);
  if(!content?.document)throw new HttpError(404,"This conference has not been published.");
  const [announcements,ratings]=await Promise.all([attendeeAnnouncements(event.id,registration.id),attendeeRatings(event.id,registration.id)]);
  return {event:await agendaEvent(event.id),content:content.document,announcements,ratings,sessions:event.status==='cancelled'?sessions.map(session=>({...session,status:'cancelled' as const})):sessions,choices,attendee:{id:registration.id,name:guest.name},feedPath:`/api/public/agenda/feeds/${agendaFeedToken(access)}.ics`,calendar:{configured:attendeeGoogleConfigured(),connected:Boolean(connection?.enabled),email:connection?.enabled?connection.googleEmail:null,pending:Boolean(connection?.enabled&&connection.wantedRevision>connection.syncedRevision),lastSyncedAt:connection?.lastSyncedAt?.toISOString()??null,error:connection?.lastError??null}};
}
/** Every RSVP and organizer edit uses this event lock in a multi-statement transaction.
 * Subsequent statements get a fresh READ COMMITTED snapshot after a competing writer. */
export async function chooseAttendeeSession(id:string,access:string,sessionId:string,selected:boolean) {
  uuid.parse(sessionId);const {grant,registration,event}=await authorizeAgendaAccess(id,access);
  if(event.status==='cancelled'||event.status==='completed')throw new HttpError(409,"This event is no longer accepting session changes.");
  const valid=sql`exists(select 1 from attendee_agenda_access a join registrations g on g.id=a.registration_id where a.id=${grant.id} and a.token_hash=${agendaHash(access)} and a.revoked_at is null and a.expires_at>now() and g.status='confirmed' and g.event_id=${event.id} and exists(select 1 from events e where e.id=g.event_id and e.workspace_id=g.workspace_id and e.status='published'))`;
  const available=sql`(${selected}=false or (t.status='published' and (t.capacity is null or (select count(*) from session_rsvps r join registrations a on a.id=r.registration_id where r.session_id=t.id and r.selected and a.status='confirmed' and r.registration_id<>${registration.id})<t.capacity) and not exists(select 1 from session_rsvps r join event_sessions other on other.id=r.session_id where r.registration_id=${registration.id} and r.selected and other.id<>t.id and other.status='published' and other.starts_at<t.ends_at and other.ends_at>t.starts_at)))`;
  const result=await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`attendee-agenda:${event.id}`},0))`),
    db.execute(sql`insert into session_rsvps(registration_id,session_id,selected) select ${registration.id},t.id,${selected} from event_sessions t where t.id=${sessionId} and t.event_id=${event.id} and t.workspace_id=${event.workspaceId} and (${valid}) and (${available}) on conflict(registration_id,session_id) do update set selected=excluded.selected,revision=session_rsvps.revision+1,updated_at=now() where session_rsvps.selected<>excluded.selected`),
    db.execute(sql`update attendee_calendar_connections set wanted_revision=wanted_revision+1,updated_at=now() where registration_id=${registration.id} and exists(select 1 from session_rsvps where registration_id=${registration.id} and session_id=${sessionId} and selected=${selected})`),
    db.execute<{selected:boolean}>(sql`select selected from session_rsvps where registration_id=${registration.id} and session_id=${sessionId}`),
  ]);
  if(result[3].rows[0]?.selected!==selected)throw new HttpError(409,"That session is full, unavailable, or overlaps a session in My schedule. Refresh the agenda to choose another session.");
  return {registrationId:registration.id,portal:await attendeePortal(id,access)};
}
export async function createAgendaAccess(registrationId:string) {
  const [registration]=await db.select().from(s.registrations).where(and(eq(s.registrations.id,registrationId),eq(s.registrations.status,"confirmed"))).limit(1);
  if(!registration)throw new HttpError(404,"A confirmed event registration is required.");
  const {event}=await eventRecord(registration.eventId);const id=randomUUID(),access=agendaToken();
  await db.insert(s.attendeeAgendaAccess).values({id,eventId:event.id,workspaceId:registration.workspaceId,registrationId,tokenHash:agendaHash(access),feedHash:agendaHash(agendaFeedToken(access)),expiresAt:new Date(Math.max(Date.now()+7*86400000,(event.endsAt??event.startsAt).getTime()+30*86400000))});
  return {id,access};
}
export async function throttleAgendaRequest(key:string,limit:number) {
  const result=await db.execute(sql`insert into attendee_agenda_requests(key) values(${key}) on conflict(key) do update set attempts=case when attendee_agenda_requests.window_at<now()-interval '1 hour' then 1 else attendee_agenda_requests.attempts+1 end,window_at=case when attendee_agenda_requests.window_at<now()-interval '1 hour' then now() else attendee_agenda_requests.window_at end where attendee_agenda_requests.window_at<now()-interval '1 hour' or attendee_agenda_requests.attempts<${limit} returning key`);
  return result.rows.length>0;
}
export async function requestAgendaAccess(shareToken:string,rawEmail:string,ip:string|null) {
  const email=z.string().trim().email().max(320).parse(rawEmail).toLowerCase();
  const shared=await publicEventAgenda(shareToken);
  if(!process.env.RESEND_API_KEY?.trim()||!(process.env.EMAIL_FROM?.trim()||process.env.MAIL_FROM?.trim()))throw new HttpError(503,"Email delivery is unavailable right now. Please contact the event organizer for your private schedule link.");
  if(!await throttleAgendaRequest(agendaHash(`agenda-email:${shared.event.id}:${email}`),3)||(ip&&!await throttleAgendaRequest(agendaHash(`agenda-ip:${ip}`),20)))return {message:agendaAccessMessage};
  const [row]=await db.select({registrationId:s.registrations.id,name:s.guests.name}).from(s.registrations).innerJoin(s.guests,eq(s.registrations.guestId,s.guests.id)).where(and(eq(s.registrations.eventId,shared.event.id),eq(s.registrations.status,"confirmed"),sql`lower(trim(${s.guests.contact}))=${email}`)).limit(1);
  if(row){
    const grant=await createAgendaAccess(row.registrationId);
    const outcome=await sendEmail({to:email,subject:`Your schedule - ${shared.event.title.replace(/[\r\n]/g,' ')}`,text:`Hi ${row.name},\n\nChoose your sessions for ${shared.event.title}:\n${agendaOrigin()}/agenda/${grant.id}#access=${grant.access}\n\nThis private link opens only your personal schedule. Keep it to yourself.`,idempotencyKey:`attendee-agenda-${grant.id}`});
    if(outcome.status!=="sent")console.warn("ATTENDEE_AGENDA_LINK_NOT_SENT",grant.id,outcome.status);
  }
  return {message:agendaAccessMessage};
}
export async function attendeeFeed(feedToken:string):Promise<string> {
  if(!/^[a-f0-9]{64}$/.test(feedToken))throw new HttpError(404,"Calendar subscription not found.");
  const [row]=await db.select({grant:s.attendeeAgendaAccess,registration:s.registrations,event:s.events}).from(s.attendeeAgendaAccess).innerJoin(s.registrations,and(eq(s.attendeeAgendaAccess.registrationId,s.registrations.id),eq(s.attendeeAgendaAccess.eventId,s.registrations.eventId))).innerJoin(s.events,eq(s.registrations.eventId,s.events.id)).where(and(eq(s.attendeeAgendaAccess.feedHash,agendaHash(feedToken)),isNull(s.attendeeAgendaAccess.revokedAt),gt(s.attendeeAgendaAccess.expiresAt,new Date()))).limit(1);
  if(!row||!row.event.shareToken)throw new HttpError(404,"Calendar subscription not found.");
  const sessions=await agendaSessions(row.event.id);const choices=await registrationChoices(row.registration.id);
  return attendeeCalendar(await agendaEvent(row.event.id),row.registration.id,sessions,choices.map(c=>({...c,selected:c.selected&&row.registration.status==='confirmed'&&row.event.status!=='cancelled'})));
}
