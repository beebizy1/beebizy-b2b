/**
 * These test the invariants the real backend also has to hold. They are the reason a
 * screen that works against the in-memory adapter can be trusted against Postgres:
 * denormalized counters stay in sync, deletes cascade, and allocations are exhaustible.
 */

import { beforeEach, describe, expect, it } from "vitest";
import { memoryAdapter, resetMemoryStore } from "./adapter";
import { DataError } from "../adapter";
import { DEFAULT_USER_SETTINGS } from "../entities";

beforeEach(() => {
  resetMemoryStore();
});

describe("events", () => {
  it("lists newest first and filters by status, category and venue", async () => {
    const all = await memoryAdapter.events.list();
    expect(all.length).toBeGreaterThan(5);
    for (let i = 1; i < all.length; i += 1) {
      expect(all[i - 1]!.date >= all[i]!.date).toBe(true);
    }

    const drafts = await memoryAdapter.events.list({ status: "draft" });
    expect(drafts.every((event) => event.status === "draft")).toBe(true);

    const galas = await memoryAdapter.events.list({ category: "Gala" });
    expect(galas.every((event) => event.category === "Gala")).toBe(true);

    const atMoscone = await memoryAdapter.events.list({ locationId: "loc-moscone" });
    expect(atMoscone.every((event) => event.locationId === "loc-moscone")).toBe(true);
  });

  it("searches title, category and venue name", async () => {
    expect((await memoryAdapter.events.list({ search: "gala" })).length).toBe(1);
    expect((await memoryAdapter.events.list({ search: "moscone" })).length).toBeGreaterThan(0);
    expect((await memoryAdapter.events.list({ search: "zzzz" })).length).toBe(0);
  });

  it("returns detached copies, so a caller can't mutate the store", async () => {
    const event = await memoryAdapter.events.get("evt-gala");
    event!.title = "Mutated";
    expect((await memoryAdapter.events.get("evt-gala"))!.title).toBe("Annual Partner Gala & Fundraiser");
  });

  it("persists hidden event tabs per event without deleting their data", async () => {
    const beforeRaffle = await memoryAdapter.raffle.list("evt-gala");

    await memoryAdapter.events.update("evt-gala", { navigation: { hiddenTabIds: ["raffle", "menu"], tabOrder: ["vendors", "overview"] } });

    expect((await memoryAdapter.events.get("evt-gala"))?.navigation).toEqual({ hiddenTabIds: ["raffle", "menu"], tabOrder: ["vendors", "overview"] });
    expect(await memoryAdapter.raffle.list("evt-gala")).toEqual(beforeRaffle);
    expect((await memoryAdapter.events.get("evt-cab"))?.navigation?.hiddenTabIds ?? []).toEqual([]);
  });

  it("merges independent registration-page editors without losing either change", async () => {
    await memoryAdapter.events.updateRegistrationPage("evt-gala", { aboutBody: "Updated invitation copy" });
    await memoryAdapter.events.updateRegistrationPage("evt-gala", { postEventThankYou: "Saved thank-you copy" });

    expect((await memoryAdapter.events.get("evt-gala"))?.registrationPage).toMatchObject({
      aboutBody: "Updated invitation copy",
      postEventThankYou: "Saved thank-you copy",
    });
  });

  it("keeps the venue's event count in sync on create and delete", async () => {
    const before = (await memoryAdapter.locations.get("loc-moscone"))!.eventCount;
    const created = await memoryAdapter.events.create({
      title: "New thing",
      date: new Date().toISOString(),
      status: "draft",
      category: "Summit",
      locationId: "loc-moscone",
    });
    expect((await memoryAdapter.locations.get("loc-moscone"))!.eventCount).toBe(before + 1);

    await memoryAdapter.events.remove(created.id);
    expect((await memoryAdapter.locations.get("loc-moscone"))!.eventCount).toBe(before);
  });

  it("cascade-deletes every subcollection, because Firestore doesn't do it for us", async () => {
    expect((await memoryAdapter.checklist.list("evt-gala")).length).toBeGreaterThan(0);
    expect((await memoryAdapter.tickets.list("evt-gala")).length).toBeGreaterThan(0);
    expect((await memoryAdapter.auction.list("evt-gala")).length).toBeGreaterThan(0);
    expect((await memoryAdapter.registrations.listForEvent("evt-gala")).length).toBeGreaterThan(0);

    await memoryAdapter.events.remove("evt-gala");

    expect(await memoryAdapter.events.get("evt-gala")).toBeNull();
    expect(await memoryAdapter.checklist.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.tickets.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.auction.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.raffle.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.sponsorships.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.budget.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.eventVendors.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.registrations.listForEvent("evt-gala")).toEqual([]);
  });

  it("publishes the event with its registration page and preserves a closed status on retry", async () => {
    const id = "evt-eng-offsite";
    expect((await memoryAdapter.events.get(id))?.status).toBe("draft");
    const first = await memoryAdapter.events.share(id);
    expect((await memoryAdapter.events.get(id))?.status).toBe("published");
    await memoryAdapter.events.update(id, {status:"draft"});
    expect((await memoryAdapter.events.get(id))?.status).toBe("published");
    await memoryAdapter.events.update(id, {status:"completed"});
    expect(await memoryAdapter.events.share(id)).toEqual(first);
    expect((await memoryAdapter.events.get(id))?.status).toBe("completed");
  });

  it("mints a share token once and reuses it", async () => {
    const first = await memoryAdapter.events.share("evt-cab");
    const second = await memoryAdapter.events.share("evt-cab");
    expect(first.shareToken).toBe(second.shareToken);
    await memoryAdapter.runOfShow.create("evt-cab", {
      startTime: "08:30",
      title: "Private owner details stay private",
      responsible: "Event volunteer",
      assignedEmail: "volunteer@example.com",
      completed: true,
    });
    // The guest payload carries the agenda and tickets because a guest has no session to
    // fetch them with, and the workspace's zone because their own is the wrong answer.
    const shared = (await memoryAdapter.events.getByShareToken(first.shareToken))!;
    expect(shared.event.id).toBe("evt-cab");
    expect(shared.agenda).toEqual([]);
    expect(JSON.stringify(shared)).not.toContain("Private owner details stay private");
    const item = { id:"guest-1", title:"Public welcome", dayNumber:1, startTime:"10:00", description:"Meet in the lobby", duration:10 };
    await memoryAdapter.events.updateRegistrationPage("evt-cab", { guestAgenda:[item], showAgenda:true });
    expect((await memoryAdapter.events.getByShareToken(first.shareToken))?.agenda).toEqual([item]);
    expect((await memoryAdapter.runOfShow.list("evt-cab")).some(cue => cue.title === item.title)).toBe(false);
    await memoryAdapter.events.updateRegistrationPage("evt-cab", { showAgenda:false });
    expect(JSON.stringify(await memoryAdapter.events.getByShareToken(first.shareToken))).not.toContain(item.title);
    expect((await memoryAdapter.events.get("evt-cab"))?.registrationPage.guestAgenda).toEqual([item]);
    expect(shared.tickets.every((ticket) => ticket.eventId === "evt-cab" && ticket.isActive)).toBe(true);
    expect(shared.timeZone).toBe(DEFAULT_USER_SETTINGS.timeZone);
  });

  it("publishes the event's own time zone instead of the workspace default", async () => {
    await memoryAdapter.events.update("evt-cab", { timeZone: "America/Chicago" });
    const { shareToken } = await memoryAdapter.events.share("evt-cab");

    expect((await memoryAdapter.events.getByShareToken(shareToken))?.timeZone).toBe("America/Chicago");
  });

  it("keeps custom RSVP questions in the public payload and submitted guest record", async () => {
    const questions = [{ id: "shirt", label: "T-shirt size", type: "select" as const, required: true, options: ["S", "M", "L"] }];
    await memoryAdapter.events.updateRegistrationPage("evt-skickoff", { questions });
    expect((await memoryAdapter.events.getByShareToken("demo-evt-skickoff"))?.event.registrationPage?.questions).toEqual(questions);
    await expect(memoryAdapter.registrations.registerPublic("demo-evt-skickoff", { name: "Question QA", email: "question-required@example.com", segment: "General" })).rejects.toThrow("T-shirt size");
    const result = await memoryAdapter.registrations.registerPublic("demo-evt-skickoff", { name: "Question QA", email: "question-saved@example.com", segment: "General", answers: { shirt: "M" } });
    expect(result.importedFields).toEqual([{ label: "T-shirt size", value: "M", questionId: "shirt" }]);
  });

  it("saves separate RSVP names alongside answers and keeps the full name for guest lists and badges", async () => {
    await memoryAdapter.events.updateRegistrationPage("evt-skickoff", { questions: [{ id: "shirt", label: "T-shirt size", type: "select", required: true, options: ["M", "L"] }] });
    const result = await memoryAdapter.registrations.registerPublic("demo-evt-skickoff", {
      name: "Ignored legacy name", firstName: "María Elena", lastName: "de la Cruz-Taylor", email: "split-name@example.invalid", segment: "General", answers: { shirt: "M" },
    });
    const saved = (await memoryAdapter.registrations.listForEvent("evt-skickoff")).find(row => row.id === result.id)!;
    expect(saved.guest?.name).toBe("María Elena de la Cruz-Taylor");
    expect(saved.importedFields).toEqual([{ label: "First Name", value: "María Elena" }, { label: "Last Name", value: "de la Cruz-Taylor" }, { label: "T-shirt size", value: "M", questionId: "shirt" }]);
    await expect(memoryAdapter.registrations.registerPublic("demo-evt-skickoff", {
      name: "María Elena de la Cruz-Taylor", firstName: "María Elena", lastName: "de la Cruz-Taylor", email: "split-name@example.invalid", segment: "General", answers: { shirt: "M" },
    })).rejects.toThrow("already registered");
  });

  it("does not register an incomplete separate name", async () => {
    const before = await memoryAdapter.registrations.listForEvent("evt-skickoff");
    await expect(memoryAdapter.registrations.registerPublic("demo-evt-skickoff", {
      name: "Legacy fallback", firstName: "Carlin", lastName: " ", email: "missing-name@example.invalid", segment: "General",
    })).rejects.toThrow("last name");
    expect(await memoryAdapter.registrations.listForEvent("evt-skickoff")).toEqual(before);
  });

  it("publishes saved registration-site branding with the guest payload", async () => {
    const { shareToken } = await memoryAdapter.events.share("evt-cab");
    await memoryAdapter.events.update("evt-cab", {
      registrationPage: {
        template: "garden", maxAdditionalGuests: 0,
        accentColor: "#245F45",
        headline: "An evening in the garden",
        aboutHeading: "Why we gather",
        aboutBody: "Meet the founders building the next chapter.",
        agendaIntroduction: "Doors open before the first conversation.",
        welcomeMessage: "Reserve your place with the team.",
        rsvpConfirmationTitle: "See you in the garden!",
        rsvpConfirmationMessage: "Doors open at six.\n\nPlease use the west entrance.",
        heroImageUrl: "https://images.example.com/garden.jpg",
        heroImageDisplay: "banner",
        footerImageSource: "invitation",
        footerImageUrl: null,
        questions: [],
        aboutImageUrl: null,
        agendaImageUrl: null,
        showAgenda: false,
        showSpeakers: true,
        showSponsors: true,
        showVolunteerSignup: true,
        speakers: [],
        registrationTypes: ["Investor", "Founder"],
        collectOrganization: true,
        infoPages: [{ id: "room-block", navLabel: "Room block", title: "Hotel room block", body: "Book by November 30." }],
        postEventSubject: "",
        postEventThankYou: "",
        postEventWrapUp: "",
      },
    });

    expect((await memoryAdapter.events.getByShareToken(shareToken))?.event.registrationPage).toMatchObject({
      template: "garden",
      headline: "An evening in the garden",
      rsvpConfirmationTitle: "See you in the garden!",
      rsvpConfirmationMessage: "Doors open at six.\n\nPlease use the west entrance.",
      showAgenda: false,
      infoPages: [{ id: "room-block", navLabel: "Room block", title: "Hotel room block", body: "Book by November 30." }],
    });
    expect((await memoryAdapter.events.getByShareToken(shareToken))?.agenda).toEqual([]);
    await expect(memoryAdapter.registrations.registerPublic(shareToken, {
      name: "Guest", email: "guest@example.com", segment: "General",
    })).rejects.toThrow(/guest type/i);
    const registration = await memoryAdapter.registrations.registerPublic(shareToken, {
      name: "Founder", email: "founder@example.com", segment: "Founder", organization: "Acme",
    });
    expect(registration).toMatchObject({ segment: "Founder", organization: "Acme" });
  });

  it("publishes only safe confirmed sponsor recognition on the event page", async () => {
    const shared = await memoryAdapter.events.getByShareToken("demo-evt-gala");

    expect(shared?.sponsors.map((sponsor) => sponsor.companyName)).toEqual([
      "Cascade Capital",
      "Northstar Ventures",
    ]);
    expect(JSON.stringify(shared?.sponsors)).not.toMatch(/contact|amount|notes/i);
  });

  it("does not expose or accept volunteer signups when the public section is disabled", async () => {
    const { shareToken } = await memoryAdapter.events.share("evt-skickoff");
    const event = (await memoryAdapter.events.get("evt-skickoff"))!;
    await memoryAdapter.events.update(event.id, {
      registrationPage: { ...event.registrationPage, showVolunteerSignup: false },
    });
    expect((await memoryAdapter.events.getByShareToken(shareToken))?.volunteerNeeds).toEqual([]);
    const need = (await memoryAdapter.volunteerNeeds.list(event.id))[0]!;
    await expect(memoryAdapter.volunteerNeeds.signupPublic(shareToken, {
      needId: need.id, name: "Volunteer", email: "volunteer@example.com",
    })).rejects.toThrow(/not available/i);
  });

  it("copies a template's contents into a new event", async () => {
    const template = (await memoryAdapter.templates.get("tpl-gala"))!;
    const created = await memoryAdapter.events.createFromTemplate("tpl-gala", {
      title: "From template",
      date: new Date().toISOString(),
      status: "draft",
      category: "Gala",
    });

    const checklist = await memoryAdapter.checklist.list(created.id);
    expect(checklist).toHaveLength(template.checklistItems.length);
    expect(checklist.every((item) => !item.completed)).toBe(true);
    expect(await memoryAdapter.budget.list(created.id)).toHaveLength(template.budgetItems.length);
    const history = await memoryAdapter.history.list(created.id);
    expect(history.filter((entry) => entry.resource === "run-of-show")).toHaveLength(template.runOfShowItems.length);
    expect(history.filter((entry) => entry.resource === "budget")).toHaveLength(template.budgetItems.length);
  });

  it("saves an event as a template with progress stripped", async () => {
    const template = await memoryAdapter.events.saveAsTemplate("evt-skickoff", { name: "Kickoff playbook" });
    const detail = (await memoryAdapter.templates.get(template.id))!;
    expect(detail.checklistItems.length).toBeGreaterThan(0);
    expect(detail.checklistItems.every((item) => !item.completed && item.dueDate === null)).toBe(true);
    expect(detail.budgetItems.every((item) => item.actualCents === null)).toBe(true);
  });

  it("throws a typed error for a missing event", async () => {
    await expect(memoryAdapter.events.update("nope", { title: "x" })).rejects.toBeInstanceOf(DataError);
  });
});

