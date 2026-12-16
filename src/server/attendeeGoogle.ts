import { randomUUID, createHash } from "node:crypto";
import { and, eq, isNull, gt, or, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError } from "./auth.ts";
import { agendaEvent, agendaSessions, authorizeAgendaAccess, registrationChoices } from "./agendaStore.ts";
import { agendaHash, agendaOrigin, agendaToken, attendeeGoogleConfig, readAttendeeCalendarState, signAttendeeCalendarState } from "./agendaTokens.ts";
import { openToken, sealToken } from "./googleCalendar.ts";
import { attendeeGoogleRequest, googleSessionPayload, isOwnedGoogleEvent, managedGoogleId } from "./attendeeGoogleProvider.ts";

const tokenSchema=z.object({access_token:z.string().min(1),refresh_token:z.string().optional(),scope:z.string().optional()});
async function tokens(body:Record<string,string>) {
  const config=attendeeGoogleConfig();
  const response=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({client_id:config.clientId,client_secret:config.clientSecret,...body}),signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error("Google authorization failed. Reconnect Google Calendar from My agenda.");
  return tokenSchema.parse(await response.json());
}
export async function beginAttendeeGoogle(id:string,access:string) {
  await authorizeAgendaAccess(id,access);const config=attendeeGoogleConfig();
  const nonce=agendaToken(),expiresAt=Date.now()+10*60000;
  await db.update(s.attendeeAgendaAccess).set({oauthNonceHash:agendaHash(nonce),oauthExpiresAt:new Date(expiresAt)}).where(and(eq(s.attendeeAgendaAccess.id,id),eq(s.attendeeAgendaAccess.tokenHash,agendaHash(access)),isNull(s.attendeeAgendaAccess.revokedAt)));
  const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search=new URLSearchParams({client_id:config.clientId,redirect_uri:config.redirectUri,response_type:"code",scope:"openid email https://www.googleapis.com/auth/calendar.events.owned",access_type:"offline",prompt:"consent select_account",state:signAttendeeCalendarState({accessId:id,nonce,expiresAt},config.key)}).toString();
  return {url:url.toString()};
}
export async function finishAttendeeGoogle(request:Request) {
  const url=new URL(request.url),config=attendeeGoogleConfig();
  const state=readAttendeeCalendarState(url.searchParams.get("state")??"",config.key);
  const [grant]=await db.update(s.attendeeAgendaAccess).set({oauthNonceHash:null,oauthExpiresAt:null}).where(and(eq(s.attendeeAgendaAccess.id,state.accessId),eq(s.attendeeAgendaAccess.oauthNonceHash,agendaHash(state.nonce)),gt(s.attendeeAgendaAccess.oauthExpiresAt,new Date()),gt(s.attendeeAgendaAccess.expiresAt,new Date()),isNull(s.attendeeAgendaAccess.revokedAt),sql`exists(select 1 from registrations r where r.id=${s.attendeeAgendaAccess.registrationId} and r.event_id=${s.attendeeAgendaAccess.eventId} and r.status='confirmed')`)).returning();
  if(!grant)throw new HttpError(400,"This Google connection was already used or expired. Start again from My agenda.");
  const destination=new URL(`/agenda/${grant.id}`,agendaOrigin());
  try {
    const code=url.searchParams.get("code");if(!code||url.searchParams.has("error"))throw new Error("Google connection was not approved.");
    const token=await tokens({code,redirect_uri:config.redirectUri,grant_type:"authorization_code"});
    if(token.scope&&!token.scope.split(" ").some(scope=>["https://www.googleapis.com/auth/calendar.events.owned","https://www.googleapis.com/auth/calendar.events","https://www.googleapis.com/auth/calendar"].includes(scope)))throw new Error("Calendar permission was not approved.");
    const response=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{authorization:`Bearer ${token.access_token}`},signal:AbortSignal.timeout(15000)});
    if(!response.ok)throw new Error("Google account could not be verified.");
    const identity=z.object({email:z.string().email(),email_verified:z.literal(true)}).parse(await response.json());
    const [old]=await db.select().from(s.attendeeCalendarConnections).where(eq(s.attendeeCalendarConnections.registrationId,grant.registrationId)).limit(1);
    // Switching Google accounts cannot inherit another account's managed-entry mapping.
    if(old&&old.googleEmail.toLowerCase()!==identity.email.toLowerCase()) {
      if(old.enabled)throw new Error("Disconnect the existing Google account before choosing a different account.");
      if(old.leaseUntil&&old.leaseUntil.getTime()>Date.now())throw new Error("The previous sync is finishing. Try connecting the new Google account in a moment.");
      await db.delete(s.attendeeCalendarEvents).where(eq(s.attendeeCalendarEvents.connectionId,old.id));
    }
    const refresh=token.refresh_token??(old&&old.googleEmail.toLowerCase()===identity.email.toLowerCase()?openToken(old.refreshTokenCiphertext,config.key):null);
    if(!refresh)throw new Error("Google did not grant offline access. Reconnect and approve Calendar access.");
    await db.insert(s.attendeeCalendarConnections).values({id:randomUUID(),workspaceId:grant.workspaceId,eventId:grant.eventId,registrationId:grant.registrationId,googleEmail:identity.email,refreshTokenCiphertext:sealToken(refresh,config.key)}).onConflictDoUpdate({target:s.attendeeCalendarConnections.registrationId,set:{googleEmail:identity.email,refreshTokenCiphertext:sealToken(refresh,config.key),enabled:true,wantedRevision:sql`${s.attendeeCalendarConnections.wantedRevision}+1`,lastError:null,updatedAt:new Date()}});
    await syncAttendeeGoogle(grant.registrationId);
    destination.searchParams.set("calendar","connected");
  } catch(error) {
    destination.searchParams.set("calendar","error");
    // Do not return provider payloads, authorization codes or tokens in the URL.
    console.warn("ATTENDEE_GOOGLE_CONNECT_FAILED",grant.id,error instanceof Error?error.message:"Connection failed");
  }
  return new Response(null,{status:303,headers:{location:destination.toString(),"cache-control":"no-store","referrer-policy":"no-referrer"}});
}

