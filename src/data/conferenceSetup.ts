import { z } from "zod";
import { sessionDocumentSchema, type AttendeePortal } from "./attendeeAgenda.ts";
import { conferenceContentSchema, emptyConferenceContent } from "./conference.ts";
import { fromDateTimeLocalInputInZone, isValidTimeZone } from "../lib/datetime.ts";

// Keep unfinished input as text. Validation must never erase a half-written draft.
export const setupSessionSchema = z.object({
  id: z.string(), title: z.string(), description: z.string(), speaker: z.string(),
  room: z.string(), track: z.string(), date: z.string(), start: z.string(), end: z.string(),
  capacity: z.string(), streamUrl: z.string(),
});
export type SetupSession = z.infer<typeof setupSessionSchema>;
export const conferenceSetupSchema = z.object({
  step: z.number().int().min(0).max(4),
  title: z.string(), organization: z.string(), firstDay: z.string(), lastDay: z.string(),
  timeZone: z.string(), venue: z.string(), tagline: z.string(), logoUrl: z.string(),
  sessions: z.array(setupSessionSchema), editing: setupSessionSchema.nullable(),
  sponsors: z.array(z.object({ id: z.string(), name: z.string(), tier: z.string(), description: z.string(), logoUrl: z.string(), website: z.string() })),
  sponsorDraft: z.object({ id: z.string().optional(), name: z.string(), tier: z.string(), description: z.string(), website: z.string() }),
});
export type ConferenceSetupDraft = z.infer<typeof conferenceSetupSchema>;
export const blankConferenceSetup = (): ConferenceSetupDraft => ({
  step: 0, title: "", organization: "", firstDay: "", lastDay: "", timeZone: "America/Los_Angeles",
  venue: "", tagline: "", logoUrl: "", sessions: [], editing: null, sponsors: [],
  sponsorDraft: { name: "", tier: "", description: "", website: "" },
});
export function newSetupSession(date: string): SetupSession {
  return { id: crypto.randomUUID(), title: "", description: "", speaker: "", room: "", track: "", date, start: "09:00", end: "10:00", capacity: "", streamUrl: "" };
}
export function eventSetupError(draft: ConferenceSetupDraft): string | null {
  if (!draft.title.trim()) return "Give your event a name.";
  if (draft.title.trim().length > 200) return "Keep your event name under 200 characters.";
  if (!isValidTimeZone(draft.timeZone)) return "Choose the event’s time zone.";
  if (!fromDateTimeLocalInputInZone(`${draft.firstDay}T00:00`, draft.timeZone)) return "Choose the first day of your event.";
  if (!fromDateTimeLocalInputInZone(`${draft.lastDay}T23:59`, draft.timeZone)) return "Choose the last day. For a one-day event, use the same date.";
  if (draft.lastDay < draft.firstDay) return "The last day needs to be on or after the first day.";
  return null;
}
export function setupSessionDocument(draft: ConferenceSetupDraft, session: SetupSession) {
  if (!isValidTimeZone(draft.timeZone)) throw new Error("Choose the event’s time zone first.");
  if (session.date < draft.firstDay || session.date > draft.lastDay) throw new Error("Choose a session day within your event dates.");
  const startsAt = fromDateTimeLocalInputInZone(`${session.date}T${session.start}`, draft.timeZone);
  const endsAt = fromDateTimeLocalInputInZone(`${session.date}T${session.end}`, draft.timeZone);
  if (!startsAt || !endsAt) throw new Error("Choose valid start and end times in the event’s time zone.");
  const parsed = sessionDocumentSchema.safeParse({
    title: session.title, description: session.description, speaker: session.speaker,
    room: session.room, track: session.track, startsAt, endsAt,
    capacity: session.capacity.trim() ? Number(session.capacity) : null,
    status: "published", streamUrl: session.streamUrl,
  });
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  return parsed.data;
}
export function setupContent(draft: ConferenceSetupDraft) {
  const parsed = conferenceContentSchema.safeParse({
    ...emptyConferenceContent(), organization: draft.organization, venueName: draft.venue,
    tagline: draft.tagline, logoUrl: draft.logoUrl, sponsors: draft.sponsors,
  });
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  return parsed.data;
}
/** An explicitly local preview. It is never sent to the live event repository. */
export function setupAttendeePreview(draft: ConferenceSetupDraft): AttendeePortal {
  const error = eventSetupError(draft);
  if (error) throw new Error(error);
  if (draft.editing) throw new Error("Save the session you’re editing before previewing.");
  if (!draft.sessions.length) throw new Error("Add your first session before previewing.");
  if (draft.sponsorDraft.name || draft.sponsorDraft.tier || draft.sponsorDraft.description || draft.sponsorDraft.website) throw new Error("Save the sponsor you’re editing before previewing.");
  const content = setupContent(draft);
  const now = new Date().toISOString();
  return {
    event: { id: "conference-setup-preview", title: draft.title.trim(), timeZone: draft.timeZone,
      startsAt: fromDateTimeLocalInputInZone(`${draft.firstDay}T00:00`, draft.timeZone)!,
      endsAt: fromDateTimeLocalInputInZone(`${draft.lastDay}T23:59`, draft.timeZone)!,
      imageUrl: null, registrationPath: "/conference-preview" },
    content, sessions: draft.sessions.map(session => ({ ...setupSessionDocument(draft, session),
      id: session.id, eventId: "conference-setup-preview", revision: 1, reserved: 0, updatedAt: now })),
    attendee: { id: "setup-preview-attendee", name: "Alex" }, choices: [], feedPath: "",
    calendar: { configured: false, connected: false, email: null, pending: false, lastSyncedAt: null, error: null },
    announcements: [], ratings: [], ratingSummaries: [],
  };
}