describe("run of show", () => {
  it("stores a conference day and keeps days separate", async () => {
    const dayTwo = await memoryAdapter.runOfShow.create("evt-cab", {
      dayNumber: 2,
      startTime: "08:00",
      title: "Day two breakfast",
    });
    const dayOne = await memoryAdapter.runOfShow.create("evt-cab", {
      startTime: "17:00",
      title: "Day one reception",
    });

    expect(dayTwo.dayNumber).toBe(2);
    expect(dayOne.dayNumber).toBe(1);
    const added = (await memoryAdapter.runOfShow.list("evt-cab")).filter((cue) =>
      [dayOne.id, dayTwo.id].includes(cue.id),
    );
    expect(added.map((cue) => cue.id)).toEqual([dayOne.id, dayTwo.id]);
  });

  it("persists a complete drag order and rejects stale lists", async () => {
    const first = await memoryAdapter.runOfShow.create("evt-cab", { dayNumber: 3, startTime: "09:00", title: "First" });
    const second = await memoryAdapter.runOfShow.create("evt-cab", { dayNumber: 3, startTime: "08:00", title: "Second" });
    const reordered = await memoryAdapter.runOfShow.reorder("evt-cab", 3, [second.id, first.id]);
    expect(reordered.map((cue) => cue.id)).toEqual([second.id, first.id]);
    await expect(memoryAdapter.runOfShow.reorder("evt-cab", 3, [first.id])).rejects.toBeInstanceOf(DataError);
  });
});

