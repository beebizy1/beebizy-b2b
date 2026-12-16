import { z } from "zod";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, type RequestContext } from "./auth.ts";
import { ownedConference } from "./conferenceWorkflow.ts";
import { authorizeAgendaAccess, throttleAgendaRequest } from "./agendaStore.ts";
import { agendaHash } from "./agendaTokens.ts";
import { communityInput, speakerInput, type CommunityPost, type PersonCard } from "../data/conferenceCommunity.ts";
import { registrationGuestDraftSchema } from "../data/registrationGuestDraft.ts";

export async function directory(eventId:string, viewer?:string):Promise<PersonCard[]> {
  const result=await db.execute<PersonCard & Record<string,unknown>>(sql`
    select p.id,g.name,case when p.speaker then p.title else '' end as title,
    case when p.speaker then p.bio else '' end as bio,case when p.speaker then p.photo else '' end as photo,
    (p.registration_id is not distinct from ${viewer??null}::text) as self,p.speaker,(p.networking and ${viewer??null}::text is not null) as networking,case when p.speaker then p.session_ids else '[]'::jsonb end as "sessionIds"
    from conference_people p join registrations r on r.id=p.registration_id and r.event_id=p.event_id
    join guests g on g.id=r.guest_id and g.workspace_id=r.workspace_id
    where p.event_id=${eventId} and r.status='confirmed' and
    (p.speaker or (p.networking and exists(select 1 from conference_people me where me.registration_id=${viewer??null} and me.event_id=p.event_id and me.networking)))
    order by g.name,p.id`);
  return result.rows;
}

export async function publishSpeaker(ctx:RequestContext,eventId:string,raw:unknown) {
  await ownedConference(ctx,eventId);
  const {input,original}=z.object({input:speakerInput,original:speakerInput.nullable()}).strict().parse(raw);
  if(original&&original.registrationId!==input.registrationId)throw new HttpError(400,"Review the selected speaker.");
  const expected=original?sql`conference_people.speaker=${original.speaker} and conference_people.title=${original.title} and conference_people.bio=${original.bio} and conference_people.photo=${original.photo} and conference_people.session_ids=${JSON.stringify(original.sessionIds)}::jsonb`:sql`not conference_people.speaker`;
  const result=await db.execute(sql`
    insert into conference_people(id,event_id,registration_id,speaker,title,bio,photo,session_ids)
    select ${randomUUID()},r.event_id,r.id,${input.speaker},${input.title},${input.bio},${input.photo},${JSON.stringify(input.sessionIds)}::jsonb
    from registrations r where r.id=${input.registrationId} and r.event_id=${eventId} and r.workspace_id=${ctx.workspaceId} and r.status='confirmed'
    and not exists(select 1 from jsonb_array_elements_text(${JSON.stringify(input.sessionIds)}::jsonb) j where not exists(select 1 from event_sessions t where t.event_id=r.event_id and t.id=j.value and t.status='published'))
    on conflict(registration_id) do update set speaker=excluded.speaker,title=excluded.title,bio=excluded.bio,photo=excluded.photo,session_ids=excluded.session_ids where ${expected} returning id`);
  if(!result.rows.length)throw new HttpError(409,"This speaker or session changed. Reopen the saved speaker and review your edits.");
  return {ok:true};
}

export async function communityState(id:string,access:string) {
  const {event,registration}=await authorizeAgendaAccess(id,access);
  const me=registration.id;
  const [people,profile,posts]=await Promise.all([
    directory(event.id,me),
    db.select().from(s.conferencePeople).where(eq(s.conferencePeople.registrationId,me)).limit(1),
    db.execute<CommunityPost & Record<string,unknown>>(sql`
      select m.id,g.name,m.body,m.created_at as "createdAt",m.author=${me} as mine,
        m.session_id as "sessionId",m.parent,p.id as peer,peer_guest.name as "peerName"
      from conference_posts m join registrations r on r.id=m.author join guests g on g.id=r.guest_id
      left join conference_people p on p.event_id=m.event_id and p.registration_id=case when m.recipient is null then null when m.author=${me} then m.recipient else m.author end
      left join registrations peer_reg on peer_reg.id=p.registration_id left join guests peer_guest on peer_guest.id=peer_reg.guest_id
      where m.event_id=${event.id} and (m.recipient is null or m.author=${me} or m.recipient=${me})
      order by m.created_at,m.id`),
  ]);
  return {networking:profile[0]?.networking??false,people,posts:posts.rows};
}

