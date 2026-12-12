import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, lookupUsers, type RequestContext } from "./auth.ts";
import { ownedConference } from "./conferenceWorkflow.ts";
import { requireConferenceOwner } from "./conferencePermissions.ts";
import { agendaSessions } from "./agendaStore.ts";
import { members, registrations } from "./repos.ts";
import { registrationExportTable } from "../data/registrationExport.ts";
import type { ConferenceDashboard, ConferenceReport, ConferenceRosterFilter, ConferenceRosterRow, ConferenceTeam, ConferenceTeamMember } from "../data/conferenceAdministration.ts";

const iso=(value:Date|string|null)=>value?new Date(value).toISOString():null;
export async function conferenceDashboard(ctx:RequestContext,eventId:string):Promise<ConferenceDashboard> {
  const {config}=await ownedConference(ctx,eventId);
  const [sessions,[counts],[requests]]=await Promise.all([
    agendaSessions(eventId,true),
    db.select({confirmed:sql<number>`count(*) filter(where ${s.registrations.status}='confirmed')::int`,people:sql<number>`coalesce(sum(${s.registrations.quantity}) filter(where ${s.registrations.status}='confirmed'),0)::int`,pending:sql<number>`count(*) filter(where ${s.registrations.status}='pending')::int`,checked:sql<number>`count(*) filter(where ${s.registrations.status}='confirmed' and ${s.registrations.checkedInAt} is not null)::int`,checkedPeople:sql<number>`coalesce(sum(${s.registrations.quantity}) filter(where ${s.registrations.status}='confirmed' and ${s.registrations.checkedInAt} is not null),0)::int`}).from(s.registrations).where(and(eq(s.registrations.workspaceId,ctx.workspaceId),eq(s.registrations.eventId,eventId))),
    db.select({pending:sql<number>`count(*)::int`}).from(s.conferenceAccessRequests).where(and(eq(s.conferenceAccessRequests.workspaceId,ctx.workspaceId),eq(s.conferenceAccessRequests.eventId,eventId),eq(s.conferenceAccessRequests.status,"pending"))),
  ]);
  return {eventId,timeZone:config.setupDraft!.timeZone,canManageAccess:ctx.role==='owner'&&!ctx.eventScopeId,confirmedRegistrations:Number(counts.confirmed),registeredPeople:Number(counts.people),pendingRegistrations:Number(counts.pending),checkedInRegistrations:Number(counts.checked),checkedInPeople:Number(counts.checkedPeople),sessionSignups:sessions.filter(session=>session.status==='published').reduce((sum,session)=>sum+session.reserved,0),pendingAccessRequests:Number(requests.pending),sessions,updatedAt:new Date().toISOString()};
}

