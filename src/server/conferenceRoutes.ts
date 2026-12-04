import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, type RequestContext } from "./auth.ts";
import * as workflow from "./conferenceWorkflow.ts";
import * as agenda from "./agendaStore.ts";
import * as community from "./conferenceCommunity.ts";
import * as feedback from "./conferenceFeedback.ts";
import { beginAttendeeGoogle, disconnectAttendeeGoogle, syncAttendeeGoogle } from "./attendeeGoogle.ts";
import { safelyQueueAttendeeCalendars } from "./attendeeCalendarJobs.ts";
import { attendeeCalendar } from "../data/attendeeAgenda.ts";
import * as administration from "./conferenceAdministration.ts";
import * as conferenceAccess from "./conferenceAccess.ts";
import * as conferenceImports from "./conferenceImports.ts";

const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json","cache-control":"no-store","referrer-policy":"no-referrer","x-robots-tag":"noindex"}});
const read=async(request:Request)=>{const raw=await request.text();if(raw.length>300000)throw new HttpError(413,"This draft is too large.");return raw?JSON.parse(raw):{};};
export async function publicConferenceRequest(segments:string[],method:string,request:Request):Promise<Response|null> {
  if(segments[0]!=='public'||segments[1]!=='agenda')return null;
  const [, ,role,id,action,child]=segments,access=request.headers.get('x-beebizy-agenda-access')??'';
  if(role==='events'&&id) {
    if(!action&&method==='GET')return json(await agenda.publicEventAgenda(id));
    if(action==='speakers'&&method==='GET'){
      const data=await agenda.publicEventAgenda(id);
      return json(await community.directory(data.event.id));
    }
    if(action==='join'&&method==='POST')return json(await conferenceAccess.requestConferenceEntry(id,await read(request),request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()??null),202);
    if(action==='access'&&method==='POST'){const body=z.object({email:z.string()}).parse(await read(request));return json(await agenda.requestAgendaAccess(id,body.email,request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()??null));}
  }
  if(role==='feeds'&&id&&method==='GET')return new Response(await agenda.attendeeFeed(id.replace(/\.ics$/,'')),{headers:{"content-type":"text/calendar; charset=utf-8","cache-control":"private, no-store","referrer-policy":"no-referrer","x-robots-tag":"noindex","content-disposition":"inline; filename=my-agenda.ics"}});
  if(role==='attendees'&&id) {
    if(!action&&method==='GET')return json(await agenda.attendeePortal(id,access));
    if(action==='community'){
      if(child==='draft'&&method==='GET')return json(await community.messageDraft(id,access));
      if(child==='draft'&&method==='PUT')return json(await community.messageDraft(id,access,await read(request)));
      if(!child&&method==='GET')return json(await community.communityState(id,access));
      if(!child&&method==='POST')return json(await community.communityWrite(id,access,await read(request)));
    }
    if(action==='choices'&&method==='PUT'){const body=z.object({sessionId:z.string().uuid(),selected:z.boolean()}).parse(await read(request));const result=await agenda.chooseAttendeeSession(id,access,body.sessionId,body.selected);await safelyQueueAttendeeCalendars(undefined,result.registrationId);return json(result.portal);}
    if(action==='google'&&method==='POST') {
      if(child==='connect')return json(await beginAttendeeGoogle(id,access));
      if(child==='disconnect'){await disconnectAttendeeGoogle(id,access);return json(await agenda.attendeePortal(id,access));}
      if(child==='sync'){
        const {registration}=await agenda.authorizeAgendaAccess(id,access);
        await db.update(s.attendeeCalendarConnections).set({wantedRevision:sql`${s.attendeeCalendarConnections.wantedRevision}+1`}).where(eq(s.attendeeCalendarConnections.registrationId,registration.id));
        await db.update(s.attendeeCalendarEvents).set({payloadHash:null}).where(sql`${s.attendeeCalendarEvents.connectionId} in (select id from attendee_calendar_connections where registration_id=${registration.id})`);
        await syncAttendeeGoogle(registration.id);return json(await agenda.attendeePortal(id,access));
      }
    }
    if(action==='calendar'&&method==='GET'){const portal=await agenda.attendeePortal(id,access);return json({calendar:attendeeCalendar(portal.event,portal.attendee.id,portal.sessions,portal.choices)});}
    if(action==='updates'&&method==='POST'){const body=z.object({ids:z.array(z.string().uuid()).max(100)}).parse(await read(request));await feedback.readConferenceAnnouncements(id,access,body.ids);return json({ok:true});}
    if(action==='ratings'&&child) {
      const sub=segments[6];
      if(!sub&&method==='GET')return json(await feedback.getConferenceRatingDraft(id,access,child));
      if(!sub&&method==='PUT')return json(await feedback.saveConferenceRatingDraft(id,access,child,await read(request)));
      if(sub==='submit'&&method==='POST'){const body=z.object({revision:z.number()}).parse(await read(request));return json(await feedback.submitConferenceRating(id,access,child,body.revision));}
    }
  }
  return json({error:"This conference action is not available."},404);
}
export async function authenticatedConferenceRequest(ctx:RequestContext,segments:string[],method:string,request:Request,rawBody:unknown):Promise<Response> {
  const [,id,action,child]=segments;
  if(!id&&method==='GET')return json(await workflow.listConferences(ctx));
  if(!id&&method==='POST')return json(await workflow.createConference(ctx,rawBody),201);
  if(id) {
    if(action==='speakers'&&method==='GET'){
      await workflow.ownedConference(ctx,id);
      return json((await db.select().from(s.conferencePeople).where(eq(s.conferencePeople.eventId,id))).filter(person=>person.speaker).map(({registrationId,speaker,title,bio,photo,sessionIds})=>({registrationId,speaker,title,bio,photo,sessionIds})));
    }
    if(action==='speakers'&&method==='PUT')return json(await community.publishSpeaker(ctx,id,rawBody));
    if(action==='staff-access') {
      if(method==='GET')return json(await conferenceAccess.myConferenceStaffRequest(ctx,id));
      if(method==='POST')return json(await conferenceAccess.requestConferenceStaffAccess(ctx,id,rawBody),202);
    }
    if(action==='dashboard'&&method==='GET')return json(await administration.conferenceDashboard(ctx,id));
    if(action==='attendees'&&method==='GET'){const q=new URL(request.url).searchParams;return json(await administration.conferenceRoster(ctx,id,{sessionId:q.get('sessionId')||undefined,search:q.get('search')||undefined,status:q.get('status')||undefined,offset:Number(q.get('offset')??0)}));}
    if(action==='reports'&&child&&method==='GET')return json(await administration.conferenceReport(ctx,id,child));
    if(action==='team') {
      if(!child&&method==='GET')return json(await administration.conferenceTeam(ctx,id));
      if(!child&&method==='PUT')return json(await administration.setConferenceAdmin(ctx,id,rawBody));
      if(child==='invite'&&method==='POST')return json(await administration.inviteConferenceTeam(ctx,id,rawBody));
    }
    if(action==='access-requests') {
      if(!child&&method==='GET')return json(await conferenceAccess.conferenceAccessQueue(ctx,id));
      if(child&&method==='PUT')return json(await conferenceAccess.reviewConferenceAccess(ctx,id,child,rawBody));
    }
    if(action==='imports') {
      if(method==='GET')return json(await conferenceImports.conferenceImportHistory(ctx,id));
      if(method==='POST')return json(await conferenceImports.importConferenceAttendees(ctx,id,rawBody),201);
    }
    if(!action&&method==='GET')return json(await workflow.conferenceWorkspace(ctx,id));
    if(!action&&method==='PUT')return json(await workflow.saveConference(ctx,id,rawBody));
    if(action==='publish'&&method==='POST'){const result=await workflow.publishConference(ctx,id,rawBody);await safelyQueueAttendeeCalendars(id);return json(result);}
    if(action==='preview'&&method==='GET')return json(await workflow.previewConference(ctx,id));
    if(action==='audience'&&method==='GET')return json(await workflow.conferenceAudience(ctx,id,Number(new URL(request.url).searchParams.get('offset')??0)));
    if(action==='invitations'&&method==='POST')return json(await workflow.inviteConferenceAttendees(ctx,id,rawBody));
    if(action==='updates') {
      if(!child&&method==='GET')return json(await feedback.listConferenceAnnouncements(ctx,id));
      if(child&&method==='PUT')return json(await feedback.publishConferenceAnnouncement(ctx,id,child,rawBody));
    }
    if(action==='ratings'&&method==='GET')return json(await feedback.conferenceRatingReport(ctx,id));
    if(action==='content') {
      if(!child&&method==='GET')return json(await workflow.conferenceContentRecord(ctx,id));
      if(!child&&method==='PUT')return json(await workflow.saveConferenceContent(ctx,id,rawBody));
      if(child==='publish'&&method==='POST'){await workflow.publishConference(ctx,id,rawBody);await safelyQueueAttendeeCalendars(id);return json(await workflow.conferenceContentRecord(ctx,id));}
    }

  }
  return json({error:"This conference action is not available."},404);
}
