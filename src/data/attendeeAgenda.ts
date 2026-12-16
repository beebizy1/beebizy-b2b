import { z } from "zod";
import { conferenceLink, type ConferenceAnnouncement, type ConferenceContent, type ConferenceRating, type SessionRatingSummary } from "./conference.ts";

/** Attendee sessions are deliberately separate from private Run of Show cues. */
export const sessionDocumentSchema = z.object({
  title: z.string().trim().min(1, "Add a session title.").max(200),
  description: z.string().max(6000),
  speaker: z.string().trim().max(200),
  room: z.string().trim().max(200),
  track: z.string().trim().max(100),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  capacity: z.number().int().min(1).max(100000).nullable(),
  status: z.enum(["draft", "published", "cancelled"]),
  streamUrl: conferenceLink.optional(),
}).strict().superRefine((value, context) => {
  if (Date.parse(value.endsAt) <= Date.parse(value.startsAt)) {
    context.addIssue({ code: "custom", path: ["endsAt"], message: "The end must be after the start." });
  }
});
export type SessionDocument = z.infer<typeof sessionDocumentSchema>;
export interface AgendaSession extends SessionDocument {
  id: string;
  eventId: string;
  revision: number;
  reserved: number;
  updatedAt: string;
}
export interface AgendaEvent {
  id: string;
  title: string;
  timeZone: string;
  startsAt: string;
  endsAt: string | null;
  imageUrl: string | null;
  registrationPath: string;
}
export interface PublicAgenda {
  event: AgendaEvent;
  sessions: AgendaSession[];
  content?: ConferenceContent;
}
export interface AgendaChoice { sessionId: string; selected: boolean; revision: number; updatedAt: string }
export interface AttendeeCalendarStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  pending: boolean;
  lastSyncedAt: string | null;
  error: string | null;
}
export interface AttendeePortal extends PublicAgenda {
  attendee: { id: string; name: string };
  choices: AgendaChoice[];
  feedPath: string;
  calendar: AttendeeCalendarStatus;
  announcements?: ConferenceAnnouncement[];
  ratings?: ConferenceRating[];
  ratingSummaries?: SessionRatingSummary[];
}
export interface AgendaAccess { id: string; access: string }
export interface AgendaRepository {
  publicAgenda(shareToken: string): Promise<PublicAgenda>;
  requestAccess(shareToken: string, email: string): Promise<{ message: string }>;
  portal(id: string, access: string): Promise<AttendeePortal>;
  choose(id: string, access: string, sessionId: string, selected: boolean): Promise<AttendeePortal>;
  connectGoogle(id: string, access: string): Promise<{ url: string }>;
  syncGoogle(id: string, access: string): Promise<AttendeePortal>;
  disconnectGoogle(id: string, access: string): Promise<AttendeePortal>;
  /** Download-only response. The separate feedPath is a read-only subscription URL. */
  calendarFile(id: string, access: string): Promise<string>;
}
export const agendaAccessMessage = "If that email has a confirmed registration, we’ll send a private link to your schedule. Check your inbox and spam folder.";

export function sessionsOverlap(a: Pick<AgendaSession, "startsAt" | "endsAt">, b: Pick<AgendaSession, "startsAt" | "endsAt">): boolean {
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);
}
export function sessionDay(session: Pick<AgendaSession, "startsAt">, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(session.startsAt));
}
/** Keep empty event days visible, including across a daylight-saving transition. */
export function agendaDays(event: AgendaEvent, sessions: AgendaSession[]): string[] {
  const days = new Set(sessions.map(session => sessionDay(session, event.timeZone)));
  const first = sessionDay({ startsAt: event.startsAt }, event.timeZone);
  const last = event.endsAt ? sessionDay({ startsAt: event.endsAt }, event.timeZone) : first;
  const firstCivil = Date.parse(`${first}T12:00:00Z`), lastCivil = Date.parse(`${last}T12:00:00Z`);
  // Bound malformed or unusually long ranges while retaining every actual session day.
  for (let at = firstCivil, count = 0; at <= lastCivil && count < 366; at += 86400000, count++) days.add(new Date(at).toISOString().slice(0, 10));
  return [...days].sort();
}
export function chosenSessions(sessions: AgendaSession[], choices: AgendaChoice[]): AgendaSession[] {
  const ids = new Set(choices.filter(choice => choice.selected).map(choice => choice.sessionId));
  return sessions.filter(session => ids.has(session.id) && session.status === "published").sort((a,b) => a.startsAt.localeCompare(b.startsAt));
}
function icsText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
}
function utcStamp(value: string): string { return new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z"); }
/** RFC 5545 folds by UTF-8 octets, not JavaScript character length. */
function fold(line: string): string {
  const lines: string[] = []; let current = ""; let bytes = 0;
  for (const character of line) {
    const width = new TextEncoder().encode(character).length;
    if (bytes + width > 74) { lines.push(current); current = " "; bytes = 1; }
    current += character; bytes += width;
  }
  lines.push(current); return lines.join("\r\n");
}
/** Cancellation tombstones retain stable UIDs so subscriptions remove deselected sessions. */
export function attendeeCalendar(event: AgendaEvent, attendeeId: string, sessions: AgendaSession[], choices: AgendaChoice[]): string {
  const byId = new Map(sessions.map(session => [session.id, session]));
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Beebizy//Attendee Agenda//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(event.title)} - My schedule`, `X-WR-TIMEZONE:${icsText(event.timeZone)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M"];
  for (const choice of choices) {
    const session = byId.get(choice.sessionId);
    if (!session) continue;
    const active = choice.selected && session.status === "published";
    lines.push("BEGIN:VEVENT", `UID:${session.id}.${attendeeId}@agenda.beebizy.com`, `DTSTAMP:${utcStamp(choice.updatedAt > session.updatedAt ? choice.updatedAt : session.updatedAt)}`, `SEQUENCE:${choice.revision + session.revision}`, `DTSTART:${utcStamp(session.startsAt)}`, `DTEND:${utcStamp(session.endsAt)}`, `SUMMARY:${icsText(session.title)}`, `DESCRIPTION:${icsText([session.description, session.speaker && `Speaker: ${session.speaker}`, `Event: ${event.title}`].filter(Boolean).join("\n\n"))}`, `LOCATION:${icsText(session.room)}`, `STATUS:${active ? "CONFIRMED" : "CANCELLED"}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR"); return lines.map(fold).join("\r\n") + "\r\n";
}
