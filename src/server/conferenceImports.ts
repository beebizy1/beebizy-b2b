import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, type RequestContext } from "./auth.ts";
import { ownedConference } from "./conferenceWorkflow.ts";
import { scopedConferenceContactsAllowed } from "./conferencePermissions.ts";
import { syncHubSpotRegistrationIfEnabled } from "./hubspot.ts";
import { conferenceImportMetadataSchema, type ConferenceImportRecord } from "../data/conferenceAdministration.ts";

const importRow=z.object({eventId:z.string().min(1).max(200),name:z.string().trim().min(1).max(200),contact:z.string().trim().max(320).nullish(),notes:z.string().max(10000).nullish(),status:z.enum(['pending','confirmed','cancelled']).default('confirmed'),segment:z.string().trim().max(120).nullish(),organization:z.string().trim().max(120).nullish(),quantity:z.number().int().min(1).max(10000).default(1),importedFields:z.array(z.object({label:z.string().max(200),value:z.string().max(20000)})).max(200).default([])}).strict();
function receipt(row:typeof s.conferenceImportBatches.$inferSelect):ConferenceImportRecord {
  return {id:row.id,eventId:row.eventId,fileName:row.fileName,status:z.enum(['completed','failed']).parse(row.status),rowCount:row.rowCount,importedCount:row.importedCount,peopleCount:row.peopleCount,skippedCount:row.skippedCount,attempts:row.attempts,error:row.error,createdAt:row.createdAt.toISOString(),updatedAt:row.updatedAt.toISOString()};
}
export async function conferenceImportHistory(ctx:RequestContext,eventId:string) {
  await ownedConference(ctx,eventId);
  return (await db.select().from(s.conferenceImportBatches).where(and(eq(s.conferenceImportBatches.workspaceId,ctx.workspaceId),eq(s.conferenceImportBatches.eventId,eventId))).orderBy(desc(s.conferenceImportBatches.createdAt))).map(receipt);
}
export async function importConferenceAttendees(ctx:RequestContext,eventId:string,raw:unknown):Promise<ConferenceImportRecord> {
  const {event}=await ownedConference(ctx,eventId);
  const body=conferenceImportMetadataSchema.extend({rows:z.array(importRow).min(1).max(2000)}).strict().parse(raw);
  if(body.rows.some(row=>row.eventId!==eventId))throw new HttpError(400,"Every imported person must belong to this conference.");
  const contacts=new Set<string>();
  const normalized=body.rows.map(row=>{
    const contact=row.contact?.trim().toLowerCase()||null;
    if(contact){if(!z.string().email().safeParse(contact).success)throw new HttpError(400,"Every email must be valid, or left empty.");if(contacts.has(contact))throw new HttpError(400,"An email appears more than once in this file. Review duplicate rows before importing.");contacts.add(contact);}
    return {name:row.name,contact,notes:row.notes??null,status:row.status,segment:row.segment||null,organization:row.organization||null,quantity:row.quantity,importedFields:row.importedFields.map(field=>({label:field.label,value:field.value}))};
  });
  if(ctx.eventScopeId){
    const check=await db.execute<{allowed:boolean}>(sql`select ${scopedConferenceContactsAllowed(ctx,eventId,[...contacts])} as allowed`);
    if(!check.rows[0]?.allowed)throw new HttpError(403,"An email already belongs to your organization's directory outside this event. Ask the organization owner to import this list.");
  }
  const contentHash=createHash('sha256').update(JSON.stringify({eventId,rows:normalized})).digest('hex');
  const read=async()=> (await db.select().from(s.conferenceImportBatches).where(and(eq(s.conferenceImportBatches.id,body.id),eq(s.conferenceImportBatches.workspaceId,ctx.workspaceId),eq(s.conferenceImportBatches.eventId,eventId))).limit(1))[0];
  const previous=await read();
  if(previous&&previous.contentHash!==contentHash)throw new HttpError(409,"This batch was already used for different rows. Start a new import batch after reviewing the file.");
  if(previous?.status==='completed')return receipt(previous);
  const input=normalized.map(row=>({guest_id:`att_conf_import_${randomUUID()}`,registration_id:`reg_conf_import_${randomUUID()}`,name:row.name,contact:row.contact,notes:row.notes,status:row.status,segment:row.segment,organization:row.organization,quantity:row.quantity,imported_fields:row.importedFields}));
  const inputJson=JSON.stringify(input),ids=JSON.stringify(input.map(row=>row.registration_id));
  const columns=sql`("guest_id" text,"registration_id" text,name text,contact text,notes text,status text,segment text,organization text,quantity integer,imported_fields jsonb)`;
  const newRows=sql`select id,quantity from registrations where workspace_id=${ctx.workspaceId} and event_id=${eventId} and id in(select jsonb_array_elements_text(${ids}::jsonb))`;
  try {
    await db.batch([
      db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`conference-import:${body.id}`},0))`),
      db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`attendee-agenda:${eventId}`},0))`),
      db.execute(sql`select 1/(case when not exists(select 1 from conference_import_batches b where b.id=${body.id} and (b.workspace_id<>${ctx.workspaceId} or b.event_id<>${eventId} or b.content_hash<>${contentHash} or b.status='completed')) then 1 else 0 end)`),
      db.execute(sql`insert into guests(id,workspace_id,name,contact,notes) select i.guest_id,${ctx.workspaceId},i.name,i.contact,i.notes from jsonb_to_recordset(${inputJson}::jsonb) as i${columns} where i.contact is null or not exists(select 1 from guests g where g.workspace_id=${ctx.workspaceId} and lower(trim(g.contact))=i.contact) on conflict do nothing`),
      db.execute(sql`select 1/(case when ${scopedConferenceContactsAllowed(ctx,eventId,[...contacts],input.map(row=>row.guest_id))} then 1 else 0 end)`),
      db.execute(sql`insert into registrations(id,workspace_id,event_id,guest_id,status,segment,organization,quantity,imported_fields) select i.registration_id,${ctx.workspaceId},${eventId},g.id,i.status::registration_status,i.segment,i.organization,i.quantity,i.imported_fields from jsonb_to_recordset(${inputJson}::jsonb) as i${columns} join lateral(select p.id from guests p where p.workspace_id=${ctx.workspaceId} and ((i.contact is null and p.id=i.guest_id) or (i.contact is not null and lower(trim(p.contact))=i.contact)) order by p.created_at,p.id limit 1) g on true where not exists(select 1 from registrations r where r.event_id=${eventId} and r.guest_id=g.id) on conflict(event_id,guest_id) do nothing`),
      db.execute(sql`insert into conference_import_batches(id,workspace_id,event_id,imported_by,file_name,content_hash,status,row_count,imported_count,people_count,skipped_count,registration_ids) select ${body.id},${ctx.workspaceId},${eventId},${ctx.userId},${body.fileName},${contentHash},'completed',${input.length},count(*)::int,coalesce(sum(n.quantity),0)::int,${input.length}-count(*)::int,coalesce(jsonb_agg(n.id),'[]'::jsonb) from (${newRows}) n on conflict(id) do update set status='completed',imported_count=excluded.imported_count,people_count=excluded.people_count,skipped_count=excluded.skipped_count,registration_ids=excluded.registration_ids,error=null,attempts=conference_import_batches.attempts+1,updated_at=now() where conference_import_batches.workspace_id=${ctx.workspaceId} and conference_import_batches.event_id=${eventId} and conference_import_batches.content_hash=${contentHash} and conference_import_batches.status='failed'`),
    ]);
  } catch(error) {
    const saved=await read();
    if(saved?.status==='completed'&&saved.contentHash===contentHash)return receipt(saved);
    if(saved&&saved.contentHash!==contentHash)throw new HttpError(409,"This batch already belongs to different rows. Start a new batch.");
    const code=(error as {code?:string;cause?:{code?:string}}).cause?.code??(error as {code?:string}).code;
    const message=code==='23514'?"The event is at capacity, or a row is outside the allowed limits. No rows were imported.":code==='22012'?"This batch changed or another import completed it. Reload the import history.":"The import failed. No attendee rows were added. Your reviewed file is still kept so you can retry.";
    await db.insert(s.conferenceImportBatches).values({id:body.id,workspaceId:ctx.workspaceId,eventId,importedBy:ctx.userId,fileName:body.fileName,contentHash,status:'failed',rowCount:input.length,error:message}).onConflictDoUpdate({target:s.conferenceImportBatches.id,set:{status:'failed',error:message,attempts:sql`${s.conferenceImportBatches.attempts}+1`,updatedAt:new Date()},setWhere:and(eq(s.conferenceImportBatches.workspaceId,ctx.workspaceId),eq(s.conferenceImportBatches.eventId,eventId),eq(s.conferenceImportBatches.contentHash,contentHash),eq(s.conferenceImportBatches.status,'failed'))});
    throw new HttpError(409,message);
  }
  const saved=await read();
  if(!saved||saved.status!=='completed')throw new HttpError(409,"The import receipt could not be confirmed. Reload the history before retrying.");
  // Preserve the existing registration-to-HubSpot behavior only when configured.
  if(event.hubspotSyncEnabled)for(const id of saved.registrationIds){
    try{await syncHubSpotRegistrationIfEnabled(ctx.workspaceId,id);}catch(error){console.warn('CONFERENCE_IMPORT_HUBSPOT_RETRY_REQUIRED',id,error instanceof Error?error.message:'Unknown sync error');}
  }
  return receipt(saved);
}
