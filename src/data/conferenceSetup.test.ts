import { describe, expect, it } from "vitest";
import { conferenceContentSchema, emptyConferenceContent, withAttendeeDetails } from "./conference";
import { blankConferenceSetup, eventSetupError, newSetupSession, setupAttendeePreview, setupSessionDocument } from "./conferenceSetup";

function ready() {
  const draft = { ...blankConferenceSetup(), title: "First conference", firstDay: "2027-05-18", lastDay: "2027-05-19" };
  draft.sessions = [{ ...newSetupSession(draft.firstDay), title: "Opening", capacity: "40" }];
  return draft;
}
describe("conference setup from scratch", () => {
  it("does not turn an empty or unfinished form into a publishable event", () => {
    expect(eventSetupError(blankConferenceSetup())).toBe("Give your event a name.");
    expect(() => setupAttendeePreview({ ...ready(), sessions: [] })).toThrow("Add your first session");
    expect(() => setupAttendeePreview({ ...ready(), editing: newSetupSession("2027-05-18") })).toThrow("Save the session");
    expect(() => setupAttendeePreview({ ...ready(), sponsorDraft: { name: "A sponsor", tier: "", description: "", website: "" } })).toThrow("Save the sponsor");
  });
  it("creates an empty personal agenda from the organizer’s actual input in the venue time zone", () => {
    const portal = setupAttendeePreview(ready());
    expect(portal.sessions[0].startsAt).toBe("2027-05-18T16:00:00.000Z");
    expect(portal.sessions[0].capacity).toBe(40);
    expect(portal.choices).toEqual([]);
    expect(portal.event.title).toBe("First conference");
    expect(portal.calendar.connected).toBe(false);
    expect(portal.feedPath).toBe("");
  });
  it("preserves home details through storage and fresh agenda previews, including older events", () => {
    const guide = { beforeArrival: "Check in upstairs", wifi: "Ask at reception", localGuide: "Walk to lunch", help: "Room 102" };
    const saved = conferenceContentSchema.parse(JSON.parse(JSON.stringify({
      ...emptyConferenceContent(), attendeeGuide: guide, supportEmail: "events@example.com", accent: "#ffaa00",
    })));
    const updated = setupAttendeePreview({ ...ready(), venue: "Main Hall" }).content!;
    const published = withAttendeeDetails(updated, saved);
    expect(conferenceContentSchema.parse(published)).toMatchObject({
      venueName: "Main Hall", attendeeGuide: guide, supportEmail: "events@example.com", accent: "#ffaa00",
    });
    expect(withAttendeeDetails(updated, emptyConferenceContent()).attendeeGuide).toBeUndefined();
    expect(conferenceContentSchema.safeParse({ ...saved, attendeeGuide: { ...guide, wifi: "a".repeat(501) } }).success).toBe(false);
  });
  it("rejects sessions outside the event, invalid times and reversed date ranges", () => {
    const draft = ready();
    expect(eventSetupError({ ...draft, lastDay: "2027-05-17" })).toContain("last day");
    expect(() => setupSessionDocument(draft, { ...draft.sessions[0], date: "2027-05-20" })).toThrow("within your event dates");
    expect(() => setupSessionDocument(draft, { ...draft.sessions[0], end: "08:00" })).toThrow("after the start");
    expect(() => setupSessionDocument(draft, { ...draft.sessions[0], capacity: "0" })).toThrow();
    const spring = { ...draft, firstDay: "2027-03-14", lastDay: "2027-03-14" };
    expect(() => setupSessionDocument(spring, { ...draft.sessions[0], date: "2027-03-14", start: "02:30", end: "03:30" })).toThrow("valid start and end");
  });
  it("allows parallel sessions but never accepts unsafe stream or brand URLs", () => {
    const draft = ready();
    draft.sessions.push({ ...draft.sessions[0], id: crypto.randomUUID(), title: "Another choice" });
    expect(setupAttendeePreview(draft).sessions).toHaveLength(2);
    expect(() => setupAttendeePreview({ ...draft, logoUrl: "javascript:alert(1)" })).toThrow("https://");
    expect(() => setupSessionDocument(draft, { ...draft.sessions[0], streamUrl: "http://example.com" })).toThrow("https://");
  });
});
