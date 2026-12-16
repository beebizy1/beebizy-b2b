import { describe, expect, it } from "vitest";
import { attendeeCalendar, type AgendaSession } from "./attendeeAgenda";
import { chooseVisitorSession, readVisitorPlan, saveVisitorPlan, visitorPlanKey, type VisitorPlan } from "./visitorAgenda";

const session: AgendaSession = { id: "welcome", eventId: "event-one", title: "Welcome", description: "Meet the speakers", speaker: "Host", room: "Main Hall", track: "", startsAt: "2027-05-18T16:00:00Z", endsAt: "2027-05-18T17:00:00Z", status: "published", capacity: 20, reserved: 2, revision: 1, updatedAt: "2027-04-01T00:00:00Z" };
const secondDay = { ...session, id: "day-two", startsAt: "2027-05-19T16:00:00Z", endsAt: "2027-05-19T17:00:00Z" };
const empty: VisitorPlan = { version: 1, id: "device-one", eventId: session.eventId, choices: [] };
const now = "2027-05-01T10:00:00Z";
function storage() {
  const rows = new Map<string, string>();
  return { rows, getItem: (key: string) => rows.get(key) ?? null, setItem: (key: string, value: string) => { rows.set(key, value); } };
}

describe("public visitor agenda", () => {
  it("saves and recovers a complete multi-day plan without collecting identity or changing reservations", () => {
    const local = storage(), sessions = [session, secondDay];
    const first = chooseVisitorSession(empty, sessions, session, true, now);
    const plan = chooseVisitorSession(first, sessions, secondDay, true, now);
    saveVisitorPlan(local, plan);
    expect(readVisitorPlan(local, session.eventId)).toEqual(plan);
    expect(readVisitorPlan(local, "event-two")).toBeNull();
    expect(session.reserved).toBe(2);
    expect(JSON.stringify(plan)).not.toMatch(/email|name|accessToken|registrationId/);
    const event = { id: session.eventId, title: "Conference", timeZone: "America/Los_Angeles", startsAt: session.startsAt, endsAt: secondDay.endsAt, imageUrl: null, registrationPath: "/e/demo" };
    expect(attendeeCalendar(event, plan.id, sessions, plan.choices).match(/BEGIN:VEVENT/g)).toHaveLength(2);
  });
  it("retains the same calendar identity and a deselection revision when removing a session", () => {
    const first = chooseVisitorSession(empty, [session], session, true, now);
    const next = chooseVisitorSession(first, [session], session, false, now);
    expect(next.id).toBe(first.id);
    expect(next.choices).toEqual([{ sessionId: session.id, selected: false, revision: 2, updatedAt: now }]);
    expect(first.choices[0].selected).toBe(true);
  });
  it("rejects foreign, withdrawn, full and overlapping sessions using the latest agenda", () => {
    const first = chooseVisitorSession(empty, [session], session, true, now);
    expect(() => chooseVisitorSession(empty, [{ ...session, eventId: "other" }], session, true, now)).toThrow("no longer available");
    expect(() => chooseVisitorSession(empty, [{ ...session, status: "cancelled" }], session, true, now)).toThrow("no longer available");
    expect(() => chooseVisitorSession(empty, [{ ...session, reserved: 20 }], session, true, now)).toThrow("fully booked");
    const parallel = { ...session, id: "parallel" };
    expect(() => chooseVisitorSession(first, [session, parallel], parallel, true, now)).toThrow("overlaps");
  });
  it("preserves an unreadable or wrong-event saved copy rather than replacing it", () => {
    const local = storage();
    for (const raw of ["broken json", JSON.stringify({ ...empty, eventId: "other" }), JSON.stringify({ ...empty, choices: [{ sessionId: "welcome" }] })]) {
      local.setItem(visitorPlanKey(session.eventId), raw);
      expect(() => readVisitorPlan(local, session.eventId)).toThrow("existing copy has been kept");
      expect(local.getItem(visitorPlanKey(session.eventId))).toBe(raw);
    }
  });
  it("reports blocked storage and leaves a previously saved plan intact after a failed write", () => {
    const local = storage(); saveVisitorPlan(local, empty);
    const next = chooseVisitorSession(empty, [session], session, true, now);
    expect(() => saveVisitorPlan({ getItem: local.getItem, setItem: () => { throw new Error("Quota"); } }, next)).toThrow("not saved");
    expect(readVisitorPlan(local, session.eventId)).toEqual(empty);
    expect(() => readVisitorPlan({ getItem: () => { throw new Error("Blocked"); }, setItem: local.setItem }, session.eventId)).toThrow("allow site storage");
  });
});