async function rosterRows(ctx:RequestContext,eventId:string,raw:ConferenceRosterFilter={},all=false) {
  await ownedConference(ctx,eventId);
  const filter=z.object({sessionId:z.string().uuid().optional(),search:z.string().trim().max(200).optional(),status:z.enum(['confirmed','pending','cancelled','all']).optional(),offset:z.coerce.number().int().min(0).max(1000000).default(0)}).parse(raw);
  if(filter.sessionId){const [session]=await db.select({id:s.eventSessions.id}).from(s.eventSessions).where(and(eq(s.eventSessions.id,filter.sessionId),eq(s.eventSessions.eventId,eventId),eq(s.eventSessions.workspaceId,ctx.workspaceId))).limit(1);if(!session)throw new HttpError(404,"That session is not in this conference.");}
  const search=filter.search?`%${filter.search.replace(/[\\%_]/g,'\\$&')}%`:null;
  const selected=sql<ConferenceRosterRow['sessions']>`coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'startsAt',t.starts_at,'endsAt',t.ends_at,'room',t.room,'speaker',t.speaker) order by t.starts_at,t.id) from session_rsvps c join event_sessions t on t.id=c.session_id where c.registration_id=registrations.id and c.selected and t.status='published' and t.event_id=${eventId} and t.workspace_id=${ctx.workspaceId}), '[]'::jsonb)`;
  const query=db.select({registrationId:s.registrations.id,name:s.guests.name,email:s.guests.contact,status:s.registrations.status,quantity:s.registrations.quantity,organization:s.registrations.organization,segment:s.registrations.segment,registeredAt:s.registrations.registeredAt,checkedInAt:s.registrations.checkedInAt,invitationStatus:s.conferenceInvitations.status,sessions:selected}).from(s.registrations)
    .innerJoin(s.guests,and(eq(s.guests.id,s.registrations.guestId),eq(s.guests.workspaceId,ctx.workspaceId)))
    .leftJoin(s.conferenceInvitations,and(eq(s.conferenceInvitations.registrationId,s.registrations.id),eq(s.conferenceInvitations.eventId,eventId),eq(s.conferenceInvitations.workspaceId,ctx.workspaceId)))
    .where(and(eq(s.registrations.workspaceId,ctx.workspaceId),eq(s.registrations.eventId,eventId),filter.status==='all'?undefined:eq(s.registrations.status,filter.status??'confirmed'),filter.sessionId?sql`exists(select 1 from session_rsvps c where c.registration_id=registrations.id and c.session_id=${filter.sessionId} and c.selected)`:undefined,search?or(ilike(s.guests.name,search),ilike(s.guests.contact,search),ilike(s.registrations.organization,search)):undefined))
    .orderBy(asc(s.registrations.id)).$dynamic();
  const rows=all?await query:await query.limit(101).offset(filter.offset);
  const page=all?rows:rows.slice(0,100);
  return {rows:page.map(row=>({...row,email:row.email??'',organization:row.organization??'',segment:row.segment??'',registeredAt:iso(row.registeredAt)!,checkedInAt:iso(row.checkedInAt),sessions:row.sessions??[]})),nextOffset:!all&&rows.length>100?filter.offset+100:null};
}
export const conferenceRoster=(ctx:RequestContext,eventId:string,filter:ConferenceRosterFilter)=>rosterRows(ctx,eventId,filter);
export async function conferenceReport(ctx:RequestContext,eventId:string,rawKind:string):Promise<ConferenceReport> {
  const kind=z.enum(['registrations','sessions','checkins']).parse(rawKind);
  const {config}=await ownedConference(ctx,eventId),{rows}=await rosterRows(ctx,eventId,{status:'all'},true);
  const registrationRows=await registrations.listForEvent(ctx,eventId),table=registrationExportTable(registrationRows),common=table[0];
  const byId=new Map(registrationRows.map((row,index)=>[row.id,table[index+1]]));
  const cells=(row:ConferenceRosterRow)=>byId.get(row.registrationId)??common.map(()=>"");
  if(kind==='sessions')return {title:`${config.setupDraft!.title} - Session sign-ups`,headers:[...common,'Session ID','Session title','Starts at (UTC)','Ends at (UTC)','Room','Speaker','Event time zone'],rows:rows.filter(row=>row.status==='confirmed').flatMap(row=>row.sessions.map(session=>[...cells(row),session.id,session.title,iso(session.startsAt)!,iso(session.endsAt)!,session.room,session.speaker,config.setupDraft!.timeZone])),generatedAt:new Date().toISOString()};
  const selected=kind==='checkins'?rows.filter(row=>row.status==='confirmed'&&row.checkedInAt):rows;
  return {title:`${config.setupDraft!.title} - ${kind==='checkins'?'Event check-ins':'Registrations'}`,headers:[...common,'Selected sessions'],rows:selected.map(row=>[...cells(row),row.sessions.map(session=>session.title).join('; ')]),generatedAt:new Date().toISOString()};
}

