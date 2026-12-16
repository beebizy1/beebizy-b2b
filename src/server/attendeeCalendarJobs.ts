import { QueueClient } from "@vercel/queue";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import { attendeeCalendarConnections as connections } from "./schema.ts";
import { syncAttendeeGoogle } from "./attendeeGoogle.ts";

export const attendeeCalendarQueue=new QueueClient();
export async function queueAttendeeCalendars(eventId?:string,registrationId?:string,afterId?:string) {
  const rows=await db.select().from(connections).where(and(eq(connections.enabled,true),sql`${connections.wantedRevision}>${connections.syncedRevision}`,eventId?eq(connections.eventId,eventId):undefined,registrationId?eq(connections.registrationId,registrationId):undefined,afterId?gt(connections.id,afterId):undefined)).orderBy(connections.id).limit(100);
  for(let offset=0;offset<rows.length;offset+=20)await Promise.all(rows.slice(offset,offset+20).map(row=>attendeeCalendarQueue.send("attendee-calendar-sync",{kind:"registration",registrationId:row.registrationId},{idempotencyKey:`${row.id}:${row.wantedRevision}:${Math.floor(Date.now()/600000)}`,retentionSeconds:1800})));
  if(rows.length===100)await attendeeCalendarQueue.send("attendee-calendar-sync",{kind:"scan",eventId,registrationId,afterId:rows.at(-1)!.id},{retentionSeconds:1800});
  return rows.length;
}
export async function safelyQueueAttendeeCalendars(eventId?:string,registrationId?:string) {
  try {return await queueAttendeeCalendars(eventId,registrationId);}catch{console.warn("ATTENDEE_CALENDAR_QUEUE_DEFERRED");return 0;}
}
export async function handleAttendeeCalendars(raw:unknown) {
  const job=z.object({kind:z.literal("registration"),registrationId:z.string().min(1).max(200)}).strict().safeParse(raw);
  if(job.success){
    await syncAttendeeGoogle(job.data.registrationId);
    const [pending]=await db.select({id:connections.id}).from(connections).where(and(eq(connections.registrationId,job.data.registrationId),eq(connections.enabled,true),sql`${connections.wantedRevision}>${connections.syncedRevision}`)).limit(1);
    if(pending)throw new Error("Calendar sync remains pending. Retry this managed connection.");return;
  }
  const scan=z.object({kind:z.literal("scan"),eventId:z.string().max(200).optional(),registrationId:z.string().max(200).optional(),afterId:z.string().max(200)}).strict().safeParse(raw);
  if(scan.success){await queueAttendeeCalendars(scan.data.eventId,scan.data.registrationId,scan.data.afterId);return;}
  const tick=z.object({name:z.literal("attendee-calendar-sync"),namespace:z.literal("default"),source:z.literal("static"),executionId:z.string().min(1),scheduleId:z.string().min(1),scheduledAt:z.string().datetime({offset:true})}).passthrough().parse(raw);
  const age=Date.now()-Date.parse(tick.scheduledAt);if(age>1800000||age< -300000)return;
  await queueAttendeeCalendars();
}
