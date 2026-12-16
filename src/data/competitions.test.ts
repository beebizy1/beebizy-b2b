import { describe, it, expect } from "vitest";
import { memoryCompetitions as repo } from "./memory/competitions";
import {
  newCompetition,
  competitionConfigSchema,
  competitionConfigRecoverySchema,
  entryDocumentRecoverySchema,
  entryDocumentSchema,
  reviewScore,
  scuTrackQuestion,
  scuTracks,
  previewReviewScore,
  scorecardTotal,
  validEnteredScores,
  sameCompetitionRubric,
  competitionCsv,
  competitionHistory,
  competitionMilestones,
  emptyEntry,
  awardSchema,
} from "./competitions";
async function ready() {
  let p = await repo.create("Business Pitch Competition");
  const start = new Date(Date.now() - 86400000).toISOString(),
    end = new Date(Date.now() + 86400000).toISOString();
  p = await repo.save(p.id, p.revision, {
    ...p.config,
    opensAt: start,
    closesAt: end,
    virtualStartsAt: start,
    virtualEndsAt: end,
    liveStartsAt: start,
    liveEndsAt: end,
    published: true,
  });
  return p;
}
async function applicant(
  p: Awaited<ReturnType<typeof ready>>,
  email = "founder@example.invalid",
) {
  const grant = await repo.start(p.publicToken, "Founder", email);
  let e = (await repo.founder(grant.id, grant.access)).entry;
  e = await repo.saveEntry(e.id, grant.access, e.revision, {
    ...e.document,
    venture: "Test venture",
    answers: Object.fromEntries(
      p.config.questions.map((q) => [q.id, "A complete, grounded answer."]),
    ),
  });
  e = await repo.submitEntry(e.id, grant.access, e.revision);
  return { e, grant };
}
describe("competition program workflow", () => {
  it("shares plan progress without invalidating settings or leaking work to founders", async () => {
    const p = await ready();
    const first = await repo.savePlan(p.id, 1, ["questions", "criteria"]);
    expect((await repo.get(p.id)).program.revision).toBe(p.revision);
    await expect(repo.savePlan(p.id, 1, ["roster"])).rejects.toThrow(/updated/);
    const settings = await repo.save(p.id, p.revision, {
      ...p.config,
      season: 2027,
    });
    expect(settings.config.planProgress).toEqual(first);
    const next = await repo.savePlan(p.id, first.revision, ["criteria"]);
    expect(next.history[0].document).toEqual(["questions", "criteria"]);
    const fresh = await repo.get(p.id);
    expect(fresh.program.config.planProgress).toEqual(next);
    expect(competitionConfigRecoverySchema.parse(fresh.program.config)).toEqual(
      fresh.program.config,
    );
    expect((await repo.publicProgram(p.publicToken)).config).not.toHaveProperty(
      "planProgress",
    );
    expect(
      (await repo.get((await ready()).id)).program.config.planProgress,
    ).toBeUndefined();
  });
  it("derives the results date only from a scheduled live start", () => {
    const config = newCompetition("Spring 2027");
    const results = () =>
      competitionMilestones(config).find((m) => m.label.startsWith("Results"))
        ?.at;
    expect(results()).toBe("");
    config.liveStartsAt = "2027-05-19T23:00:00.000Z";
    expect(results()).toBe("2027-05-12T23:00:00.000Z");
  });
  it("requires approved track materials and uses the correct live rubric for each SCU finalist", async () => {
    const p = await ready();
    const virtualRubric = p.config.virtualRubric;
    const highSchoolLiveRubric = [
      {
        id: "hs-test",
        label: "Test school criterion",
        description: "",
        weight: 1,
      },
    ];
    const liveRubric = [
      {
        id: "other-test",
        label: "Test university criterion",
        description: "",
        weight: 1,
      },
    ];
    const config = {
      ...p.config,
      virtualRubric,
      liveRubric,
      highSchoolLiveRubric,
      questions: [
        { id: scuTrackQuestion, label: "Applicant track", required: true },
        ...p.config.questions,
      ],
    };
    expect(
      competitionConfigSchema.safeParse({ ...config, highSchoolLiveRubric: [] })
        .success,
    ).toBe(false);
    expect(
      competitionConfigSchema.safeParse({
        ...config,
        virtualRubric: virtualRubric.map((c) => ({ ...c, weight: 0 })),
      }).success,
    ).toBe(false);
    const saved = await repo.save(p.id, p.revision, config);
    const judge = await repo.addJudge(p.id, {
      name: "Test judge",
      email: "panel@example.invalid",
      rounds: ["live"],
      conflicts: [],
    });
    for (const [i, track] of scuTracks.entries()) {
      const grant = await repo.start(
        p.publicToken,
        "Test founder",
        `track-${i}@example.invalid`,
      );
      let entry = (await repo.founder(grant.id, grant.access)).entry;
      const answers = Object.fromEntries(
        config.questions.map((q) => [
          q.id,
          q.id === scuTrackQuestion ? track : "Test answer",
        ]),
      );
      entry = await repo.saveEntry(entry.id, grant.access, entry.revision, {
        ...entry.document,
        venture: "Test venture",
        answers,
      });
      await expect(
        repo.submitEntry(entry.id, grant.access, entry.revision),
      ).rejects.toThrow(/video/i);
      entry = await repo.saveEntry(entry.id, grant.access, entry.revision, {
        ...entry.document,
        videoUrl: "https://example.invalid/video",
        deckUrl: "https://example.invalid/deck",
      });
      entry = await repo.submitEntry(entry.id, grant.access, entry.revision);
      await repo.updateEntry(p.id, entry.id, {
        revision: entry.revision,
        decision: "finalist",
      });
      const assigned = await repo.assign(p.id, entry.id, judge.id, "live");
      const expected =
        track === "High School" ? highSchoolLiveRubric : liveRubric;
      expect(assigned.rubric).toEqual(expected);
      const scored = await repo.saveReview(
        judge.id,
        judge.access,
        assigned.id,
        assigned.revision,
        {
          ...assigned.document,
          scores: { [expected[0].id]: 4 },
          feedback: "Test feedback",
        },
        true,
      );
      expect(reviewScore(scored)).toBe(80);
    }
    await expect(
      repo.save(p.id, saved.revision, {
        ...config,
        highSchoolLiveRubric: liveRubric,
      }),
    ).rejects.toThrow(/locked/);
  });
  it("counts an explicit Missing as zero and leaves unanswered printed scorecards incomplete", () => {
    const rubric = Array.from({ length: 7 }, (_, i) => ({
      id: String(i),
      label: "Criterion",
      description: "",
      weight: 1,
      minimum: 0 as const,
    }));
    const scores = Object.fromEntries(rubric.map((c) => [c.id, 5]));
    const card = { rubric, document: { scores, conflict: false } };
    expect(scorecardTotal(card)).toBe("35 / 35");
    scores["0"] = 0;
    expect(scorecardTotal(card)).toBe("30 / 35");
    expect(validEnteredScores(rubric, scores)).toBe(true);
    expect(
      validEnteredScores(
        rubric.map((c) => ({ ...c, minimum: undefined })),
        scores,
      ),
    ).toBe(false);
    delete scores["0"];
    expect(scorecardTotal(card)).toBeNull();
  });
  it("previews a complete draft score without counting it as a submitted result", () => {
    const rubric = newCompetition("Preview QA").virtualRubric;
    const scores = Object.fromEntries(
      rubric.map((c, i) => [c.id, i === 1 ? 5 : 4]),
    );
    const draft = {
      rubric,
      document: { scores, conflict: false },
      submittedAt: null,
    };
    expect(previewReviewScore(draft)).toBe(85);
    expect(reviewScore(draft)).toBeNull();
    expect(reviewScore({ ...draft, submittedAt: "2026-11-29T20:00:00Z" })).toBe(
      85,
    );
    const incomplete = Object.fromEntries(Object.entries(scores).slice(1));
    expect(
      previewReviewScore({
        ...draft,
        document: { scores: incomplete, conflict: false },
      }),
    ).toBeNull();
    expect(
      previewReviewScore({ ...draft, document: { scores, conflict: true } }),
    ).toBeNull();
  });

  it("conceals unreleased results and organizer award history on every founder mutation response", async () => {
    const p = await ready();
    const { e, grant } = await applicant(p, "privacy@example.invalid");
    const winner = await repo.updateEntry(p.id, e.id, {
      revision: e.revision,
      decision: "winner",
      award: {
        amountCents: 10000,
        formStatus: "requested",
        paid: false,
        paidAt: "",
        paidBy: "",
        reference: "INTERNAL-ONLY",
      },
    });
    const retried = await repo.submitEntry(e.id, grant.access, winner.revision);
    expect(retried.decision).toBe("pending");
    expect(retried.award.amountCents).toBe(0);
    expect(retried.awardHistory).toEqual([]);
    expect(winner.awardHistory[0].document.amountCents).toBe(0);
    const finalist = await repo.updateEntry(p.id, e.id, {
      revision: winner.revision,
      decision: "finalist",
      feedbackReleased: true,
    });
    const slides = await repo.saveSlides(
      e.id,
      grant.access,
      "https://example.com/slides",
      finalist.revision,
    );
    expect(slides.award.amountCents).toBe(0);
    expect(slides.awardHistory).toEqual([]);
    expect(JSON.stringify(slides)).not.toContain("INTERNAL-ONLY");
  });
  it.each(["founder", "judge"] as const)(
    "recovers a private %s feedback draft without sharing or overwriting another window",
    async (role) => {
      const p = await ready();
      const g =
        role === "founder"
          ? (await applicant(p, "survey@example.invalid")).grant
          : await repo.addJudge(p.id, {
              name: "Survey Judge",
              email: "survey-judge@example.invalid",
              rounds: ["virtual"],
              conflicts: [],
            });
      const draft = await repo.saveSurveyDraft(role, g.id, g.access, 1, {
        text: "Private unfinished feedback",
      });
      const portal =
        role === "founder"
          ? await repo.founder(g.id, g.access)
          : await repo.judge(g.id, g.access);
      expect(portal.surveyDraft.document.text).toBe(
        "Private unfinished feedback",
      );
      expect(JSON.stringify(await repo.get(p.id))).not.toContain(
        "Private unfinished feedback",
      );
      await expect(
        repo.saveSurveyDraft(role, g.id, g.access, 1, { text: "Stale window" }),
      ).rejects.toThrow(/another window/);
      await repo.survey(
        role,
        g.id,
        g.access,
        draft.document.text,
        draft.revision,
      );
      await expect(
        repo.survey(role, g.id, g.access, "Stale share", draft.revision),
      ).rejects.toThrow(/changed/);
    },
  );
  it("removes pitch materials after a submitted recusal and asks for another judge", async () => {
    const p = await ready();
    const { e } = await applicant(p, "recused@example.invalid");
    const j = await repo.addJudge(p.id, {
      name: "Recused Judge",
      email: "recused-judge@example.invalid",
      rounds: ["virtual"],
      conflicts: [],
    });
    const r = await repo.assign(p.id, e.id, j.id, "virtual");
    await repo.saveReview(
      j.id,
      j.access,
      r.id,
      r.revision,
      {
        scores: {},
        feedback: "",
        privateNotes: "Declared conflict",
        conflict: true,
      },
      true,
    );
    const portal = await repo.judge(j.id, j.access, r.id);
    expect(portal.reviewDetails).toBeUndefined();
    expect(portal.entryDetails).toBeUndefined();
    await expect(repo.assign(p.id, e.id, j.id, "virtual")).rejects.toThrow(
      /another judge/,
    );
  });

  it("keeps a 200-application workspace lightweight and loads full answers only on demand", async () => {
    const p = await ready();
    for (let i = 0; i < 200; i++) {
      const g = await repo.start(
        p.publicToken,
        `Founder ${i}`,
        `load-${i}@example.invalid`,
      );
      const entry = (await repo.founder(g.id, g.access)).entry;
      await repo.saveEntry(g.id, g.access, entry.revision, {
        ...entry.document,
        venture: `Venture ${i}`,
        answers: Object.fromEntries(
          p.config.questions.map((q) => [q.id, "source answer ".repeat(400)]),
        ),
      });
    }
    const list = await repo.get(p.id);
    expect(list.entrySummaries).toHaveLength(200);
    expect(list.entries).toHaveLength(0);
    expect(JSON.stringify(list)).not.toContain("source answer");
    expect(new TextEncoder().encode(JSON.stringify(list)).length).toBeLessThan(
      500000,
    );
    const detail = await repo.get(p.id, { entryId: list.entrySummaries[0].id });
    expect(detail.entries[0].document.answers.problem).toContain(
      "source answer",
    );
    let offset: number | null = 0,
      count = 0;
    while (offset !== null) {
      const page = await repo.entriesPage(p.id, offset);
      count += page.entries.length;
      offset = page.nextOffset;
    }
    expect(count).toBe(200);
  });
  it("bounds history by bytes while retaining every field in each kept version", () => {
    const versions = Array.from({ length: 10 }, (_, i) => ({
      revision: 10 - i,
      savedAt: new Date().toISOString(),
      document: {
        name: "Founder",
        answer: "x".repeat(150000),
        nested: { video: "https://example.com/video" },
      },
    }));
    const kept = competitionHistory(versions);
    expect(kept.length).toBeGreaterThan(1);
    expect(kept.length).toBeLessThan(10);
    expect(kept[0].document).toEqual(versions[0].document);
    expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThan(
      500000,
    );
  });
  it("compares rubric content independent of JSONB object-key ordering", () => {
    const rubric = newCompetition("Test").virtualRubric;
    const reordered = rubric.map((c) => ({
      weight: c.weight,
      description: c.description,
      label: c.label,
      id: c.id,
    }));
    expect(sameCompetitionRubric(rubric, reordered)).toBe(true);
    expect(
      sameCompetitionRubric(
        rubric,
        reordered.map((c) => ({ ...c, weight: 1 })),
      ),
    ).toBe(false);
  });
  it("leaves event dates unset and requires them before publication", () => {
    const c = newCompetition("New program");
    expect(c.opensAt).toBe("");
    expect(
      competitionConfigSchema.safeParse({ ...c, published: true }).success,
    ).toBe(false);
    expect(
      competitionMilestones(c).find((m) => m.label.startsWith("Results"))?.at,
    ).toBe("");
  });
  it("recovers unfinished settings and links without treating invalid input as published truth", () => {
    const c = {
      ...newCompetition(""),
      published: true,
      timeZone: "Amer",
      paymentFormUrl: "unfinished",
    };
    expect(competitionConfigRecoverySchema.parse(c)).toEqual(c);
    expect(competitionConfigSchema.safeParse(c).success).toBe(false);
    expect(
      entryDocumentRecoverySchema.parse({
        ...emptyEntry(),
        videoUrl: "https://",
      }).videoUrl,
    ).toBe("https://");
    expect(
      entryDocumentSchema.safeParse({
        ...emptyEntry(),
        videoUrl: "javascript:alert(1)",
      }).success,
    ).toBe(false);
  });
  it("saves complete applications, rejects duplicate/stale submissions and keeps a private receipt", async () => {
    const p = await ready();
    const { e, grant } = await applicant(p);
    expect(e.submittedAt).not.toBeNull();
    expect(
      await repo.submitEntry(e.id, grant.access, e.revision),
    ).toMatchObject({ submittedAt: e.submittedAt });
    await expect(
      repo.saveEntry(e.id, grant.access, e.revision, e.document),
    ).rejects.toThrow(/closed|submitted/);
    await expect(
      repo.start(p.publicToken, "Someone", "founder@example.invalid"),
    ).rejects.toThrow(/already/);
    await expect(repo.founder(e.id, "wrong")).rejects.toThrow(/not active/);
    expect(await repo.publicProgram(p.publicToken)).not.toHaveProperty(
      "entries",
    );
  });
  it("enforces closed windows on the actual save and submit paths", async () => {
    const p = await ready(),
      g = await repo.start(p.publicToken, "Founder", "closed@example.invalid");
    const snapshot = await repo.get(p.id);
    await repo.save(p.id, snapshot.program.revision, {
      ...snapshot.program.config,
      closesAt: new Date(Date.now() - 1000).toISOString(),
      opensAt: new Date(Date.now() - 10000).toISOString(),
    });
    const e = (await repo.founder(g.id, g.access)).entry;
    await expect(
      repo.saveEntry(g.id, g.access, e.revision, e.document),
    ).rejects.toThrow(/closed/);
    await expect(repo.submitEntry(g.id, g.access, e.revision)).rejects.toThrow(
      /open/,
    );
  });
  it("freezes questions after an application and freezes round rubrics after an assignment", async () => {
    const p = await ready();
    const { e } = await applicant(p);
    let snapshot = await repo.get(p.id);
    await expect(
      repo.save(p.id, snapshot.program.revision, {
        ...snapshot.program.config,
        questions: [
          { id: "replacement", label: "Other question", required: true },
        ],
      }),
    ).rejects.toThrow(/locked/);
    const j = await repo.addJudge(p.id, {
      name: "Judge",
      email: "judge@example.invalid",
      rounds: ["virtual"],
      conflicts: [],
    });
    await repo.assign(p.id, e.id, j.id, "virtual");
    snapshot = await repo.get(p.id);
    await expect(
      repo.save(p.id, snapshot.program.revision, {
        ...snapshot.program.config,
        virtualRubric: snapshot.program.config.virtualRubric.map((r) => ({
          ...r,
          weight: 5,
        })),
      }),
    ).rejects.toThrow(/locked/);
  });
  it("keeps assignments independent and blocks declared conflicts, self-reviews and non-finalist live assignments", async () => {
    const p = await ready();
    const { e } = await applicant(p);
    const other = await applicant(p, "other@example.invalid");
    const j = await repo.addJudge(p.id, {
      name: "Judge",
      email: "judge@example.invalid",
      rounds: ["virtual", "live"],
      conflicts: [other.e.id],
    });
    const r = await repo.assign(p.id, e.id, j.id, "virtual");
    expect((await repo.assign(p.id, e.id, j.id, "virtual")).id).toBe(r.id);
    await expect(
      repo.assign(p.id, other.e.id, j.id, "virtual"),
    ).rejects.toThrow(/conflict/);
    await expect(repo.assign(p.id, e.id, j.id, "live")).rejects.toThrow(
      /finalist/,
    );
    const portal = await repo.judge(j.id, j.access);
    expect(portal.entries.map((e) => e.id)).toEqual([e.id]);
    expect(portal.reviews).toHaveLength(1);
    expect(portal).not.toHaveProperty("messages");
  });
  it("requires complete scores and feedback; conceals results and private notes until deliberate release", async () => {
    const p = await ready();
    const { e, grant } = await applicant(p);
    const j = await repo.addJudge(p.id, {
      name: "Judge",
      email: "judge@example.invalid",
      rounds: ["virtual"],
      conflicts: [],
    });
    const r = await repo.assign(p.id, e.id, j.id, "virtual");
    await expect(
      repo.saveReview(
        j.id,
        j.access,
        r.id,
        r.revision,
        { scores: {}, feedback: "", privateNotes: "", conflict: false },
        true,
      ),
    ).rejects.toThrow(/every/);
    const scored = await repo.saveReview(
      j.id,
      j.access,
      r.id,
      r.revision,
      {
        scores: Object.fromEntries(r.rubric.map((c) => [c.id, 4])),
        feedback: "Clear proposal",
        privateNotes: "PRIVATE_NOTES_NEVER_PUBLIC",
        conflict: false,
      },
      true,
    );
    expect(reviewScore(scored)).toBe(80);
    const row = await repo.updateEntry(p.id, e.id, {
      revision: e.revision,
      decision: "finalist",
    });
    expect((await repo.founder(e.id, grant.access)).entry.decision).toBe(
      "pending",
    );
    await repo.updateEntry(p.id, e.id, {
      revision: row.revision,
      feedbackReleased: true,
    });
    const portal = await repo.founder(e.id, grant.access);
    expect(portal.feedback).toEqual([
      { round: "virtual", feedback: "Clear proposal" },
    ]);
    expect(JSON.stringify(portal)).not.toContain("PRIVATE_NOTES");
    await expect(
      repo.saveReview(
        j.id,
        j.access,
        r.id,
        scored.revision,
        scored.document,
        false,
      ),
    ).rejects.toThrow(/locked/);
  });
  it("revokes judge links and preserves human control over payments and communications", async () => {
    const p = await ready();
    const j = await repo.addJudge(p.id, {
      name: "Judge",
      email: "revoked@example.invalid",
      rounds: ["virtual"],
      conflicts: [],
    });
    await repo.revokeJudge(p.id, j.id);
    await expect(repo.judge(j.id, j.access)).rejects.toThrow(/not active/);
    const replacement = await repo.addJudge(p.id, {
      name: "Judge",
      email: "revoked@example.invalid",
      rounds: ["virtual"],
      conflicts: [],
    });
    expect(replacement.id).toBe(j.id);
    expect(replacement.access).not.toBe(j.access);
    await expect(repo.judge(j.id, j.access)).rejects.toThrow(/not active/);
    expect(
      (await repo.judge(replacement.id, replacement.access)).judge.active,
    ).toBe(true);
    expect(
      awardSchema.safeParse({
        amountCents: 10000,
        formStatus: "requested",
        paid: true,
        paidAt: "",
        paidBy: "",
        reference: "",
      }).success,
    ).toBe(false);
    await expect(repo.sendMessages(p.id, ["one"], false)).rejects.toThrow(
      /confirm/,
    );
  });
  it("is revision-fenced for organizer decisions, and produces spreadsheet-safe exports", async () => {
    const p = await ready();
    const { e } = await applicant(p);
    await repo.updateEntry(p.id, e.id, {
      revision: e.revision,
      decision: "winner",
    });
    await expect(
      repo.updateEntry(p.id, e.id, {
        revision: e.revision,
        decision: "not-selected",
      }),
    ).rejects.toThrow(/changed/);
    const s = await repo.get(p.id, { entryId: e.id });
    s.entries[0].document.name = '=HYPERLINK("evil")';
    expect(competitionCsv(s)).toContain("'=");
  });
});
