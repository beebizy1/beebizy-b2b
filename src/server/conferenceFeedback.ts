import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, type RequestContext } from "./auth.ts";
import { authorizeAgendaAccess } from "./agendaStore.ts";
import { ownedConference } from "./conferenceWorkflow.ts";
import { announcementSchema, ratingValuesSchema, type ConferenceAnnouncement, type ConferenceRating } from "../data/conference.ts";
import { registrationGuestDraftSchema } from "../data/registrationGuestDraft.ts";

export async function attendeeAnnouncements(eventId:string,registrationId:string):Promise<ConferenceAnnouncement[]> {
  const rows=await db.select({a:s.conferenceAnnouncements,readAt:s.conferenceAnnouncementRecipients.readAt}).from(s.conferenceAnnouncements).leftJoin(s.conferenceAnnouncementRecipients,and(eq(s.conferenceAnnouncementRecipients.announcementId,s.conferenceAnnouncements.id),eq(s.conferenceAnnouncementRecipients.registrationId,registrationId))).where(and(eq(s.conferenceAnnouncements.eventId,eventId),sql`(${s.conferenceAnnouncements.sessionId} is null or exists(select 1 from session_rsvps where registration_id=${registrationId} and session_id=${s.conferenceAnnouncements.sessionId} and selected))`)).orderBy(desc(s.conferenceAnnouncements.publishedAt)).limit(100);
  return rows.map(({a,readAt})=>({...a,publishedAt:a.publishedAt.toISOString(),read:Boolean(readAt)}));
}
export async function listConferenceAnnouncements(ctx:RequestContext,eventId:string) {
  await ownedConference(ctx,eventId);
  return (await db.select().from(s.conferenceAnnouncements).where(eq(s.conferenceAnnouncements.eventId,eventId)).orderBy(desc(s.conferenceAnnouncements.publishedAt)).limit(100)).map(row=>({...row,publishedAt:row.publishedAt.toISOString(),read:false}));
}
export async function publishConferenceAnnouncement(ctx:RequestContext,eventId:string,id:string,raw:unknown) {
  await ownedConference(ctx,eventId);z.string().uuid().parse(id);const document=announcementSchema.parse(raw);
  if(document.sessionId){const [session]=await db.select({id:s.eventSessions.id}).from(s.eventSessions).where(and(eq(s.eventSessions.id,document.sessionId),eq(s.eventSessions.eventId,eventId),eq(s.eventSessions.workspaceId,ctx.workspaceId))).limit(1);if(!session)throw new HttpError(404,"That session is not available.");}
  await db.insert(s.conferenceAnnouncements).values({id,eventId,workspaceId:ctx.workspaceId,...document}).onConflictDoNothing();
  const [row]=await db.select().from(s.conferenceAnnouncements).where(and(eq(s.conferenceAnnouncements.id,id),eq(s.conferenceAnnouncements.eventId,eventId),eq(s.conferenceAnnouncements.workspaceId,ctx.workspaceId))).limit(1);
  if(!row)throw new HttpError(409,"This update could not be published.");
  return {...row,publishedAt:row.publishedAt.toISOString(),read:false};
}
export async function readConferenceAnnouncements(id:string,access:string,raw:unknown) {
  const {registration,event}=await authorizeAgendaAccess(id,access),ids=z.array(z.string().uuid()).max(100).parse(raw);
  const visible=new Set((await attendeeAnnouncements(event.id,registration.id)).map(row=>row.id));
  const rows=ids.filter(value=>visible.has(value)).map(announcementId=>({announcementId,registrationId:registration.id,readAt:new Date()}));
  if(rows.length)await db.insert(s.conferenceAnnouncementRecipients).values(rows).onConflictDoUpdate({target:[s.conferenceAnnouncementRecipients.announcementId,s.conferenceAnnouncementRecipients.registrationId],set:{readAt:new Date()}});
}
async function ratingAccess(id:string,access:string,sessionId:string) {
  z.string().uuid().parse(sessionId);const owner=await authorizeAgendaAccess(id,access);
  const [session]=await db.select({session:s.eventSessions}).from(s.eventSessions).innerJoin(s.sessionRsvps,and(eq(s.sessionRsvps.sessionId,s.eventSessions.id),eq(s.sessionRsvps.registrationId,owner.registration.id),eq(s.sessionRsvps.selected,true))).where(and(eq(s.eventSessions.id,sessionId),eq(s.eventSessions.eventId,owner.event.id),eq(s.eventSessions.workspaceId,owner.registration.workspaceId))).limit(1);
  if(!session)throw new HttpError(403,"Choose this session in My agenda before leaving feedback.");
  return {...owner,session:session.session};
}
export async function getConferenceRatingDraft(id:string,access:string,sessionId:string) {
  const {registration}=await ratingAccess(id,access,sessionId);
  return (await db.select({draft:s.conferenceRatings.draft}).from(s.conferenceRatings).where(and(eq(s.conferenceRatings.registrationId,registration.id),eq(s.conferenceRatings.sessionId,sessionId))).limit(1))[0]?.draft??null;
}
export async function saveConferenceRatingDraft(id:string,access:string,sessionId:string,raw:unknown) {
  const {registration}=await ratingAccess(id,access,sessionId),draft=registrationGuestDraftSchema.parse(raw);
  ratingValuesSchema.parse(draft.values);if(draft.revision>Date.now()+300000)throw new HttpError(400,"Your device clock is ahead. Your feedback stays on this device.");
  const [saved]=await db.insert(s.conferenceRatings).values({registrationId:registration.id,sessionId,draft,draftRevision:draft.revision}).onConflictDoUpdate({target:[s.conferenceRatings.registrationId,s.conferenceRatings.sessionId],set:{draft,draftRevision:draft.revision},where:sql`${s.conferenceRatings.draftRevision}<${draft.revision}`}).returning({draft:s.conferenceRatings.draft});
  return saved?.draft??await getConferenceRatingDraft(id,access,sessionId);
}
export async function submitConferenceRating(id:string,access:string,sessionId:string,revision:number):Promise<ConferenceRating> {
  const {registration,session}=await ratingAccess(id,access,sessionId);z.number().int().positive().parse(revision);
  if(session.startsAt.getTime()>Date.now())throw new HttpError(409,"You can rate this session once it starts. Your feedback draft is saved.");
  const draft=await getConferenceRatingDraft(id,access,sessionId);
  if(!draft||draft.discarded||draft.revision!==revision)throw new HttpError(409,"Your feedback draft changed. Review it before submitting.");
  const values=ratingValuesSchema.parse(draft.values);if(!values.sessionScore||(session.speaker&&!values.speakerScore))throw new HttpError(400,"Choose a rating for each question.");
  const published={sessionScore:Number(values.sessionScore),speakerScore:values.speakerScore?Number(values.speakerScore):null,comment:values.comment};
  const [saved]=await db.update(s.conferenceRatings).set({published,submittedAt:new Date()}).where(and(eq(s.conferenceRatings.registrationId,registration.id),eq(s.conferenceRatings.sessionId,sessionId),eq(s.conferenceRatings.draftRevision,revision))).returning();
  if(!saved)throw new HttpError(409,"Your feedback changed before submission. Review your draft.");
  return {sessionId,...published,submittedAt:saved.submittedAt!.toISOString()};
}
export async function attendeeRatings(eventId:string,registrationId:string) {
  return (await db.select({row:s.conferenceRatings}).from(s.conferenceRatings).innerJoin(s.eventSessions,eq(s.conferenceRatings.sessionId,s.eventSessions.id)).where(and(eq(s.eventSessions.eventId,eventId),eq(s.conferenceRatings.registrationId,registrationId),isNotNull(s.conferenceRatings.published)))).map(({row})=>({sessionId:row.sessionId,...row.published!,submittedAt:row.submittedAt!.toISOString()}));
}
export async function conferenceRatingReport(ctx:RequestContext,eventId:string) {
  await ownedConference(ctx,eventId);
  const rows=await db.select({row:s.conferenceRatings,name:s.guests.name}).from(s.conferenceRatings).innerJoin(s.eventSessions,eq(s.eventSessions.id,s.conferenceRatings.sessionId)).innerJoin(s.registrations,eq(s.registrations.id,s.conferenceRatings.registrationId)).innerJoin(s.guests,eq(s.guests.id,s.registrations.guestId)).where(and(eq(s.eventSessions.eventId,eventId),eq(s.registrations.workspaceId,ctx.workspaceId),isNotNull(s.conferenceRatings.published))).limit(2000);
  const feedback=rows.map(({row,name})=>({sessionId:row.sessionId,attendee:name,...row.published!,submittedAt:row.submittedAt!.toISOString()}));
  const summaries=[...new Set(feedback.map(row=>row.sessionId))].map(sessionId=>{const ratings=feedback.filter(row=>row.sessionId===sessionId),speakers=ratings.filter(row=>row.speakerScore!==null);return {sessionId,count:ratings.length,sessionAverage:ratings.reduce((a,b)=>a+b.sessionScore,0)/ratings.length,speakerAverage:speakers.length?speakers.reduce((a,b)=>a+b.speakerScore!,0)/speakers.length:null};});
  return {feedback,summaries};
}
