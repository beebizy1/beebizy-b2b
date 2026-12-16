import { z } from "zod";
import { chosenSessions, sessionsOverlap, type AgendaSession } from "./attendeeAgenda";

const visitorPlanSchema = z.object({
  version: z.literal(1),
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/),
  eventId: z.string().min(1).max(200),
  choices: z.array(z.object({
    sessionId: z.string().min(1).max(200),
    selected: z.boolean(),
    revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    updatedAt: z.string().datetime(),
  }).strict()).max(5000),
}).strict();
export type VisitorPlan = z.infer<typeof visitorPlanSchema>;
type PlanStorage = Pick<Storage, "getItem" | "setItem">;
export const visitorPlanKey = (eventId: string) => `beebizy:visitor-agenda:v1:${encodeURIComponent(eventId)}`;

/** These are private device bookmarks, never registrations or capacity reservations. */
export function readVisitorPlan(storage: PlanStorage, eventId: string): VisitorPlan | null {
  let raw: string | null;
  try { raw = storage.getItem(visitorPlanKey(eventId)); }
  catch { throw new Error("This browser cannot open your saved plan. Keep this page open and allow site storage before adding sessions."); }
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("Your saved plan could not be read. The existing copy has been kept on this device."); }
  const result = visitorPlanSchema.safeParse(parsed);
  if (!result.success || result.data.eventId !== eventId || new Set(result.data.choices.map(choice => choice.sessionId)).size !== result.data.choices.length) {
    throw new Error("Your saved plan could not be read. The existing copy has been kept on this device.");
  }
  return result.data;
}

export function chooseVisitorSession(plan: VisitorPlan, sessions: AgendaSession[], session: AgendaSession, selected: boolean, now: string): VisitorPlan {
  const current = sessions.find(item => item.id === session.id && item.eventId === plan.eventId && item.status === "published");
  if (!current) throw new Error("This session is no longer available. Refresh the agenda for the latest sessions.");
  const previous = plan.choices.find(choice => choice.sessionId === current.id);
  if (selected && !previous?.selected) {
    if (current.capacity !== null && current.reserved >= current.capacity) throw new Error("This session is fully booked.");
    const overlap = chosenSessions(sessions, plan.choices).find(other => other.id !== current.id && sessionsOverlap(current, other));
    if (overlap) throw new Error(`This overlaps “${overlap.title}” in My agenda. Remove that session first if you’d like to switch.`);
  }
  return visitorPlanSchema.parse({ ...plan, choices: [...plan.choices.filter(choice => choice.sessionId !== current.id), {
    sessionId: current.id, selected, revision: (previous?.revision ?? 0) + 1, updatedAt: now,
  }] });
}

/** Write before showing success. A failed write keeps the previous saved document. */
export function saveVisitorPlan(storage: PlanStorage, plan: VisitorPlan): void {
  const valid = visitorPlanSchema.parse(plan);
  try { storage.setItem(visitorPlanKey(valid.eventId), JSON.stringify(valid)); }
  catch { throw new Error("Your change was not saved because this browser could not store it. Your previous saved plan is still kept. Allow site storage and try again."); }
}
