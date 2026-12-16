import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { HttpError } from "./auth.ts";
import { PRIVATE_BETA_ORIGIN } from "../lib/privateBetaHost.ts";

export const agendaHash = (value: string) => createHash("sha256").update(value).digest("hex");
export const agendaToken = () => randomBytes(32).toString("base64url");
export const agendaFeedToken = (portalAccess: string) => agendaHash(`read-only-calendar:${portalAccess}`);
export const agendaOrigin = () => (process.env.PUBLIC_APP_URL?.trim() || process.env.APP_ORIGIN?.trim() || PRIVATE_BETA_ORIGIN).replace(/\/$/, "");
export function attendeeGoogleConfigured(): boolean {
  return ["GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_SECRET", "GOOGLE_CALENDAR_REDIRECT_URI", "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY"].every(key => Boolean(process.env[key]?.trim()));
}
export function attendeeGoogleConfig() {
  if (!attendeeGoogleConfigured()) throw new HttpError(503,"Google Calendar connection is not configured yet. You can still use your schedule or a calendar subscription.");
  return {clientId:process.env.GOOGLE_CALENDAR_CLIENT_ID!.trim(),clientSecret:process.env.GOOGLE_CALENDAR_CLIENT_SECRET!.trim(),redirectUri:process.env.GOOGLE_CALENDAR_REDIRECT_URI!.trim(),key:process.env.GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY!.trim()};
}
const stateSchema = z.object({ accessId:z.string().uuid(),nonce:z.string().min(32).max(100),expiresAt:z.number().int() }).strict();
export function signAttendeeCalendarState(state:z.infer<typeof stateSchema>,key:string):string {
  const body=Buffer.from(JSON.stringify(state)).toString("base64url");
  return `agenda.${body}.${createHmac("sha256",Buffer.from(key,"base64")).update(`agenda.${body}`).digest("base64url")}`;
}
export function readAttendeeCalendarState(value:string,key:string,now=Date.now()) {
  const [purpose,body,signature,...extra]=value.split(".");
  if(purpose!=="agenda"||!body||!signature||extra.length||value.length>1500)throw new HttpError(400,"The calendar connection link is invalid. Start again from My schedule.");
  const expected=createHmac("sha256",Buffer.from(key,"base64")).update(`agenda.${body}`).digest();
  const supplied=Buffer.from(signature,"base64url");
  if(expected.length!==supplied.length||!timingSafeEqual(expected,supplied))throw new HttpError(400,"The calendar connection link is invalid.");
  const state=stateSchema.parse(JSON.parse(Buffer.from(body,"base64url").toString()));
  if(state.expiresAt<now)throw new HttpError(400,"The calendar connection expired. Start again from My schedule.");
  return state;
}
/** Google accepts lowercase base32hex; SHA-256 hex is a valid stable subset. */
export const attendeeGoogleEventId=(registrationId:string,sessionId:string)=>agendaHash(`beebizy-attendee:${registrationId}:${sessionId}`);