export async function conferenceTeam(ctx:RequestContext,eventId:string):Promise<ConferenceTeam> {
  await ownedConference(ctx,eventId);const canManage=ctx.role==='owner'&&!ctx.eventScopeId;
  const assignments=await db.select().from(s.conferenceAdmins).where(and(eq(s.conferenceAdmins.workspaceId,ctx.workspaceId),eq(s.conferenceAdmins.eventId,eventId)));
  const ids=assignments.map(row=>row.userId);
  const rows=await db.select().from(s.workspaceMembers).where(and(eq(s.workspaceMembers.workspaceId,ctx.workspaceId),or(isNull(s.workspaceMembers.eventScopeId),eq(s.workspaceMembers.eventScopeId,eventId)),canManage?undefined:or(inArray(s.workspaceMembers.role,['owner','admin']),ids.length?inArray(s.workspaceMembers.userId,ids):sql`false`))).orderBy(asc(s.workspaceMembers.createdAt));
  const directory=await lookupUsers(rows.map(row=>row.userId));
  const active:ConferenceTeamMember[]=rows.map(row=>({userId:row.userId,role:row.role,status:'active',name:directory.get(row.userId)?.name??null,email:directory.get(row.userId)?.email??row.email,isSelf:row.userId===ctx.userId,joinedAt:row.createdAt.toISOString(),eventScopeId:row.eventScopeId,conferenceAdmin:row.role!=='member'||ids.includes(row.userId),assignmentId:assignments.find(assignment=>assignment.userId===row.userId)?.id??null}));
  const invites=canManage?await db.select().from(s.workspaceInvites).where(and(eq(s.workspaceInvites.workspaceId,ctx.workspaceId),isNull(s.workspaceInvites.acceptedAt),or(isNull(s.workspaceInvites.eventScopeId),eq(s.workspaceInvites.eventScopeId,eventId)))).orderBy(desc(s.workspaceInvites.createdAt)):[];
  return {canManage,rows:[...active,...invites.map(invite=>({userId:null,role:invite.role,status:'invited' as const,name:null,email:invite.email,isSelf:false,joinedAt:invite.createdAt.toISOString(),eventScopeId:invite.eventScopeId,conferenceAdmin:false,assignmentId:null}))]};
}
export async function setConferenceAdmin(ctx:RequestContext,eventId:string,raw:unknown):Promise<ConferenceTeam> {
  requireConferenceOwner(ctx);await ownedConference(ctx,eventId);
  const body=z.object({userId:z.string().min(1).max(200),enabled:z.boolean()}).strict().parse(raw);
  const [member]=await db.select().from(s.workspaceMembers).where(and(eq(s.workspaceMembers.workspaceId,ctx.workspaceId),eq(s.workspaceMembers.userId,body.userId),or(isNull(s.workspaceMembers.eventScopeId),eq(s.workspaceMembers.eventScopeId,eventId)))).limit(1);
  if(!member)throw new HttpError(404,"That person must first join this organization's event team.");
  if(member.role!=='member')throw new HttpError(409,"Organization owners and admins already have access. Manage their organization role in Settings.");
  if(body.enabled){
    const result=await db.execute(sql`insert into conference_admins(id,workspace_id,event_id,user_id,granted_by) select ${randomUUID()},${ctx.workspaceId},${eventId},m.user_id,${ctx.userId} from workspace_members m where m.workspace_id=${ctx.workspaceId} and m.user_id=${body.userId} and m.role='member' and (m.event_scope_id is null or m.event_scope_id=${eventId}) on conflict(event_id,user_id) do update set granted_by=conference_admins.granted_by returning id`);
    if(!result.rows.length)throw new HttpError(409,"Their team membership changed. Reload before granting access.");
  }
  else await db.delete(s.conferenceAdmins).where(and(eq(s.conferenceAdmins.workspaceId,ctx.workspaceId),eq(s.conferenceAdmins.eventId,eventId),eq(s.conferenceAdmins.userId,member.userId)));
  return conferenceTeam(ctx,eventId);
}
export async function inviteConferenceTeam(ctx:RequestContext,eventId:string,raw:unknown) {
  requireConferenceOwner(ctx);await ownedConference(ctx,eventId);
  const {email}=z.object({email:z.string().trim().email().max(320)}).strict().parse(raw);
  const result=await members.invite(ctx,email,'member',eventId);return {emailSent:result.emailSent};
}