describe("registrations", () => {
  it("keeps the event's registration count in sync and excludes cancellations", async () => {
    const event = (await memoryAdapter.events.get("evt-atlas"))!;
    const guests = await memoryAdapter.guests.list();
    const existing = await memoryAdapter.registrations.listForEvent("evt-atlas");
    const taken = new Set(existing.map((row) => row.guestId));
    const unregistered = guests.find((guest) => !taken.has(guest.id));
    expect(unregistered).toBeDefined();

    const created = await memoryAdapter.registrations.create({
      eventId: "evt-atlas",
      guestId: unregistered!.id,
      status: "confirmed",
    });
    expect((await memoryAdapter.events.get("evt-atlas"))!.registrationCount).toBe(event.registrationCount + 1);

    await memoryAdapter.registrations.setStatus(created.id, "cancelled");
    expect((await memoryAdapter.events.get("evt-atlas"))!.registrationCount).toBe(event.registrationCount);
  });

  it("uses unique checked-in people in the demo post-event copy", async () => {
    const firstGuest = await memoryAdapter.guests.create({ name: "Ada Lovelace", contact: "ada-one@example.com" });
    const secondGuest = await memoryAdapter.guests.create({ name: "ada lovelace", contact: "ada-two@example.com" });
    const first = await memoryAdapter.registrations.create({ eventId: "evt-support-offsite", guestId: firstGuest.id, status: "confirmed" });
    const second = await memoryAdapter.registrations.create({ eventId: "evt-support-offsite", guestId: secondGuest.id, status: "confirmed" });
    await memoryAdapter.registrations.setCheckIn(first.id, { checkedInAt: "2027-02-19T18:00:00.000Z" });
    await memoryAdapter.registrations.setCheckIn(second.id, { checkedInAt: "2027-02-19T18:05:00.000Z" });

    const copy = await memoryAdapter.assistant.postEventCopy({ eventId: "evt-support-offsite" });

    expect(copy.thankYouMessage).toContain("1 guest");
    expect(copy.thankYouMessage).not.toContain("2 guests");
  });

  it("imports a name-only party and counts every attendee", async () => {
    const before = (await memoryAdapter.events.get("evt-atlas"))!.registrationCount;
    const guest = await memoryAdapter.guests.create({ name: "Mrs Bench Guest", contact: null });
    const registration = await memoryAdapter.registrations.create({
      eventId: "evt-atlas",
      guestId: guest.id,
      status: "confirmed",
      quantity: 3,
    });

    expect(guest.contact).toBeNull();
    expect(registration.quantity).toBe(3);
    expect((await memoryAdapter.events.get("evt-atlas"))!.registrationCount).toBe(before + 3);
  });

  it("rejects an imported party larger than the supported limit", async () => {
    const guest = await memoryAdapter.guests.create({ name: "Large group", contact: null });
    await expect(memoryAdapter.registrations.create({
      eventId: "evt-atlas",
      guestId: guest.id,
      quantity: 10_001,
    })).rejects.toThrow("between 1 and 10,000");
  });

  it("imports a 700-row guest list as one operation", async () => {
    const rows = Array.from({ length: 700 }, (_, index) => ({
      eventId: "evt-support-offsite",
      name: `Load Guest ${index + 1}`,
      contact: `load-${index + 1}@example.com`,
      quantity: 1,
    }));

    const imported = await memoryAdapter.registrations.importGuests(rows);

    expect(imported).toHaveLength(700);
    expect(await memoryAdapter.registrations.listForEvent("evt-support-offsite")).toHaveLength(700);
  });

  it("keeps exact spreadsheet fields on imported registrations", async () => {
    const [imported] = await memoryAdapter.registrations.importGuests([{
      eventId: "evt-atlas",
      name: "Source Column Guest",
      contact: "source-column@example.com",
      importedFields: [
        { label: "Full Name", value: "Source Column Guest" },
        { label: "Phone", value: "4085550101" },
        { label: "Source", value: "HubSpot" },
      ],
    }]);

    expect(imported!.importedFields).toEqual([
      { label: "Full Name", value: "Source Column Guest" },
      { label: "Phone", value: "4085550101" },
      { label: "Source", value: "HubSpot" },
    ]);
  });

  it("edits every registration and spreadsheet value together", async () => {
    const [imported] = await memoryAdapter.registrations.importGuests([{
      eventId: "evt-atlas",
      name: "Original Guest",
      contact: "original-guest@example.com",
      status: "pending",
      quantity: 1,
      importedFields: [
        { label: "Full Name", value: "Original Guest" },
        { label: "Phone", value: "4085550101" },
      ],
    }]);

    const updated = await memoryAdapter.registrations.updateDetails(imported!.id, {
      name: "Updated Guest",
      contact: "updated-guest@example.com",
      notes: "Vegetarian meal",
      status: "confirmed",
      segment: "Investor",
      organization: "Santa Clara University",
      quantity: 2,
      importedFields: [
        { label: "Full Name", value: "Updated Guest" },
        { label: "Phone", value: "4085550199" },
      ],
    });

    expect(updated).toMatchObject({
      status: "confirmed",
      segment: "Investor",
      organization: "Santa Clara University",
      quantity: 2,
      guest: {
        name: "Updated Guest",
        contact: "updated-guest@example.com",
        notes: "Vegetarian meal",
      },
    });
    expect(updated.importedFields).toEqual([
      { label: "Full Name", value: "Updated Guest" },
      { label: "Phone", value: "4085550199" },
    ]);
  });

  it("rolls back an imported guest when its registration fails", async () => {
    const guestCount = (await memoryAdapter.guests.list()).length;
    await expect(memoryAdapter.registrations.importGuests([{
      eventId: "evt-atlas",
      name: "Too Large",
      contact: "too-large@example.com",
      quantity: 10_001,
    }])).rejects.toThrow("between 1 and 10,000");
    expect(await memoryAdapter.guests.list()).toHaveLength(guestCount);
  });

  it("carries a segment through creation and lets it be changed or cleared", async () => {
    const guests = await memoryAdapter.guests.list();
    const taken = new Set((await memoryAdapter.registrations.listForEvent("evt-atlas")).map((row) => row.guestId));
    const guest = guests.find((candidate) => !taken.has(candidate.id))!;

    const created = await memoryAdapter.registrations.create({
      eventId: "evt-atlas",
      guestId: guest.id,
      // Whitespace is the realistic input, and it must not become a second category
      // that looks identical to "Sponsor" in the picker.
      segment: "  Sponsor  ",
    });
    expect(created.segment).toBe("Sponsor");

    expect((await memoryAdapter.registrations.setSegment(created.id, "VIP")).segment).toBe("VIP");
    expect((await memoryAdapter.registrations.setSegment(created.id, null)).segment).toBeNull();
    // An empty string is the same intent as null, not a category named "".
    await memoryAdapter.registrations.setSegment(created.id, "VIP");
    expect((await memoryAdapter.registrations.setSegment(created.id, "   ")).segment).toBeNull();
  });

  it("records which organization a guest represents, and clears it", async () => {
    // Santa Clara's ask: not just how many investors, but which funds they came from.
    const guests = await memoryAdapter.guests.list();
    const taken = new Set((await memoryAdapter.registrations.listForEvent("evt-atlas")).map((row) => row.guestId));
    const guest = guests.find((candidate) => !taken.has(candidate.id))!;

    const created = await memoryAdapter.registrations.create({
      eventId: "evt-atlas",
      guestId: guest.id,
      segment: "Investor",
      organization: "  Sequoia Capital  ",
    });
    expect(created.segment).toBe("Investor");
    expect(created.organization).toBe("Sequoia Capital");

    expect((await memoryAdapter.registrations.setOrganization(created.id, "Kleiner Perkins")).organization).toBe(
      "Kleiner Perkins",
    );
    expect((await memoryAdapter.registrations.setOrganization(created.id, "  ")).organization).toBeNull();
  });

  it("defaults to no segment when none was given", async () => {
    const guests = await memoryAdapter.guests.list();
    const taken = new Set((await memoryAdapter.registrations.listForEvent("evt-atlas")).map((row) => row.guestId));
    const guest = guests.find((candidate) => !taken.has(candidate.id))!;
    const created = await memoryAdapter.registrations.create({ eventId: "evt-atlas", guestId: guest.id });
    expect(created.segment).toBeNull();
    expect(created.organization).toBeNull();
    expect(created.checkedInAt).toBeNull();
  });

  it("records arrival details and supports undoing a check-in", async () => {
    const row = (await memoryAdapter.registrations.listForEvent("evt-cab"))[0]!;
    const arrivedAt = new Date().toISOString();

    const checkedIn = await memoryAdapter.registrations.setCheckIn(row.id, {
      checkedInAt: arrivedAt,
      checkInStation: "  North entrance  ",
      checkInNotes: "  Badge reprinted  ",
    });
    expect(checkedIn).toMatchObject({
      checkedInAt: arrivedAt,
      checkInStation: "North entrance",
      checkInNotes: "Badge reprinted",
    });

    const undone = await memoryAdapter.registrations.setCheckIn(row.id, { checkedInAt: null });
    expect(undone.checkedInAt).toBeNull();
    expect(undone.checkInStation).toBe("North entrance");
  });

  it("confirms an invited guest when they arrive", async () => {
    const pending = (await memoryAdapter.registrations.listForEvent("evt-cab")).find((row) => row.status === "pending")!;
    const checkedIn = await memoryAdapter.registrations.setCheckIn(pending.id, { checkedInAt: new Date().toISOString() });
    expect(checkedIn.status).toBe("confirmed");
  });

  it("creates a walk-in guest, confirmed registration and arrival as one operation", async () => {
    const before = (await memoryAdapter.events.get("evt-atlas"))!.registrationCount;
    const row = await memoryAdapter.registrations.createWalkIn("evt-atlas", {
      name: "Ada Walkin",
      contact: "ada.walkin@example.com",
      organization: "Analytical Engines",
      checkInStation: "East entrance",
    });
    expect(row).toMatchObject({
      status: "confirmed",
      segment: "Walk-in",
      organization: "Analytical Engines",
      checkInStation: "East entrance",
      guest: { name: "Ada Walkin", contact: "ada.walkin@example.com" },
    });
    expect(row.checkedInAt).not.toBeNull();
    expect((await memoryAdapter.events.get("evt-atlas"))!.registrationCount).toBe(before + 1);
  });

  it("does not leave a walk-in guest behind when the event is full", async () => {
    const event = (await memoryAdapter.events.get("evt-cab"))!;
    await memoryAdapter.events.update(event.id, { capacity: event.registrationCount });
    await expect(
      memoryAdapter.registrations.createWalkIn(event.id, {
        name: "Capacity Test",
        contact: "capacity.walkin@example.com",
      }),
    ).rejects.toThrow(/capacity/i);
    expect((await memoryAdapter.guests.list()).some((guest) => guest.contact === "capacity.walkin@example.com")).toBe(false);
  });

  it("refuses a second walk-in record for the same normalized full name", async () => {
    await memoryAdapter.registrations.createWalkIn("evt-atlas", {
      name: "Toby Hsu",
      contact: "toby.first@example.com",
    });
    await expect(
      memoryAdapter.registrations.createWalkIn("evt-atlas", {
        name: "  toby   HSU ",
        contact: "toby.second@example.com",
      }),
    ).rejects.toThrow(/already.*guest list/i);
  });

  it("refuses a duplicate registration", async () => {
    const existing = (await memoryAdapter.registrations.listForEvent("evt-cab")).find((row) => row.status === "confirmed")!;
    await expect(
      memoryAdapter.registrations.create({ eventId: "evt-cab", guestId: existing.guestId }),
    ).rejects.toThrow(/already registered/i);
  });

  it("accepts a category-specific public registration and updates the organizer list", async () => {
    const event = (await memoryAdapter.events.get("evt-skickoff"))!;
    await memoryAdapter.events.update(event.id, {
      registrationPage: { ...event.registrationPage, registrationTypes: ["General", "Investor"] },
    });
    const before = (await memoryAdapter.registrations.listForEvent("evt-skickoff")).length;
    const created = await memoryAdapter.registrations.registerPublic("demo-evt-skickoff", {
      name: "Ada Investor",
      email: "ada.investor@example.com",
      segment: "Investor",
      organization: "Analytical Engines",
    });
    expect(created).toMatchObject({
      status: "confirmed",
      segment: "Investor",
      organization: "Analytical Engines",
      confirmationEmailStatus: "skipped",
    });
    const after = await memoryAdapter.registrations.listForEvent("evt-skickoff");
    expect(after).toHaveLength(before + 1);
    expect(after.find((row) => row.id === created.id)?.guest?.name).toBe("Ada Investor");
  });

  it("refuses to exceed capacity", async () => {
    // The advisory board seats 24 and the seed fills 12; push it to the limit.
    const guests = await memoryAdapter.guests.list();
    let added = 0;
    for (const guest of guests) {
      try {
        await memoryAdapter.registrations.create({ eventId: "evt-cab", guestId: guest.id, status: "confirmed" });
        added += 1;
      } catch (error) {
        if (error instanceof DataError && error.code === "conflict" && /capacity/i.test(error.message)) {
          expect((await memoryAdapter.events.get("evt-cab"))!.registrationCount).toBe(24);
          expect(added).toBeGreaterThan(0);
          return;
        }
      }
    }
    throw new Error("capacity was never enforced");
  });

  it("removes an guest's registrations and fixes the counts", async () => {
    const rows = await memoryAdapter.registrations.listForEvent("evt-cab");
    const target = rows[0]!;
    const before = (await memoryAdapter.events.get("evt-cab"))!.registrationCount;
    await memoryAdapter.guests.remove(target.guestId);
    expect((await memoryAdapter.events.get("evt-cab"))!.registrationCount).toBe(before - 1);
  });
});