/** One leased connection at a time. Per-entry receipts make retries and partial runs idempotent. */
export async function syncAttendeeGoogle(registrationId:string):Promise<boolean> {
  const lease=randomUUID(),now=new Date();
  const [connection]=await db.update(s.attendeeCalendarConnections).set({leaseToken:lease,leaseUntil:new Date(Date.now()+270000)}).where(and(eq(s.attendeeCalendarConnections.registrationId,registrationId),eq(s.attendeeCalendarConnections.enabled,true),or(isNull(s.attendeeCalendarConnections.leaseUntil),lt(s.attendeeCalendarConnections.leaseUntil,now)))).returning();
  if(!connection)return false;
  const owned=and(eq(s.attendeeCalendarConnections.id,connection.id),eq(s.attendeeCalendarConnections.leaseToken,lease),eq(s.attendeeCalendarConnections.enabled,true));
  const started=Date.now();
  try {
    const config=attendeeGoogleConfig();
    const token=await tokens({refresh_token:openToken(connection.refreshTokenCiphertext,config.key),grant_type:"refresh_token"});
    const [registration]=await db.select({status:s.registrations.status,eventStatus:s.events.status}).from(s.registrations).innerJoin(s.events,eq(s.registrations.eventId,s.events.id)).where(and(eq(s.registrations.id,registrationId),eq(s.registrations.eventId,connection.eventId),eq(s.registrations.workspaceId,connection.workspaceId))).limit(1);
    if(!registration)throw new Error("The event registration is no longer available.");
    const [event,sessions,choices,links]=await Promise.all([agendaEvent(connection.eventId),agendaSessions(connection.eventId),registrationChoices(registrationId),db.select().from(s.attendeeCalendarEvents).where(eq(s.attendeeCalendarEvents.connectionId,connection.id))]);
    const chosen=new Set(choices.filter(choice=>choice.selected).map(choice=>choice.sessionId));
    const allIds=new Set([...chosen,...links.filter(link=>link.active).map(link=>link.sessionId)]);
    for(const sessionId of allIds) {
      if(Date.now()-started>210000)throw new Error("Some sessions are still syncing. Your saved agenda is safe; the next sync will continue.");
      const [stillOwned]=await db.select({id:s.attendeeCalendarConnections.id}).from(s.attendeeCalendarConnections).where(owned).limit(1);if(!stillOwned)return false;
      const session=sessions.find(value=>value.id===sessionId);
      const selected=Boolean(session&&session.status==='published'&&chosen.has(sessionId)&&registration.status==='confirmed'&&registration.eventStatus!=='cancelled');
      let link=links.find(value=>value.sessionId===sessionId);
      if(!link) {
        const [saved]=await db.insert(s.attendeeCalendarEvents).values({connectionId:connection.id,sessionId,generation:0,googleId:managedGoogleId(registrationId,sessionId,0)}).onConflictDoNothing().returning();
        link=saved??(await db.select().from(s.attendeeCalendarEvents).where(and(eq(s.attendeeCalendarEvents.connectionId,connection.id),eq(s.attendeeCalendarEvents.sessionId,sessionId))).limit(1))[0];
      }
      if(!link)throw new Error("This session could not be prepared for Calendar.");
      const payload=selected?googleSessionPayload(event,session!,registrationId):null;
      const digest=payload?createHash("sha256").update(JSON.stringify(payload)).digest("hex"):null;
      if(selected&&link.active&&link.payloadHash===digest)continue;
      if(!selected&&!link.active)continue;
      const existing=await attendeeGoogleRequest(token.access_token,link.googleId);
      if(existing.event&&existing.event.status!=='cancelled'&&!isOwnedGoogleEvent(existing.event,registrationId,sessionId))throw new Error("An unrelated Google event uses this ID. No personal event was changed.");
      if(!selected) {
        if(existing.event&&existing.event.status!=='cancelled'){const removed=await attendeeGoogleRequest(token.access_token,link.googleId,"DELETE");if(![200,204,404,410].includes(removed.status))throw new Error("Google Calendar will retry removing this session.");}
        await db.update(s.attendeeCalendarEvents).set({active:false,payloadHash:null}).where(and(eq(s.attendeeCalendarEvents.connectionId,connection.id),eq(s.attendeeCalendarEvents.sessionId,sessionId)));
        continue;
      }
      if(existing.event&&existing.event.status!=='cancelled'){const updated=await attendeeGoogleRequest(token.access_token,link.googleId,"PUT",payload);if(updated.status!==200)throw new Error("Google Calendar will retry updating this session.");}
      else {
        if(existing.event?.status==='cancelled'||existing.status===410) {
          const generation=link.generation+1;link={...link,generation,googleId:managedGoogleId(registrationId,sessionId,generation)};
          await db.update(s.attendeeCalendarEvents).set({generation,googleId:link.googleId,payloadHash:null,active:false}).where(and(eq(s.attendeeCalendarEvents.connectionId,connection.id),eq(s.attendeeCalendarEvents.sessionId,sessionId)));
        }
        const created=await attendeeGoogleRequest(token.access_token,null,"POST",{...payload,id:link.googleId});
        if(created.status===409) {
          const found=await attendeeGoogleRequest(token.access_token,link.googleId);
          if(found.event?.status==='cancelled') {
            await db.update(s.attendeeCalendarEvents).set({generation:link.generation+1,googleId:managedGoogleId(registrationId,sessionId,link.generation+1),active:false,payloadHash:null}).where(and(eq(s.attendeeCalendarEvents.connectionId,connection.id),eq(s.attendeeCalendarEvents.sessionId,sessionId)));
            throw new Error("Calendar is preparing this session again. The next sync will finish it.");
          }
          if(!found.event||!isOwnedGoogleEvent(found.event,registrationId,sessionId))throw new Error("Calendar found an unrelated event. No personal event was changed.");
          const updated=await attendeeGoogleRequest(token.access_token,link.googleId,"PUT",payload);if(updated.status!==200)throw new Error("Google Calendar will retry this session.");
        } else if(created.status!==200&&created.status!==201)throw new Error("Google Calendar will retry this session.");
      }
      await db.update(s.attendeeCalendarEvents).set({active:true,payloadHash:digest}).where(and(eq(s.attendeeCalendarEvents.connectionId,connection.id),eq(s.attendeeCalendarEvents.sessionId,sessionId)));
    }
    await db.update(s.attendeeCalendarConnections).set({syncedRevision:connection.wantedRevision,lastSyncedAt:new Date(),lastError:null,leaseToken:null,leaseUntil:null}).where(owned);
    return true;
  } catch(error) {
    await db.update(s.attendeeCalendarConnections).set({lastError:error instanceof Error?error.message:"Calendar sync will retry.",leaseToken:null,leaseUntil:null,updatedAt:new Date()}).where(owned);
    return false;
  }
}
export async function disconnectAttendeeGoogle(id:string,access:string) {
  const {registration}=await authorizeAgendaAccess(id,access);
  // Never revoke the shared OAuth client: workspace Calendar sync may use the same account.
  await db.update(s.attendeeCalendarConnections).set({enabled:false,updatedAt:new Date()}).where(eq(s.attendeeCalendarConnections.registrationId,registration.id));
}
