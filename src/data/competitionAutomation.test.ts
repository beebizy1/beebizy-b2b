import { describe, it, expect } from "vitest";
import {
  newCompetition,
  emptyAward,
  type CompetitionSnapshot,
  type CompetitionEntrySummary,
  type CompetitionJudge,
  type CompetitionReviewSummary,
} from "./competitions";
import {
  defaultAutomationDocument,
  planCompetitionAutomation,
} from "./competitionAutomation";
import { memoryCompetitions as repo } from "./memory/competitions";
const now = new Date("2027-05-05T12:00:00Z");
function snapshot(): CompetitionSnapshot {
  const config = {
    ...newCompetition("Pitch competition"),
    virtualStartsAt: "2027-05-01T12:00:00Z",
    virtualEndsAt: "2027-05-06T12:00:00Z",
    liveStartsAt: "2027-05-01T12:00:00Z",
    liveEndsAt: "2027-05-06T12:00:00Z",
  };
  return {
    loaded: "workspace",
    program: {
      id: "p",
      publicToken: "public",
      config,
      revision: 1,
      updatedAt: now.toISOString(),
      history: [],
    },
    entries: [],
    entrySummaries: [],
    entryReviews: [],
    hasMoreEntryReviews: false,
    hasMoreMessages: false,
    judges: [],
    reviews: [],
    messages: [],
  };
}
const person = (id: string): CompetitionEntrySummary => ({
  id,
  programId: "p",
  revision: 1,
  submittedAt: now.toISOString(),
  updatedAt: now.toISOString(),
  decision: "pending",
  feedbackReleased: false,
  award: emptyAward(),
  document: { name: id, email: id + "@example.com", venture: id },
});
const judge = (id: string): CompetitionJudge => ({
  id,
  programId: "p",
  name: id,
  email: id + "@example.com",
  rounds: ["virtual", "live"],
  conflicts: [],
  active: true,
  survey: "",
});
const review = (
  entryId: string,
  judgeId: string,
): CompetitionReviewSummary => ({
  id: entryId + judgeId,
  programId: "p",
  entryId,
  judgeId,
  round: "virtual",
  revision: 1,
  submittedAt: null,
  updatedAt: now.toISOString(),
  score: null,
  conflict: false,
});
describe("competition workflow planning", () => {
  it("handles conflict-heavy pitches before unconstrained pitches so workload does not depend on ids", () => {
    const s = snapshot();
    s.entrySummaries = [person("a-easy"), person("z-hard")];
    s.judges = [
      judge("a"),
      judge("b"),
      { ...judge("c"), conflicts: ["z-hard"] },
      judge("z-hard"),
    ];
    const p = planCompetitionAutomation(
      s,
      {
        ...defaultAutomationDocument(),
        autoAssign: true,
        judgeIds: s.judges.map((j) => j.id),
      },
      now,
    );
    expect(p.assignments).toHaveLength(4);
    expect(new Set(p.assignments.map((a) => a.judgeId)).size).toBe(4);
    expect(p.assignments.slice(0, 2).every((a) => a.entryId === "z-hard")).toBe(
      true,
    );
  });
  it("balances independent reviews while excluding self-review, conflicts and revoked judges", () => {
    const s = snapshot();
    s.entrySummaries = [
      person("founder"),
      person("venture2"),
      person("venture3"),
    ];
    s.judges = [
      judge("a"),
      judge("b"),
      judge("founder"),
      { ...judge("revoked"), active: false },
    ];
    s.judges[0].conflicts = ["founder"];
    const d = {
      ...defaultAutomationDocument(),
      autoAssign: true,
      judgeIds: s.judges.map((j) => j.id),
    };
    const p = planCompetitionAutomation(s, d, now);
    expect(p.assignments).toHaveLength(5);
    expect(p.assignments).not.toContainEqual({
      entryId: "founder",
      judgeId: "a",
      round: "virtual",
    });
    expect(p.assignments).not.toContainEqual({
      entryId: "founder",
      judgeId: "founder",
      round: "virtual",
    });
    expect(p.assignments.some((a) => a.judgeId === "revoked")).toBe(false);
    expect(p.attention).toContain(
      "founder needs 1 more eligible virtual judge.",
    );
  });
  it("never assigns unsubmitted pitches or non-finalists to the live round", () => {
    const s = snapshot();
    s.entrySummaries = [
      { ...person("draft"), submittedAt: null },
      person("submitted"),
      { ...person("finalist"), decision: "finalist" },
    ];
    s.judges = [judge("a")];
    const p = planCompetitionAutomation(
      s,
      {
        ...defaultAutomationDocument(),
        autoAssign: true,
        judgeIds: ["a"],
        virtualReviews: 1,
        liveReviews: 1,
      },
      now,
    );
    expect(p.assignments.filter((a) => a.round === "live")).toEqual([
      { entryId: "finalist", judgeId: "a", round: "live" },
    ]);
    expect(p.assignments.some((a) => a.entryId === "draft")).toBe(false);
  });
  it("does not duplicate existing assignments or reassign a declared conflict", () => {
    const s = snapshot();
    s.entrySummaries = [person("pitch")];
    s.judges = [judge("a"), judge("b")];
    s.reviews = [
      {
        ...review("pitch", "a"),
        conflict: true,
        submittedAt: now.toISOString(),
      },
    ];
    const p = planCompetitionAutomation(
      s,
      {
        ...defaultAutomationDocument(),
        autoAssign: true,
        virtualReviews: 1,
        judgeIds: ["a", "b"],
      },
      now,
    );
    expect(p.assignments).toEqual([
      { entryId: "pitch", judgeId: "b", round: "virtual" },
    ]);
  });
  it("only reminds unfinished assigned judges inside the approved review window", () => {
    const s = snapshot();
    s.judges = [judge("a"), judge("b")];
    s.reviews = [
      review("pitch", "a"),
      { ...review("pitch", "b"), submittedAt: now.toISOString() },
    ];
    const d = { ...defaultAutomationDocument(), judgeIds: ["a", "b"] };
    expect(
      planCompetitionAutomation(s, d, now).reminders.map((r) => r.judgeId),
    ).toEqual(["a"]);
    expect(
      planCompetitionAutomation(s, d, new Date("2027-05-07T00:00:00Z"))
        .reminders,
    ).toEqual([]);
    expect(
      planCompetitionAutomation(s, d, new Date("2027-05-01T00:00:00Z"))
        .reminders,
    ).toEqual([]);
    expect(
      planCompetitionAutomation(s, { ...d, reminderMode: "off" }, now)
        .reminders,
    ).toEqual([]);
  });
  it("bounds each pass and gives each deadline reminder a stable id", () => {
    const s = snapshot();
    s.judges = [judge("a")];
    s.entrySummaries = Array.from({ length: 200 }, (_, i) => person("p" + i));
    s.reviews = [review("p0", "a")];
    const d = {
      ...defaultAutomationDocument(),
      autoAssign: true,
      virtualReviews: 1,
      judgeIds: ["a"],
    };
    const p = planCompetitionAutomation(s, d, now);
    expect(p.assignments).toHaveLength(25);
    expect(p.reminders[0].id).toBe(
      planCompetitionAutomation(s, d, now).reminders[0].id,
    );
    expect(p.reminders[0].text).toContain("Pitch competition");
  });
});
describe("saved competition workflow", () => {
  it("requires approval, preserves full unfinished drafts and does not duplicate work", async () => {
    let p = await repo.create("Automation QA");
    const start = new Date(Date.now() - 86400000).toISOString(),
      end = new Date(Date.now() + 3600000).toISOString();
    p = await repo.save(p.id, p.revision, {
      ...p.config,
      published: true,
      opensAt: start,
      closesAt: end,
      virtualStartsAt: start,
      virtualEndsAt: end,
    });
    const g = await repo.start(
      p.publicToken,
      "Founder",
      "automation-founder@example.com",
    );
    const entry = (await repo.founder(g.id, g.access)).entry;
    const saved = await repo.saveEntry(g.id, g.access, entry.revision, {
      ...entry.document,
      venture: "Automation venture",
      answers: Object.fromEntries(
        p.config.questions.map((q) => [q.id, "Complete synthetic answer"]),
      ),
    });
    await repo.submitEntry(g.id, g.access, saved.revision);
    const judges = await Promise.all(
      ["a", "b"].map((id) =>
        repo.addJudge(p.id, {
          name: id,
          email: `automation-${id}@example.com`,
          rounds: ["virtual"],
          conflicts: [],
        }),
      ),
    );
    let a = await repo.automation(p.id);
    a = await repo.saveAutomation(p.id, a.revision, {
      ...a.document,
      autoAssign: true,
      judgeIds: judges.map((j) => j.id),
    });
    await expect(repo.runAutomation(p.id)).rejects.toThrow(/Approve/);
    await expect(
      repo.approveAutomation(p.id, a.revision, p.revision, false),
    ).rejects.toThrow(/Review/);
    a = await repo.approveAutomation(p.id, a.revision, p.revision, true);
    const first = await repo.runAutomation(p.id);
    expect(first.lastResult).toMatchObject({
      assignments: 2,
      drafts: 2,
      sent: 0,
    });
    const second = await repo.runAutomation(p.id);
    expect(second.lastResult).toMatchObject({
      assignments: 0,
      drafts: 0,
      sent: 0,
    });
    expect((await repo.get(p.id)).reviews).toHaveLength(2);
    a = await repo.saveAutomation(p.id, a.revision, {
      ...a.document,
      reminderSubject: "",
      virtualReviews: 0,
      reminderText: "Unfinished custom message with every field retained",
    });
    expect((await repo.automation(p.id)).document.reminderText).toContain(
      "every field",
    );
    expect(a.history).toHaveLength(2);
    await expect(repo.runAutomation(p.id)).rejects.toThrow(/Approve/);
    await expect(
      repo.approveAutomation(p.id, a.revision, p.revision, true),
    ).rejects.toThrow();
    a = await repo.saveAutomation(p.id, a.revision, {
      ...a.document,
      virtualReviews: 2,
      reminderSubject: "Restored subject",
    });
    await repo.approveAutomation(p.id, a.revision, p.revision, true);
    const changed = await repo.runAutomation(p.id);
    expect(changed.lastResult?.drafts).toBe(0);
    expect(changed.lastResult?.attention.join(" ")).toContain(
      "earlier reminder drafts need review",
    );
    p = await repo.save(p.id, p.revision, {
      ...p.config,
      description: "A changed schedule document needs fresh authorization",
    });
    await expect(repo.runAutomation(p.id)).rejects.toThrow(/Approve/);
    await repo.pauseAutomation(p.id);
    expect((await repo.automation(p.id)).enabled).toBe(false);
  });
});