describe("volunteers", () => {
  it("creates, updates and removes event-scoped shifts", async () => {
    const created = await memoryAdapter.volunteers.create("evt-cab", {
      dayNumber: 2,
      name: "Cassandra Gomez",
      role: "Welcome desk",
      email: "cassandra@example.com",
      startTime: "08:00",
      endTime: "12:00",
      notes: "Arrive at the east entrance.",
    });
    expect(created.status).toBe("scheduled");
    expect(created.dayNumber).toBe(2);
    expect((await memoryAdapter.volunteers.list("evt-cab")).some((row) => row.id === created.id)).toBe(true);
    expect((await memoryAdapter.volunteers.list("evt-gala")).some((row) => row.id === created.id)).toBe(false);

    const updated = await memoryAdapter.volunteers.update("evt-cab", created.id, {
      status: "confirmed",
      startTime: "07:45",
    });
    expect(updated).toMatchObject({ status: "confirmed", startTime: "07:45" });

    await memoryAdapter.volunteers.remove("evt-cab", created.id);
    expect((await memoryAdapter.volunteers.list("evt-cab")).some((row) => row.id === created.id)).toBe(false);
  });

  it("removes volunteer shifts when their event is deleted", async () => {
    expect((await memoryAdapter.volunteers.list("evt-gala")).length).toBeGreaterThan(0);
    await memoryAdapter.events.remove("evt-gala");
    expect(await memoryAdapter.volunteers.list("evt-gala")).toEqual([]);
  });

  it("fills an open staffing requirement through public self-signup", async () => {
    const before = (await memoryAdapter.events.getByShareToken("demo-evt-skickoff"))!.volunteerNeeds[0]!;
    expect(before).toMatchObject({ role: "Welcome desk", filledCount: 1, openCount: 1, isFull: false });
    await memoryAdapter.volunteerNeeds.signupPublic("demo-evt-skickoff", {
      needId: before.id,
      name: "Grace Volunteer",
      email: "grace.volunteer@example.com",
    });
    const after = (await memoryAdapter.events.getByShareToken("demo-evt-skickoff"))!.volunteerNeeds[0]!;
    expect(after).toMatchObject({ filledCount: 2, openCount: 0, isFull: true });
    expect((await memoryAdapter.volunteers.list("evt-skickoff")).some((row) => row.name === "Grace Volunteer")).toBe(true);
  });

  it("keeps closed and fully staffed requirements visible on the public schedule", async () => {
    const before = (await memoryAdapter.events.getByShareToken("demo-evt-skickoff"))!.volunteerNeeds[0]!;
    await memoryAdapter.volunteerNeeds.update("evt-skickoff", before.id, { signupOpen: false });
    const schedule = (await memoryAdapter.events.getByShareToken("demo-evt-skickoff"))!.volunteerNeeds;
    expect(schedule).toContainEqual(expect.objectContaining({ id: before.id, signupOpen: false }));
  });
});

describe("live team updates", () => {
  it("stores an event-scoped update in newest-first order and event history", async () => {
    const created = await memoryAdapter.teamUpdates.create("evt-cab", {
      kind: "vendor-delay",
      message: "Catering is 20 minutes late.",
    });
    expect(created).toMatchObject({ kind: "vendor-delay", message: "Catering is 20 minutes late." });
    expect((await memoryAdapter.teamUpdates.list("evt-cab"))[0]).toMatchObject({ id: created.id });
    expect((await memoryAdapter.teamUpdates.list("evt-gala")).some((row) => row.id === created.id)).toBe(false);
    expect((await memoryAdapter.history.list("evt-cab")).some((row) => row.id === created.id && row.resource === "team-update")).toBe(true);
  });
});

describe("check-in stations", () => {
  it("stores an event's entrance lanes and equipment plan", async () => {
    const volunteer = await memoryAdapter.volunteers.create("evt-cab", {
      name: "Jordan Lee",
      role: "Welcome desk",
      startTime: "08:00",
      endTime: "12:00",
    });
    const created = await memoryAdapter.checkInStations.create("evt-cab", {
      name: "East entrance",
      lane: "Last names A-M",
      leadVolunteerId: volunteer.id,
      lead: "Jordan Lee",
      deviceCount: 3,
      notes: "Keep accessibility lane clear.",
    });
    expect(created).toMatchObject({ name: "East entrance", lane: "Last names A-M", leadVolunteerId: volunteer.id, deviceCount: 3 });
    expect((await memoryAdapter.checkInStations.list("evt-gala")).some((row) => row.id === created.id)).toBe(false);

    const updated = await memoryAdapter.checkInStations.update("evt-cab", created.id, { deviceCount: 4 });
    expect(updated.deviceCount).toBe(4);

    await memoryAdapter.checkInStations.remove("evt-cab", created.id);
    expect((await memoryAdapter.checkInStations.list("evt-cab")).some((row) => row.id === created.id)).toBe(false);
  });

  it("removes station plans when their event is deleted", async () => {
    expect((await memoryAdapter.checkInStations.list("evt-skickoff")).length).toBeGreaterThan(0);
    await memoryAdapter.events.remove("evt-skickoff");
    expect(await memoryAdapter.checkInStations.list("evt-skickoff")).toEqual([]);
  });
});

describe("tickets", () => {
  it("sells against a share token and creates the buyer as an guest", async () => {
    const { shareToken } = await memoryAdapter.events.share("evt-gala");
    const [ticket] = await memoryAdapter.tickets.list("evt-gala");
    const soldBefore = ticket!.quantitySold;
    const registrationsBefore = (await memoryAdapter.registrations.listForEvent("evt-gala")).length;

    await memoryAdapter.tickets.purchase(shareToken, ticket!.id, {
      name: "Sam Buyer",
      contact: "sam.buyer@example.com",
      phone: "408-555-0101",
      quantity: 2,
    });

    const after = (await memoryAdapter.tickets.list("evt-gala")).find((t) => t.id === ticket!.id)!;
    expect(after.quantitySold).toBe(soldBefore + 2);
    expect((await memoryAdapter.registrations.listForEvent("evt-gala")).length).toBe(registrationsBefore + 1);
    expect((await memoryAdapter.guests.list()).some((a) => a.contact === "sam.buyer@example.com")).toBe(true);
  });

  it("reuses an existing guest rather than duplicating them", async () => {
    const { shareToken } = await memoryAdapter.events.share("evt-gala");
    const [ticket] = await memoryAdapter.tickets.list("evt-gala");
    const known = (await memoryAdapter.guests.list())[0]!;
    const countBefore = (await memoryAdapter.guests.list()).length;

    await memoryAdapter.tickets.purchase(shareToken, ticket!.id, {
      name: known.name,
      contact: known.contact!.toUpperCase(),
      phone: "408-555-0102",
      quantity: 1,
    });
    expect((await memoryAdapter.guests.list()).length).toBe(countBefore);
  });

  it("refuses to sell more than the allocation, naming what is left", async () => {
    const { shareToken } = await memoryAdapter.events.share("evt-gala");
    const table = (await memoryAdapter.tickets.list("evt-gala")).find((t) => t.name === "Table of ten")!;
    const remaining = table.quantityTotal - table.quantitySold;

    await expect(
      memoryAdapter.tickets.purchase(shareToken, table.id, {
        name: "Greedy",
        contact: "greedy@example.com",
        phone: "408-555-0103",
        quantity: remaining + 1,
      }),
    ).rejects.toThrow(new RegExp(`Only ${remaining} left`));
  });

  it("refuses an unknown or revoked share token", async () => {
    const [ticket] = await memoryAdapter.tickets.list("evt-gala");
    await expect(
      memoryAdapter.tickets.purchase("not-a-token", ticket!.id, { name: "A", contact: "a@b.c", phone: "408-555-0104", quantity: 1 }),
    ).rejects.toThrow(/no longer active/i);
  });

  it("won't shrink an allocation below what is already sold", async () => {
    const table = (await memoryAdapter.tickets.list("evt-gala")).find((t) => t.name === "Table of ten")!;
    await expect(
      memoryAdapter.tickets.update("evt-gala", table.id, { quantityTotal: 1 }),
    ).rejects.toThrow(/already sold/i);
  });
});

