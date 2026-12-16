import { createHash } from "node:crypto";
import type { AgendaEvent, AgendaSession } from "../data/attendeeAgenda.ts";

export interface ManagedGoogleEvent {id?:string;status?:string;extendedProperties?:{private?:Record<string,string>}}
export const managedGoogleId=(registrationId:string,sessionId:string,generation:number)=>createHash("sha256").update(`beebizy-attendee:${registrationId}:${sessionId}:${generation}`).digest("hex");
export function googleSessionPayload(event:AgendaEvent,session:AgendaSession,registrationId:string) {
  return {summary:session.title,description:[session.description,session.speaker?`Speaker: ${session.speaker}`:"",`Event: ${event.title}`].filter(Boolean).join("\n\n"),location:session.room,
    start:{dateTime:session.startsAt,timeZone:event.timeZone},end:{dateTime:session.endsAt,timeZone:event.timeZone},
    extendedProperties:{private:{beebizyAttendee:registrationId,beebizySession:session.id}},status:"confirmed"};
}
export function isOwnedGoogleEvent(event:ManagedGoogleEvent,registrationId:string,sessionId:string):boolean {
  return event.extendedProperties?.private?.beebizyAttendee===registrationId&&event.extendedProperties?.private?.beebizySession===sessionId;
}
export async function attendeeGoogleRequest(token:string,id:string|null,method="GET",body?:unknown):Promise<{status:number;event:ManagedGoogleEvent|null}> {
  const response=await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events${id?`/${encodeURIComponent(id)}`:""}?sendUpdates=none`,{
    method,headers:{authorization:`Bearer ${token}`,"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000),
  });
  if([404,409,410].includes(response.status))return {status:response.status,event:null};
  if(!response.ok)throw new Error(response.status===401||response.status===403?"Google Calendar access needs reconnecting. Your agenda is still saved.":`Google Calendar is temporarily unavailable (${response.status}). Your agenda is still saved; syncing will retry.`);
  return {status:response.status,event:response.status===204?null:await response.json() as ManagedGoogleEvent};
}
