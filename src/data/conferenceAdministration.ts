import { z } from "zod";
import type { AgendaSession } from "./attendeeAgenda";
import type { GuestRegistrationImportDraft, WorkspaceMember } from "./entities";

export const conferenceAdminSections = ["overview", "home", "sessions", "attendees", "updates", "reports", "team", "imports", "access", "branding", "speakers"] as const;
export type ConferenceAdminSection = typeof conferenceAdminSections[number];
export interface ConferenceDashboard {
  eventId: string;
  timeZone: string;
  canManageAccess: boolean;
  confirmedRegistrations: number;
  registeredPeople: number;
  pendingRegistrations: number;
  checkedInRegistrations: number;
  checkedInPeople: number;
  sessionSignups: number;
  pendingAccessRequests: number;
  sessions: AgendaSession[];
  updatedAt: string;
}
export interface ConferenceRosterRow {
  registrationId: string; name: string; email: string; status: string;
  quantity: number; organization: string; segment: string;
  registeredAt: string; checkedInAt: string | null; invitationStatus: string | null;
  sessions: Array<{ id: string; title: string; startsAt: string; endsAt: string; room: string; speaker: string }>;
}
export interface ConferenceRosterPage { rows: ConferenceRosterRow[]; nextOffset: number | null }
export interface ConferenceReport { title: string; headers: string[]; rows: string[][]; generatedAt: string }
export interface ConferenceRosterFilter { sessionId?: string; search?: string; status?: string; offset?: number }
export interface ConferenceTeamMember extends WorkspaceMember { conferenceAdmin: boolean; assignmentId: string | null }
export interface ConferenceTeam { rows: ConferenceTeamMember[]; canManage: boolean }
export interface ConferenceImportRecord {
  id: string; eventId: string; fileName: string; status: "completed" | "failed";
  rowCount: number; importedCount: number; peopleCount: number; skippedCount: number;
  attempts: number; error: string | null; createdAt: string; updatedAt: string;
}
export interface ConferenceAccessRequest {
  id: string; kind: "attendee" | "staff"; name: string; email: string; reason: string;
  status: "pending" | "approved" | "declined"; revision: number;
  requestedAt: string; reviewedAt: string | null; registrationId: string | null;
}
export const conferenceEntryRequestSchema = z.object({
  id: z.string().uuid(), firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100), email: z.string().trim().email().max(320),
  reason: z.string().trim().max(1500),
}).strict();
export type ConferenceEntryRequest = z.infer<typeof conferenceEntryRequestSchema>;
export const conferenceStaffRequestSchema = z.object({ id: z.string().uuid(), reason: z.string().trim().min(1).max(1500) }).strict();
export const conferenceRequestReviewSchema = z.object({ revision: z.number().int().positive(), decision: z.enum(["approved", "declined"]) }).strict();
export const conferenceImportMetadataSchema = z.object({ id: z.string().uuid(), fileName: z.string().trim().min(1).max(200) }).strict();
export const conferenceEntryRequestMessage = "Your request has been received. The event team will review it. An approval does not automatically send an invitation.";

export interface ConferenceAdministrationRepository {
  dashboard(eventId: string): Promise<ConferenceDashboard>;
  roster(eventId: string, filter?: ConferenceRosterFilter): Promise<ConferenceRosterPage>;
  report(eventId: string, kind: "registrations" | "sessions" | "checkins"): Promise<ConferenceReport>;
  team(eventId: string): Promise<ConferenceTeam>;
  setAdmin(eventId: string, userId: string, enabled: boolean): Promise<ConferenceTeam>;
  inviteTeam(eventId: string, email: string): Promise<{ emailSent: boolean }>;
  imports(eventId: string): Promise<ConferenceImportRecord[]>;
  importAttendees(eventId: string, metadata: { id: string; fileName: string }, rows: GuestRegistrationImportDraft[]): Promise<ConferenceImportRecord>;
  requests(eventId: string): Promise<ConferenceAccessRequest[]>;
  reviewRequest(eventId: string, id: string, revision: number, decision: "approved" | "declined"): Promise<ConferenceAccessRequest>;
  myStaffRequest(eventId: string): Promise<{ eventTitle: string; canManage: boolean; request: ConferenceAccessRequest | null }>;
  requestStaffAccess(eventId: string, draft: { id: string; reason: string }): Promise<ConferenceAccessRequest>;
  requestEntry(token: string, draft: ConferenceEntryRequest): Promise<{ message: string }>;
}