describe("raffle", () => {
  it("weights the draw by ticket quantity and closes the raffle", async () => {
    const [raffle] = await memoryAdapter.raffle.list("evt-gala");
    const drawn = await memoryAdapter.raffle.draw("evt-gala", raffle!.id);
    expect(drawn.status).toBe("drawn");
    expect(drawn.winnerName).toBeTruthy();
    expect(drawn.drawnAt).toBeTruthy();
  });

  it("won't draw with no tickets sold", async () => {
    const created = await memoryAdapter.raffle.create("evt-cab", { name: "Empty raffle", ticketPriceCents: 1000, totalTickets: 10 });
    await expect(memoryAdapter.raffle.draw("evt-cab", created.id)).rejects.toThrow(/no tickets/i);
  });

  it("won't sell past the ticket total", async () => {
    const created = await memoryAdapter.raffle.create("evt-cab", { name: "Small raffle", ticketPriceCents: 1000, totalTickets: 5 });
    await expect(
      memoryAdapter.raffle.sellTickets("evt-cab", created.id, { buyerName: "A", buyerEmail: "a@b.c", quantity: 6 }),
    ).rejects.toThrow(/Only 5 tickets left/);
  });
});

describe("auction proxy bidding", () => {
  it("keeps a maximum private and charges only the amount needed to lead", async () => {
    const item = await memoryAdapter.auction.create("evt-support-offsite", {
      title: "Weekend stay",
      startingBidCents: 1_000,
      bidIncrementCents: 100,
    });
    await memoryAdapter.auction.publishItem("evt-support-offsite", item.id, true);
    const { auctionPublicToken } = await memoryAdapter.auction.share("evt-support-offsite");
    const first = await memoryAdapter.auction.registerPublic(auctionPublicToken, { name: "First Bidder", email: "first@example.com", phone: "4085550101", participantType: "remote" });
    const second = await memoryAdapter.auction.registerPublic(auctionPublicToken, { name: "Second Bidder", email: "second@example.com", phone: "4085550102", participantType: "remote" });

    expect((await memoryAdapter.auction.placePublicBid(auctionPublicToken, first.publicToken, item.id, 5_000)).item.currentBidCents).toBe(1_000);
    const losing = await memoryAdapter.auction.placePublicBid(auctionPublicToken, second.publicToken, item.id, 3_000);
    expect(losing).toMatchObject({ bidderIsLeading: false, minimumNextBidCents: 3_200 });
    expect(losing.item.currentBidCents).toBe(3_100);
    const winning = await memoryAdapter.auction.placePublicBid(auctionPublicToken, second.publicToken, item.id, 6_000);
    expect(winning).toMatchObject({ bidderIsLeading: true, minimumNextBidCents: 5_200 });
    expect(winning.item.currentBidCents).toBe(5_100);
  });
});

describe("vendors", () => {
  it("sends one private event packet per vendor and records the delivery", async () => {
    const plans = await memoryAdapter.floorplan.list("evt-gala");
    const base = {
      subject: "Final gala details",
      message: "Please review the attached plan.",
      includeRunOfShow: true,
      floorplanIds: plans.map((plan) => plan.id),
      requestId: "packet-request-1",
    };
    await memoryAdapter.vendorEventPackets.send("evt-gala", {
      ...base, vendorIds: [], testEmail: "demo@beebizy.com", consentConfirmed: false,
    });
    const result = await memoryAdapter.vendorEventPackets.send("evt-gala", {
      ...base,
      vendorIds: ["ven-goldengate", "ven-bloom"],
      consentConfirmed: true,
    });

    expect(result.sent).toBe(2);
    expect(result.failed).toBe(0);
    expect(result.attachmentNames).toEqual(expect.arrayContaining([
      "annual-partner-gala-fundraiser-run-of-show.pdf",
      "annual-partner-gala-fundraiser-floorplans.pdf",
    ]));
    expect((await memoryAdapter.vendorMessages.list("ven-goldengate")).at(-1)).toMatchObject({
      eventId: "evt-gala", subject: "Final gala details", deliveryError: null,
    });
    const history = await memoryAdapter.history.list("evt-gala");
    expect(history.filter((entry) => entry.resource === "vendor-packet" && entry.after?.test !== true)).toHaveLength(2);

    const repeated = await memoryAdapter.vendorEventPackets.send("evt-gala", {
      ...base, vendorIds: ["ven-goldengate", "ven-bloom"], consentConfirmed: true,
    });
    expect(repeated).toMatchObject({ sent: 0, skipped: 2 });
    expect((await memoryAdapter.vendorMessages.list("ven-goldengate")).filter((message) => message.subject === "Final gala details")).toHaveLength(1);

    const revised = { ...base, message: "Please review the revised plan." };
    await memoryAdapter.vendorEventPackets.send("evt-gala", { ...revised, vendorIds: [], testEmail: "demo@beebizy.com", consentConfirmed: false });
    const revisedResult = await memoryAdapter.vendorEventPackets.send("evt-gala", { ...revised, vendorIds: ["ven-goldengate", "ven-bloom"], consentConfirmed: true });
    expect(revisedResult.sent).toBe(2);
    expect((await memoryAdapter.vendorMessages.list("ven-goldengate")).filter((message) => message.subject === "Final gala details")).toHaveLength(2);
  });

  it("requires the signed-in test address and an exact successful test before a vendor send", async () => {
    const draft = {
      vendorIds: ["ven-goldengate"], subject: "Final details", message: "Version one", includeRunOfShow: false,
      floorplanIds: [], requestId: "packet-request-privacy", consentConfirmed: true,
    };
    await expect(memoryAdapter.vendorEventPackets.send("evt-gala", { ...draft, vendorIds: [], testEmail: "someone@example.com", consentConfirmed: false })).rejects.toThrow(/signed-in email/i);
    await expect(memoryAdapter.vendorEventPackets.send("evt-gala", draft)).rejects.toThrow(/successful test/i);
    await memoryAdapter.vendorEventPackets.send("evt-gala", { ...draft, vendorIds: [], testEmail: "demo@beebizy.com", consentConfirmed: false });
    await expect(memoryAdapter.vendorEventPackets.send("evt-gala", { ...draft, message: "Version two" })).rejects.toThrow(/successful test/i);
  });

  it("recomputes the thread summary and unread count after a send", async () => {
    const before = (await memoryAdapter.vendors.get("ven-goldengate"))!;
    expect(before.unreadCount).toBeGreaterThan(0);

    await memoryAdapter.vendorMessages.send("ven-goldengate", { content: "450 confirmed.", senderName: "You" });
    const after = (await memoryAdapter.vendors.get("ven-goldengate"))!;
    expect(after.lastMessage).toBe("450 confirmed.");
    expect(after.lastDirection).toBe("outbound");

    await memoryAdapter.vendorMessages.markThreadRead("ven-goldengate");
    expect((await memoryAdapter.vendors.get("ven-goldengate"))!.unreadCount).toBe(0);
  });

  it("removes bookings and messages when a vendor is deleted", async () => {
    await memoryAdapter.vendors.remove("ven-goldengate");
    const bookings = await memoryAdapter.eventVendors.list("evt-skickoff");
    expect(bookings.some((booking) => booking.vendorId === "ven-goldengate")).toBe(false);
    expect(await memoryAdapter.vendorMessages.list("ven-goldengate")).toEqual([]);
  });

  it("persists one complete vendor order and rejects stale partial orders", async () => {
    const before = await memoryAdapter.eventVendors.list("evt-skickoff");
    const reversedIds = before.map((booking) => booking.id).reverse();

    const reordered = await memoryAdapter.eventVendors.reorder("evt-skickoff", reversedIds);
    expect(reordered.map((booking) => booking.id)).toEqual(reversedIds);
    expect((await memoryAdapter.eventVendors.list("evt-skickoff")).map((booking) => booking.id)).toEqual(reversedIds);

    await expect(memoryAdapter.eventVendors.reorder("evt-skickoff", reversedIds.slice(1))).rejects.toThrow(/list changed/i);
    expect((await memoryAdapter.eventVendors.list("evt-skickoff")).map((booking) => booking.id)).toEqual(reversedIds);
  });

  it("stores vendor Run of Show timing and keeps payment plans synced to contracted amounts", async () => {
    const booking = (await memoryAdapter.eventVendors.list("evt-gala")).find((row) => row.vendorId === "ven-goldengate")!;

    const timed = await memoryAdapter.eventVendors.update("evt-gala", booking.id, {
      arrivalTime: "11:30",
      serviceTime: "19:00",
      departureTime: "19:00",
      feeCents: 2_000_000,
      clientChargeCents: 2_600_000,
    });
    expect(timed).toMatchObject({ arrivalTime: "11:30", serviceTime: "19:00", departureTime: "19:00", feeCents: 2_000_000, clientChargeCents: 2_600_000 });
    expect((await memoryAdapter.vendorPaymentPlans.list("evt-gala")).find((plan) => plan.vendorName === "Golden Gate Catering")?.totalAmountCents).toBe(2_000_000);

    await memoryAdapter.deposits.create("evt-gala", {
      vendorName: "Golden Gate Catering",
      amountCents: 1_000_000,
      status: "paid",
    });
    await expect(memoryAdapter.eventVendors.update("evt-gala", booking.id, { feeCents: 999_999 })).rejects.toThrow(/deposits already paid/i);
    expect((await memoryAdapter.eventVendors.list("evt-gala")).find((row) => row.id === booking.id)?.feeCents).toBe(2_000_000);
    await expect(memoryAdapter.eventVendors.update("evt-gala", booking.id, { clientChargeCents: -1 })).rejects.toThrow(/cannot be negative/i);
  });
});