export async function communityWrite(id:string,access:string,raw:unknown) {
  const {event,registration}=await authorizeAgendaAccess(id,access);
  if(event.status!=='published')throw new HttpError(409,"This event is closed for new messages.");
  const me=registration.id,input=communityInput.parse(raw);
  if(input.kind==='networking'){
    await db.insert(s.conferencePeople).values({id:randomUUID(),eventId:event.id,registrationId:me,networking:input.enabled})
      .onConflictDoUpdate({target:s.conferencePeople.registrationId,set:{networking:input.enabled}});
    return {ok:true};
  }
  if(input.peer&&(input.parent||input.sessionId))throw new HttpError(400,"Choose one conversation.");
  const [prior]=await db.select().from(s.conferencePosts).where(and(eq(s.conferencePosts.id,input.id),eq(s.conferencePosts.author,me))).limit(1);
  async function replay(row:typeof s.conferencePosts.$inferSelect){
    const [target]=row.recipient?await db.select({id:s.conferencePeople.id}).from(s.conferencePeople).where(eq(s.conferencePeople.registrationId,row.recipient)):[];
    if(input.kind!=="post"||row.eventId!==event.id||row.body!==input.body||row.parent!==input.parent||row.sessionId!==input.sessionId||(target?.id??null)!==input.peer)throw new HttpError(409,"A different message was already sent from this draft. Review the thread before sending a new message.");
    return {ok:true};
  }
  if(prior)return replay(prior);
  if(!await throttleAgendaRequest(agendaHash('conference-social:'+me),120))throw new HttpError(429,"Please wait before posting again.");
  await db.insert(s.conferencePeople).values({id:randomUUID(),eventId:event.id,registrationId:me}).onConflictDoNothing();
  const result=await db.execute(sql`
    insert into conference_posts(id,event_id,author,recipient,session_id,parent,body)
    select ${input.id},mine.event_id,mine.registration_id,other.registration_id,${input.sessionId},${input.parent},${input.body}
    from conference_people mine left join conference_people other on other.id=${input.peer} and other.event_id=mine.event_id
    where mine.registration_id=${me} and mine.event_id=${event.id}
    and (${input.peer}::text is null or (other.registration_id<>mine.registration_id
      and exists(select 1 from registrations recv where recv.id=other.registration_id and recv.status='confirmed' and recv.event_id=mine.event_id)
      and (other.speaker or (mine.networking and other.networking) or (mine.speaker and exists(select 1 from conference_posts received where received.author=other.registration_id and received.recipient=mine.registration_id and received.event_id=mine.event_id)))))
    and (${input.sessionId}::text is null or exists(select 1 from event_sessions t where t.id=${input.sessionId} and t.event_id=mine.event_id and t.status='published'))
    and (${input.parent}::text is null or exists(select 1 from conference_posts root where root.id=${input.parent} and root.event_id=mine.event_id and root.recipient is null and root.parent is null and root.session_id is not distinct from ${input.sessionId}::text))
    on conflict(id) do nothing returning id`);
  if(!result.rows.length){
    const [duplicate]=await db.select().from(s.conferencePosts).where(and(eq(s.conferencePosts.id,input.id),eq(s.conferencePosts.author,me)));
    if(duplicate)return replay(duplicate);
    throw new HttpError(409,"This conversation is unavailable. Refresh and try again.");
  }
  return {ok:true};
}

export async function messageDraft(id:string,access:string,raw?:unknown){
  const {event,registration}=await authorizeAgendaAccess(id,access);
  const userId='attendee:'+registration.id,key='community:'+event.id;
  if(raw!==undefined){
    const draft=registrationGuestDraftSchema.parse(raw);
    if(draft.revision>Date.now()+300000)throw new HttpError(400,"Check your device clock.");
    await db.insert(s.operatorDrafts).values({userId,key,draft}).onConflictDoUpdate({target:[s.operatorDrafts.userId,s.operatorDrafts.key],set:{draft,updatedAt:new Date()},setWhere:sql`(${s.operatorDrafts.draft}->>'revision')::bigint < ${draft.revision}`});
  }
  const [saved]=await db.select().from(s.operatorDrafts).where(and(eq(s.operatorDrafts.userId,userId),eq(s.operatorDrafts.key,key))).limit(1);
  return saved?.draft??null;
}