describe("locations", () => {
  it("refuses to delete a venue that still has events", async () => {
    await expect(memoryAdapter.locations.remove("loc-moscone")).rejects.toThrow(/still has events/i);
  });

  it("updates the venue snapshot embedded in each event", async () => {
    await memoryAdapter.locations.update("loc-moscone", { name: "Moscone Renamed" });
    const events = await memoryAdapter.events.list({ locationId: "loc-moscone" });
    expect(events.every((event) => event.locationRecord?.name === "Moscone Renamed")).toBe(true);
  });
});

describe("vendor paperwork", () => {
  it("autosaves with revision fencing and completes the no-login upload flow", async () => {
    const booking = (await memoryAdapter.eventVendors.list("evt-gala")).find((row) => row.vendorId === "ven-goldengate")!;
    const contract = new File(["contract"], "venue-contract.pdf", { type: "application/pdf" });

    await memoryAdapter.vendorPaperwork.saveDraft("evt-gala", booking.id, {
      contractRequired: true,
      coiRequired: true,
      minimumCoverageCents: 100_000_000,
      additionalInsured: "Beebizy Demo School",
      instructions: "Upload both files here.",
    }, 200);
    await memoryAdapter.vendorPaperwork.saveDraft("evt-gala", booking.id, {
      contractRequired: false,
      coiRequired: false,
    }, 199);

    const fenced = (await memoryAdapter.eventVendors.list("evt-gala")).find((row) => row.id === booking.id)!;
    expect(fenced.paperwork).toMatchObject({ revision: 200, contractRequired: true, coiRequired: true });

    await memoryAdapter.vendorPaperwork.uploadContract("evt-gala", booking.id, contract);
    const sent = await memoryAdapter.vendorPaperwork.sendRequest("evt-gala", booking.id);
    expect(sent.paperwork.publicToken).toBeTruthy();
    expect(sent.paperwork.deliveredAt).toBeTruthy();

    const token = sent.paperwork.publicToken!;
    await memoryAdapter.vendorPaperwork.uploadPublic(token, "contract", new File(["signed"], "signed.pdf", { type: "application/pdf" }));
    const underinsured = await memoryAdapter.vendorPaperwork.uploadPublic(
      token,
      "coi",
      new File(["insurance"], "coi.pdf", { type: "application/pdf" }),
      { expiresAt: new Date(Date.now() + 86_400_000).toISOString(), coverageCents: 50_000_000 },
    );
    expect(underinsured.paperwork.contractStatus).toBe("received");
    expect(underinsured.paperwork.coiStatus).toBe("needs-changes");

    const approved = await memoryAdapter.vendorPaperwork.review("evt-gala", booking.id, {
      contractStatus: "approved",
      coiStatus: "approved",
    });
    expect(approved.paperwork).toMatchObject({ contractStatus: "approved", coiStatus: "approved" });
  });

  it("does not send an empty request", async () => {
    const booking = (await memoryAdapter.eventVendors.list("evt-gala"))[0]!;
    await expect(memoryAdapter.vendorPaperwork.sendRequest("evt-gala", booking.id)).rejects.toThrow(/choose a contract/i);
  });

  it("accepts an external e-signature link and schedules reminders without a contract upload", async () => {
    const booking = (await memoryAdapter.eventVendors.list("evt-gala"))[0]!;
    await memoryAdapter.vendorPaperwork.saveDraft("evt-gala", booking.id, {
      contractRequired: true,
      coiRequired: false,
      contractSigningUrl: "https://demo.docusign.net/signing/example",
      reminderIntervalDays: 7,
    }, 500);
    const sent = await memoryAdapter.vendorPaperwork.sendRequest("evt-gala", booking.id);
    expect(sent.paperwork.contractSigningUrl).toContain("docusign.net");
    expect(sent.paperwork.nextReminderAt).toBeTruthy();
    expect(sent.paperwork.reminderIntervalDays).toBe(7);
  });
});

describe("analytics", () => {
  it("computes portfolio totals from one pass, not a query per event", async () => {
    const portfolio = await memoryAdapter.analytics.portfolio();
    expect(portfolio.eventsTotal).toBeGreaterThan(5);
    expect(portfolio.registrationsConfirmed).toBeGreaterThan(0);
    expect(portfolio.budgetPlannedCents).toBeGreaterThan(0);
    expect(portfolio.revenueCents).toBeGreaterThan(0);
  });

  it("returns health for every event, or just the ones asked for", async () => {
    const all = await memoryAdapter.analytics.health();
    expect(all.length).toBe((await memoryAdapter.events.list()).length);

    const one = await memoryAdapter.analytics.health(["evt-skickoff"]);
    expect(one).toHaveLength(1);
    expect(one[0]!.checklistTotal).toBeGreaterThan(0);
  });

  it("surfaces the seeded unconfirmed-catering risk on the near event", async () => {
    const attention = await memoryAdapter.analytics.attention();
    const kickoff = attention.filter((item) => item.eventId === "evt-skickoff");
    expect(kickoff.some((item) => item.level === "urgent")).toBe(true);
    expect(kickoff.some((item) => /catering/i.test(item.message))).toBe(true);
  });

  it("orders the worklist most urgent first", async () => {
    const attention = await memoryAdapter.analytics.attention();
    for (let i = 1; i < attention.length; i += 1) {
      expect(attention[i - 1]!.weight <= attention[i]!.weight).toBe(true);
    }
  });
});

describe("floorplan", () => {
  it("reads the seeded rooms and totals the ballroom's seats", async () => {
    const plans = await memoryAdapter.floorplan.list("evt-gala");
    expect(plans.length).toBeGreaterThan(1);
    const ballroom = plans.find((plan) => plan.name.startsWith("Ballroom"))!;
    expect(ballroom.items.length).toBeGreaterThan(10);
    // Eleven ten-seat tables in the seed.
    expect(ballroom.items.reduce((total, item) => total + (item.seats ?? 0), 0)).toBe(110);
  });

  it("shares exactly one read-only floorplan through its own token", async () => {
    const plans = await memoryAdapter.floorplan.list("evt-gala");
    const ballroom = plans.find((plan) => plan.name.startsWith("Ballroom"))!;
    const terrace = plans.find((plan) => plan.id !== ballroom.id)!;
    const shared = await memoryAdapter.floorplan.share("evt-gala", ballroom.id);
    const repeated = await memoryAdapter.floorplan.share("evt-gala", ballroom.id);
    await memoryAdapter.floorplan.save(ballroom.id, { name: "Updated ballroom", items: ballroom.items, room: ballroom.room });
    const payload = await memoryAdapter.floorplan.getPublic(shared.shareToken);

    expect(repeated).toEqual(shared);
    expect(payload).toMatchObject({ eventTitle: "Annual Partner Gala & Fundraiser", floorplan: { id: ballroom.id, name: "Updated ballroom" } });
    expect(payload?.floorplan.id).not.toBe(terrace.id);
    expect(await memoryAdapter.floorplan.getPublic("not-a-token")).toBeNull();
  });

  it("returns an empty list for an event with no rooms", async () => {
    expect(await memoryAdapter.floorplan.list("evt-cab")).toEqual([]);
  });

  it("round-trips a saved room", async () => {
    const created = await memoryAdapter.floorplan.create("evt-cab", {
      name: "U-shape, 24 seats",
      room: {
        shape: "l-shape",
        widthFeet: 90,
        lengthFeet: 60,
        points: [
          { x: 2, y: 2 },
          { x: 98, y: 2 },
          { x: 98, y: 48 },
          { x: 58, y: 48 },
          { x: 58, y: 98 },
          { x: 2, y: 98 },
        ],
      },
      items: [
        { id: "a", shape: "long-table", label: "Top", x: 50, y: 20, seats: 8 },
        { id: "b", shape: "long-table", label: "Left", x: 20, y: 50, seats: 8 },
        { id: "c", shape: "long-table", label: "Right", x: 80, y: 50, seats: 8 },
      ],
    });
    expect(created.name).toBe("U-shape, 24 seats");

    const [reread] = await memoryAdapter.floorplan.list("evt-cab");
    expect(reread!.items).toHaveLength(3);
    expect(reread!.room).toMatchObject({ shape: "l-shape", widthFeet: 90, lengthFeet: 60 });
    expect(reread!.items.reduce((total, item) => total + (item.seats ?? 0), 0)).toBe(24);
  });

  it("adds rooms alongside each other rather than overwriting", async () => {
    // The whole point of the change: a second room used to replace the first, so
    // indoor-plus-outdoor was impossible to describe.
    await memoryAdapter.floorplan.create("evt-cab", { name: "Indoors", items: [] });
    await memoryAdapter.floorplan.create("evt-cab", { name: "Garden", items: [] });
    expect((await memoryAdapter.floorplan.list("evt-cab")).map((plan) => plan.name)).toEqual([
      "Indoors",
      "Garden",
    ]);
  });

  it("saves one room without touching its neighbours", async () => {
    const indoors = await memoryAdapter.floorplan.create("evt-cab", { name: "Indoors", items: [] });
    await memoryAdapter.floorplan.create("evt-cab", { name: "Garden", items: [] });
    await memoryAdapter.floorplan.save(indoors.id, { name: "Indoors — revised", items: [] });
    expect((await memoryAdapter.floorplan.list("evt-cab")).map((plan) => plan.name)).toEqual([
      "Indoors — revised",
      "Garden",
    ]);
  });

  it("removes a single room and leaves the rest", async () => {
    const plans = await memoryAdapter.floorplan.list("evt-gala");
    await memoryAdapter.floorplan.remove(plans[0]!.id);
    const remaining = await memoryAdapter.floorplan.list("evt-gala");
    expect(remaining).toHaveLength(plans.length - 1);
    expect(remaining.some((plan) => plan.id === plans[0]!.id)).toBe(false);
  });

  it("hands back a detached copy", async () => {
    const [plan] = await memoryAdapter.floorplan.list("evt-gala");
    plan!.items[0]!.label = "Mutated";
    const [reread] = await memoryAdapter.floorplan.list("evt-gala");
    expect(reread!.items[0]!.label).not.toBe("Mutated");
  });

  it("goes away when the event is deleted", async () => {
    await memoryAdapter.events.remove("evt-gala");
    expect(await memoryAdapter.floorplan.list("evt-gala")).toEqual([]);
  });

  it("refuses a room on an event that does not exist", async () => {
    await expect(memoryAdapter.floorplan.create("nope", { name: "x", items: [] })).rejects.toThrow(
      /no longer exists/i,
    );
  });

  it("refuses to save a room that no longer exists", async () => {
    await expect(memoryAdapter.floorplan.save("nope", { name: "x", items: [] })).rejects.toThrow(
      /no longer exists/i,
    );
  });
});

describe("templates", () => {
  it("replaces contents atomically and keeps the counts in step", async () => {
    const before = (await memoryAdapter.templates.get("tpl-offsite"))!;
    expect(before.checklistCount).toBe(before.checklistItems.length);

    const updated = await memoryAdapter.templates.replaceContents("tpl-offsite", {
      checklistItems: before.checklistItems.slice(0, 2),
      runOfShowItems: [],
      budgetItems: before.budgetItems,
    });

    expect(updated.checklistCount).toBe(2);
    expect(updated.checklistItems).toHaveLength(2);
    expect(updated.runOfShowCount).toBe(0);
    expect(updated.budgetCount).toBe(before.budgetItems.length);

    // The summary the library lists must agree with the document.
    const listed = (await memoryAdapter.templates.list()).find((t) => t.id === "tpl-offsite")!;
    expect(listed.checklistCount).toBe(2);
    expect(listed.runOfShowCount).toBe(0);
  });

  it("refuses to replace contents on a template that does not exist", async () => {
    await expect(
      memoryAdapter.templates.replaceContents("nope", { checklistItems: [], runOfShowItems: [], budgetItems: [] }),
    ).rejects.toThrow(/no longer exists/i);
  });
});

describe("open tasks", () => {
  it("lists only incomplete tasks on live events", async () => {
    const tasks = await memoryAdapter.analytics.openTasks();
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.every((task) => !task.completed)).toBe(true);
    // The seed's completed and cancelled events both carry checklist items.
    expect(tasks.some((task) => task.eventId === "evt-townhall")).toBe(false);
    expect(tasks.some((task) => task.eventId === "evt-roadshow")).toBe(false);
  });

  it("carries enough of the event to be shown outside it", async () => {
    const task = (await memoryAdapter.analytics.openTasks())[0]!;
    expect(task.eventTitle).toBeTruthy();
    expect(task.eventDate).toBeTruthy();
    expect(typeof task.overdue).toBe("boolean");
  });

  it("puts overdue work first", async () => {
    const tasks = await memoryAdapter.analytics.openTasks();
    const lastOverdue = tasks.map((task) => task.overdue).lastIndexOf(true);
    const firstClear = tasks.map((task) => task.overdue).indexOf(false);
    if (lastOverdue !== -1 && firstClear !== -1) expect(lastOverdue).toBeLessThan(firstClear);
  });

  it("drops a task once it is completed", async () => {
    const before = await memoryAdapter.analytics.openTasks();
    const target = before[0]!;
    await memoryAdapter.checklist.update(target.eventId, target.id, { completed: true });
    const after = await memoryAdapter.analytics.openTasks();
    expect(after.some((task) => task.id === target.id)).toBe(false);
    expect(after).toHaveLength(before.length - 1);
  });
});

describe("boards", () => {
  it("lists the seeded boards, newest first", async () => {
    const boards = await memoryAdapter.canvases.list();
    expect(boards.length).toBe(2);
    expect(boards[0]!.createdAt >= boards[1]!.createdAt).toBe(true);
  });

  it("keeps a board that is not attached to any event", async () => {
    const boards = await memoryAdapter.canvases.list();
    expect(boards.some((board) => board.eventId === null)).toBe(true);
  });

  it("round-trips cards", async () => {
    const created = await memoryAdapter.canvases.create({ name: "Palette study" });
    expect(created.cards).toEqual([]);

    const saved = await memoryAdapter.canvases.replaceCards(created.id, [
      { id: "a", kind: "swatch", content: "#123456", caption: "Ink", x: 10, y: 10, width: 12, color: "#123456" },
      { id: "b", kind: "note", content: "Colder than the gala.", caption: null, x: 40, y: 20, width: 24, color: "#dbeafe" },
    ]);
    expect(saved.cards).toHaveLength(2);

    const reread = await memoryAdapter.canvases.get(created.id);
    expect(reread!.cards.map((card) => card.kind)).toEqual(["swatch", "note"]);
  });

  it("hands back a detached copy", async () => {
    const board = await memoryAdapter.canvases.get("cvs-gala-look");
    board!.cards[0]!.content = "Mutated";
    expect((await memoryAdapter.canvases.get("cvs-gala-look"))!.cards[0]!.content).not.toBe("Mutated");
  });

  it("detaches rather than deletes when its event goes", async () => {
    expect((await memoryAdapter.canvases.get("cvs-gala-look"))!.eventId).toBe("evt-gala");
    await memoryAdapter.events.remove("evt-gala");
    const board = await memoryAdapter.canvases.get("cvs-gala-look");
    // The concepting work outlives the event it was for.
    expect(board).not.toBeNull();
    expect(board!.eventId).toBeNull();
    expect(board!.cards.length).toBeGreaterThan(0);
  });

  it("throws for a board that does not exist", async () => {
    await expect(memoryAdapter.canvases.replaceCards("nope", [])).rejects.toThrow(/no longer exists/i);
  });
});

describe("settings", () => {
  it("round-trips a preference", async () => {
    await memoryAdapter.settings.update({ homeGrouping: "category", currency: "GBP" });
    const settings = await memoryAdapter.settings.get();
    expect(settings.homeGrouping).toBe("category");
    expect(settings.currency).toBe("GBP");
  });
});

describe("rfps", () => {
  it("returns each RFP with its responses attached, newest RFP first", async () => {
    const rfps = await memoryAdapter.rfps.list("evt-gala");
    expect(rfps.length).toBe(2);
    for (let i = 1; i < rfps.length; i += 1) {
      expect(rfps[i - 1]!.createdAt >= rfps[i]!.createdAt).toBe(true);
    }
    const catering = rfps.find((rfp) => rfp.id === "rfp-gala-catering")!;
    expect(catering.responses.length).toBe(3);
    expect(catering.responses.map((r) => r.vendorName)).toContain("Golden Gate Catering");
  });

  it("scopes RFPs to their event", async () => {
    const kickoff = await memoryAdapter.rfps.list("evt-skickoff");
    expect(kickoff.every((rfp) => rfp.eventId === "evt-skickoff")).toBe(true);
    expect(kickoff.map((rfp) => rfp.id)).not.toContain("rfp-gala-catering");
  });

  it("adds a response and moves it through its statuses", async () => {
    const added = await memoryAdapter.rfps.addResponse("evt-gala", "rfp-gala-catering", {
      vendorName: "Marina Feasts",
      quotedAmountCents: 2_600_000,
    });
    expect(added.status).toBe("pending");

    const accepted = await memoryAdapter.rfps.setResponseStatus(
      "evt-gala",
      "rfp-gala-catering",
      added.id,
      "accepted",
    );
    expect(accepted.status).toBe("accepted");

    const stored = (await memoryAdapter.rfps.list("evt-gala"))
      .find((rfp) => rfp.id === "rfp-gala-catering")!;
    expect(stored.responses.find((r) => r.id === added.id)!.status).toBe("accepted");
  });

  it("refuses to touch a response through the wrong event", async () => {
    await expect(
      memoryAdapter.rfps.addResponse("evt-skickoff", "rfp-gala-catering", { vendorName: "Nope" }),
    ).rejects.toBeInstanceOf(DataError);
  });

  it("deletes an RFP's responses along with it", async () => {
    await memoryAdapter.rfps.remove("evt-gala", "rfp-gala-catering");
    const rfps = await memoryAdapter.rfps.list("evt-gala");
    expect(rfps.map((rfp) => rfp.id)).not.toContain("rfp-gala-catering");
    await expect(
      memoryAdapter.rfps.setResponseStatus("evt-gala", "rfp-gala-catering", "rfpres-gala-catering-1", "received"),
    ).rejects.toBeInstanceOf(DataError);
  });
});

describe("deposits", () => {
  it("lists an event's deposits soonest-due first", async () => {
    const deposits = await memoryAdapter.deposits.list("evt-gala");
    expect(deposits.length).toBe(3);
    const due = deposits.map((deposit) => deposit.dueDate ?? "9999");
    expect([...due].sort()).toEqual(due);
  });

  it("creates, updates and removes a deposit", async () => {
    const created = await memoryAdapter.deposits.create("evt-gala", {
      vendorName: "Bloom & Vine",
      totalAmountCents: 500_000,
      amountCents: 120_000,
      balanceDueDate: "2026-11-01T12:00:00.000Z",
    });
    expect(created.status).toBe("pending");
    expect(created).toMatchObject({ totalAmountCents: 500_000, balanceDueDate: "2026-11-01T12:00:00.000Z" });

    const paid = await memoryAdapter.deposits.update("evt-gala", created.id, {
      status: "paid",
      paidBy: "Dana Kim",
    });
    expect(paid.status).toBe("paid");
    expect(paid.paidBy).toBe("Dana Kim");

    await memoryAdapter.deposits.remove("evt-gala", created.id);
    const remaining = await memoryAdapter.deposits.list("evt-gala");
    expect(remaining.map((deposit) => deposit.id)).not.toContain(created.id);
  });

  it("tracks one vendor plan across multiple paid deposits", async () => {
    const plan = await memoryAdapter.vendorPaymentPlans.create("evt-gala", {
      vendorName: "Bloom & Vine",
      totalAmountCents: 500_000,
      balanceDueDate: "2026-11-01T12:00:00.000Z",
    });
    const firstPayment = await memoryAdapter.deposits.create("evt-gala", {
      vendorName: "Bloom & Vine",
      amountCents: 120_000,
      status: "paid",
    });
    await memoryAdapter.deposits.create("evt-gala", {
      vendorName: "Bloom & Vine",
      amountCents: 80_000,
      status: "paid",
    });

    const updated = await memoryAdapter.vendorPaymentPlans.update("evt-gala", plan.id, {
      totalAmountCents: 450_000,
    });
    expect(firstPayment.paymentPlanId).toBe(plan.id);
    expect(updated.totalAmountCents).toBe(450_000);
    await expect(
      memoryAdapter.vendorPaymentPlans.update("evt-gala", plan.id, { totalAmountCents: 199_999 }),
    ).rejects.toBeInstanceOf(DataError);
  });

  it("does not let paid deposits exceed the vendor total", async () => {
    await memoryAdapter.vendorPaymentPlans.create("evt-gala", {
      vendorName: "Balance Guard Vendor",
      totalAmountCents: 100_000,
      balanceDueDate: "2026-11-01T12:00:00.000Z",
    });
    await memoryAdapter.deposits.create("evt-gala", {
      vendorName: "Balance Guard Vendor",
      amountCents: 75_000,
      status: "paid",
    });
    await expect(
      memoryAdapter.deposits.create("evt-gala", {
        vendorName: "Balance Guard Vendor",
        amountCents: 30_000,
        status: "paid",
      }),
    ).rejects.toBeInstanceOf(DataError);
  });

  it("tracks optional due dates and manual final-payment status", async () => {
    const plan = await memoryAdapter.vendorPaymentPlans.create("evt-gala", {
      vendorName: "Inline Tracker Vendor",
      totalAmountCents: 250_000,
    });
    expect(plan).toMatchObject({ balanceDueDate: null, finalStatus: "unpaid", finalPaidAt: null, lastPaidBy: null });

    await expect(memoryAdapter.vendorPaymentPlans.update("evt-gala", plan.id, { finalStatus: "paid" })).rejects.toThrow(/who made the final payment/i);
    const paid = await memoryAdapter.vendorPaymentPlans.update("evt-gala", plan.id, { lastPaidBy: "Laila", finalStatus: "paid" });
    expect(paid.finalStatus).toBe("paid");
    expect(paid.finalPaidAt).toBeTruthy();

    const reopened = await memoryAdapter.vendorPaymentPlans.update("evt-gala", plan.id, { finalStatus: "unpaid" });
    expect(reopened).toMatchObject({ finalStatus: "unpaid", finalPaidAt: null });
  });

  it("rejects a payment plan from another event", async () => {
    await expect(memoryAdapter.deposits.create("evt-gala", {
      paymentPlanId: "vpp-kickoff-venue",
      vendorName: "Moscone Center West",
      amountCents: 10_000,
      status: "paid",
    })).rejects.toBeInstanceOf(DataError);
  });
});

describe("team hours", () => {
  it("lists an event's staff time, largest booking first", async () => {
    const hours = await memoryAdapter.teamHours.list("evt-gala");
    expect(hours.length).toBeGreaterThan(0);
    const values = hours.map((entry) => entry.hours);
    expect([...values].sort((a, b) => b - a)).toEqual(values);
  });

  it("scopes entries to their event", async () => {
    const hours = await memoryAdapter.teamHours.list("evt-townhall");
    expect(hours.every((entry) => entry.eventId === "evt-townhall")).toBe(true);
  });
});

describe("product feedback", () => {
  it("stores feedback for the signed-in user and returns it newest first", async () => {
    const first = await memoryAdapter.feedback.create({
      category: "idea",
      message: "Let me duplicate an event from the calendar.",
      pagePath: "/app/calendar",
    });
    const second = await memoryAdapter.feedback.create({
      category: "bug",
      message: "The checklist did not keep my filter.",
      pagePath: "/app/events/evt-gala/checklist",
    });

    expect(first.userId).toBe("demo-owner");
    expect(first.workspaceId).toBe("demo-owner");
    expect(await memoryAdapter.feedback.list()).toEqual([second, first]);
  });
});

describe("event vendor creation and private form recovery",()=>{
  it("creates a vendor and event booking together for every derived event view",async()=>{
    const vendor=await memoryAdapter.vendors.create({name:"QA shared florist",category:"Decor",eventId:"evt-support-offsite",feeCents:50_000,description:"Stage flowers",contactPhone:"+1 415 555 0100"});
    const booking=(await memoryAdapter.eventVendors.list("evt-support-offsite")).find(row=>row.vendorId===vendor.id);
    expect(booking).toMatchObject({feeCents:50_000,notes:"Stage flowers",vendor:{name:"QA shared florist",contactPhone:"+1 415 555 0100"}});
    await memoryAdapter.vendors.update(vendor.id,{contactPhone:"+1 415 555 0199"});
    expect((await memoryAdapter.eventVendors.list("evt-support-offsite")).find(row=>row.vendorId===vendor.id)?.vendor?.contactPhone).toBe("+1 415 555 0199");
  });
  it("refuses a nonexistent event before adding a directory vendor",async()=>{
    const before=(await memoryAdapter.vendors.list()).length;
    await expect(memoryAdapter.vendors.create({name:"Missing event vendor",category:"Decor",eventId:"not-real"})).rejects.toThrow();
    expect((await memoryAdapter.vendors.list()).length).toBe(before);
  });
  it("preserves the whole private form and fences delayed writes after completion",async()=>{
    const draft={revision:200,discarded:false,values:{name:"Florist",eventId:"evt-support-offsite",cost:"500",charge:"700",phone:"123",category:"Decor",requestId:"submission-1"}};
    await memoryAdapter.editorDrafts.save("vendor-new",draft);
    expect(await memoryAdapter.editorDrafts.get("vendor-new")).toEqual(draft);
    await memoryAdapter.editorDrafts.save("vendor-new",{...draft,revision:201,discarded:true});
    await memoryAdapter.editorDrafts.save("vendor-new",draft);
    expect(await memoryAdapter.editorDrafts.get("vendor-new")).toMatchObject({revision:201,discarded:true});
  });
});

describe("run of show server drafts", () => {
  const draft = { dayNumber: 1, startTime: "09:00", title: "Doors open", duration: "15", assignee: "Mary", description: "Welcome guests" };

  it("keeps the newest revision and lets a discard tombstone beat delayed saves", async () => {
    await memoryAdapter.runOfShowDrafts.save("evt-gala", "new-1", draft, 2000);
    await memoryAdapter.runOfShowDrafts.save("evt-gala", "new-1", { ...draft, title: "Stale title" }, 1000);
    expect((await memoryAdapter.runOfShowDrafts.list("evt-gala"))[0]?.draft.title).toBe("Doors open");

    await memoryAdapter.runOfShowDrafts.discard("evt-gala", "new-1", 3000);
    await memoryAdapter.runOfShowDrafts.save("evt-gala", "new-1", { ...draft, title: "Delayed request" }, 2500);
    expect(await memoryAdapter.runOfShowDrafts.list("evt-gala")).toEqual([]);
  });
});

describe("event deletion", () => {
  it("cascades into rfps, deposits and team hours", async () => {
    await memoryAdapter.events.remove("evt-gala");
    expect(await memoryAdapter.rfps.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.deposits.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.teamHours.list("evt-gala")).toEqual([]);
    expect(await memoryAdapter.runOfShowDrafts.list("evt-gala")).toEqual([]);
  });
});
