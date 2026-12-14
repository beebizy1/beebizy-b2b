/** Real PostgreSQL verification. Creates and removes only two fresh, isolated QA workspaces. No email or AI credentials are required. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../src/server/db.ts";
import { workspaces, competitionMessages } from "../src/server/schema.ts";
import * as api from "../src/server/competitions.ts";
import {
  getPrivateEditorDraft,
  savePrivateEditorDraft,
} from "../src/server/organizations.ts";
import { operatorDrafts } from "../src/server/schema.ts";
import { reviewScore, scuTrackQuestion } from "../src/data/competitions.ts";
import type { RequestContext } from "../src/server/auth.ts";

if (process.env.RESEND_API_KEY || process.env.OPENAI_PITCH_USAGE_ENABLED)
  throw new Error(
    "Run this verifier with email and pitch-AI sending disabled.",
  );
const suffix = randomUUID();
const ids = [
  `ws_qa_competition_${suffix}`,
  `ws_qa_competition_other_${suffix}`,
];
const ctx: RequestContext = {
  userId: `qa_${suffix}`,
  workspaceId: ids[0],
  role: "owner",
  email: "qa-owner@example.invalid",
};
const origin = "https://qa.beebizy.invalid";
const counts = async () =>
  (
    await db.execute<{ events: number; registrations: number }>(
      sql`select (select count(*) from events)::int as events,(select count(*) from registrations)::int as registrations`,
    )
  ).rows[0];
const before = await counts();
try {
  for (const id of ids)
    await db.insert(workspaces).values({
      id,
      name: "Isolated competition QA",
      subscriptionStatus: "beta",
    });
  let p = await api.createCompetition(ctx, "Synthetic competition QA");
  for (const key of [
    "competition-new",
    `competition-judge-${p.id}`,
    `competition-message-${p.id}`,
  ]) {
    const draft = {
      values: {
        title: "Synthetic private draft",
        text: "Complete message text",
      },
      revision: Date.now(),
      discarded: false,
    };
    await savePrivateEditorDraft(ctx, key, draft);
    assert.deepEqual(
      (await getPrivateEditorDraft(ctx, key))?.values,
      draft.values,
    );
    assert.equal(
      await getPrivateEditorDraft({ ...ctx, workspaceId: ids[1] }, key),
      null,
    );
    assert.equal(
      await getPrivateEditorDraft({ ...ctx, userId: `other-${suffix}` }, key),
      null,
    );
  }

  await assert.rejects(
    () => api.getCompetition({ ...ctx, workspaceId: ids[1] }, p.id),
    { status: 404 },
  );
  await assert.rejects(() => api.listCompetitions({ ...ctx, role: "member" }), {
    status: 403,
  });
  await assert.rejects(
    () =>
      api.createCompetition(
        { ...ctx, eventScopeId: "unrelated-event" },
        "Blocked",
      ),
    { status: 403 },
  );
  await assert.rejects(() => api.publicCompetition(p.publicToken), {
    status: 404,
  });
  const start = new Date(Date.now() - 86400000).toISOString(),
    end = new Date(Date.now() + 86400000).toISOString();
  p = await api.saveCompetition(ctx, p.id, {
    revision: p.revision,
    config: {
      ...p.config,
      questions: [
        { id: scuTrackQuestion, label: "Applicant track", required: true },
        ...p.config.questions,
      ],
      highSchoolLiveRubric: [
        {
          id: "school-qa",
          label: "Synthetic school-only criterion",
          description: "",
          weight: 1,
        },
      ],
      published: true,
      opensAt: start,
      closesAt: end,
      virtualStartsAt: start,
      virtualEndsAt: end,
      liveStartsAt: start,
      liveEndsAt: end,
      confirmationsEnabled: true,
    },
  });
  const granted = await api.startCompetitionEntry(p.publicToken, {
    name: "Synthetic Founder",
    email: `qa-${suffix}@example.invalid`,
  });
  p = await api.saveCompetition(ctx, p.id, {
    revision: p.revision,
    config: {
      ...p.config,
      description:
        "Ordinary settings remain editable after applications arrive.",
    },
  });
  let portal = await api.founderCompetitionPortal(granted.id, granted.access);
  const doc = {
    ...portal.entry.document,
    venture: "Synthetic Venture",
    answers: Object.fromEntries(
      p.config.questions.map((q) => [
        q.id,
        q.id === scuTrackQuestion
          ? "High School"
          : "Complete synthetic answer for SQL verification.",
      ]),
    ),
    videoUrl: "https://example.com/pitch",
    deckUrl: "https://example.com/deck",
  };
  const writes = await Promise.allSettled(
    ["First", "Second"].map((venture) =>
      api.saveCompetitionEntry(granted.id, granted.access, {
        revision: portal.entry.revision,
        document: { ...doc, venture },
      }),
    ),
  );
  assert.equal(writes.filter((v) => v.status === "fulfilled").length, 1);
  assert.equal(writes.filter((v) => v.status === "rejected").length, 1);
  portal = await api.founderCompetitionPortal(granted.id, granted.access);
  assert.equal(portal.entry.history.length, 1);
  await assert.rejects(
    () => api.founderCompetitionPortal(granted.id, "a".repeat(64)),
    { status: 404 },
  );
  let submitted = await api.submitCompetitionEntry(
    granted.id,
    granted.access,
    { revision: portal.entry.revision },
    origin,
  );
  assert.ok(submitted.submittedAt);
  assert.equal(
    (
      await api.submitCompetitionEntry(
        granted.id,
        granted.access,
        { revision: submitted.revision },
        origin,
      )
    ).submittedAt,
    submitted.submittedAt,
  );
  const receipt = await db
    .select()
    .from(competitionMessages)
    .where(eq(competitionMessages.id, `submission-${granted.id}`));
  assert.equal(receipt.length, 1);
  assert.equal(receipt[0].status, "failed");
  assert.equal(
    JSON.stringify(await api.publicCompetition(p.publicToken)).includes(
      "qa-" + suffix,
    ),
    false,
  );
  const j = await api.addCompetitionJudge(
    ctx,
    p.id,
    {
      name: "Synthetic Judge",
      email: `judge-${suffix}@example.invalid`,
      rounds: ["virtual", "live"],
      conflicts: [],
    },
    origin,
  );
  const r = await api.assignCompetitionReview(ctx, p.id, {
    entryId: submitted.id,
    judgeId: j.id,
    round: "virtual",
  });
  assert.equal(
    (
      await api.assignCompetitionReview(ctx, p.id, {
        entryId: submitted.id,
        judgeId: j.id,
        round: "virtual",
      })
    ).id,
    r.id,
  );
  await assert.rejects(
    () =>
      api.assignCompetitionReview(ctx, p.id, {
        entryId: submitted.id,
        judgeId: j.id,
        round: "live",
      }),
    { status: 400 },
  );
  const judgePortal = await api.judgeCompetitionPortal(j.id, j.access);
  assert.equal(judgePortal.entries.length, 1);
  assert.equal(judgePortal.reviews.length, 1);
  const scored = await api.saveCompetitionReview(j.id, j.access, r.id, {
    revision: r.revision,
    document: {
      scores: Object.fromEntries(r.rubric.map((c) => [c.id, 4])),
      feedback: "Synthetic constructive feedback",
      privateNotes: "QA_PRIVATE_ONLY",
      conflict: false,
    },
    submit: true,
  });
  assert.equal(reviewScore(scored), 80);
  const queue = await api.getCompetition(ctx, p.id, { workspaceOnly: true });
  assert.equal(queue.entries.length, 0);
  assert.equal(queue.entrySummaries.length, 1);
  assert.equal(JSON.stringify(queue).includes("QA_PRIVATE_ONLY"), false);
  const opened = await api.getCompetition(ctx, p.id, {
    workspaceOnly: true,
    entryId: submitted.id,
  });
  assert.equal(opened.entries[0].document.venture, submitted.document.venture);
  assert.equal(opened.entryReviews[0].document.privateNotes, "QA_PRIVATE_ONLY");
  const judgeQueue = await api.judgeCompetitionPortal(j.id, j.access);
  assert.equal(judgeQueue.reviewDetails, undefined);
  assert.equal(JSON.stringify(judgeQueue).includes("QA_PRIVATE_ONLY"), false);
  assert.equal(
    (await api.judgeCompetitionPortal(j.id, j.access, r.id)).reviewDetails
      ?.document.privateNotes,
    "QA_PRIVATE_ONLY",
  );
  await assert.rejects(
    () => api.judgeCompetitionPortal(j.id, j.access, "unassigned"),
    { status: 404 },
  );

  let snapshot = await api.getCompetition(ctx, p.id);
  await assert.rejects(
    () =>
      api.saveCompetition(ctx, p.id, {
        revision: snapshot.program.revision,
        config: {
          ...snapshot.program.config,
          virtualRubric: snapshot.program.config.virtualRubric.map((c) => ({
            ...c,
            weight: 1,
          })),
        },
      }),
    { status: 409 },
  );
  assert.equal(
    (await api.founderCompetitionPortal(granted.id, granted.access)).feedback
      .length,
    0,
  );
  submitted = await api.updateCompetitionEntry(ctx, p.id, submitted.id, {
    revision: submitted.revision,
    decision: "finalist",
    feedbackReleased: true,
  });
  const released = await api.founderCompetitionPortal(
    granted.id,
    granted.access,
  );
  assert.equal(
    released.feedback[0].feedback,
    "Synthetic constructive feedback",
  );
  assert.equal(JSON.stringify(released).includes("QA_PRIVATE_ONLY"), false);
  submitted = await api.saveCompetitionSlides(granted.id, granted.access, {
    slidesUrl: "https://example.com/finalist-slides",
    revision: submitted.revision,
  });
  for (const [role, g, text] of [
    ["founder", granted, "Synthetic team feedback"],
    ["judge", j, "Synthetic judge feedback"],
  ] as const) {
    const privateDraft = await api.saveCompetitionSurveyDraft(
      role,
      g.id,
      g.access,
      { revision: 1, document: { text } },
    );
    assert.equal(
      JSON.stringify(await api.getCompetition(ctx, p.id)).includes(text),
      false,
    );
    const recovered =
      role === "founder"
        ? await api.founderCompetitionPortal(g.id, g.access)
        : await api.judgeCompetitionPortal(g.id, g.access);
    assert.equal(recovered.surveyDraft.document.text, text);
    await assert.rejects(
      () =>
        api.saveCompetitionSurveyDraft(role, g.id, g.access, {
          revision: 1,
          document: { text: "Stale device" },
        }),
      { status: 409 },
    );
    await api.saveCompetitionSurvey(role, g.id, g.access, {
      text,
      revision: privateDraft.revision,
    });
    await assert.rejects(
      () =>
        api.saveCompetitionSurvey(role, g.id, g.access, {
          text,
          revision: privateDraft.revision,
        }),
      { status: 409 },
    );
  }
  assert.equal(
    (await api.founderCompetitionPortal(granted.id, granted.access)).entry
      .survey,
    "Synthetic team feedback",
  );
  submitted = await api.updateCompetitionEntry(ctx, p.id, submitted.id, {
    revision: submitted.revision,
    decision: "winner",
    award: {
      amountCents: 100000,
      formStatus: "approved",
      paid: true,
      paidAt: new Date().toISOString(),
      paidBy: "Synthetic Finance",
      reference: "QA-EXTERNAL-NO-TRANSFER",
    },
  });
  assert.equal(submitted.award.paid, true);
  assert.equal(submitted.awardHistory[0].document.paid, false);
  assert.equal(submitted.awardHistory[0].document.amountCents, 0);
  const hidden = await api.updateCompetitionEntry(ctx, p.id, submitted.id, {
    revision: submitted.revision,
    feedbackReleased: false,
  });
  const retry = await api.submitCompetitionEntry(
    granted.id,
    granted.access,
    { revision: hidden.revision },
    origin,
  );
  assert.equal(retry.decision, "pending");
  assert.equal(retry.award.amountCents, 0);
  assert.deepEqual(retry.awardHistory, []);
  submitted = await api.updateCompetitionEntry(ctx, p.id, submitted.id, {
    revision: hidden.revision,
    feedbackReleased: true,
  });
  const preview = await api.draftCompetitionMessages(ctx, p.id, {
    requestId: randomUUID(),
    audience: "winners",
    subject: "QA {{competition}}",
    text: "Hi {{name}}, synthetic preview only.",
  });
  assert.equal(preview.length, 1);
  assert.equal(preview[0].status, "draft");
  await assert.rejects(() =>
    api.sendCompetitionMessages(ctx, p.id, {
      messageIds: [preview[0].id],
      consent: false,
    }),
  );
  const outcomes = await api.sendCompetitionMessages(ctx, p.id, {
    messageIds: [preview[0].id],
    consent: true,
  });
  assert.equal(outcomes[0].status, "failed");
  assert.match(outcomes[0].error ?? "", /not configured/);
  const live = await api.assignCompetitionReview(ctx, p.id, {
    entryId: submitted.id,
    judgeId: j.id,
    round: "live",
  });
  assert.equal(live.round, "live");
  assert.deepEqual(live.rubric, p.config.highSchoolLiveRubric);
  await assert.rejects(
    () =>
      api.saveCompetition(ctx, p.id, {
        revision: p.revision,
        config: { ...p.config, highSchoolLiveRubric: p.config.liveRubric },
      }),
    { status: 409 },
  );
  const closed = await api.getCompetition(ctx, p.id);
  await api.saveCompetition(ctx, p.id, {
    revision: closed.program.revision,
    config: {
      ...closed.program.config,
      virtualEndsAt: new Date(Date.now() - 1000).toISOString(),
    },
  });
  await api.revokeCompetitionJudge(ctx, p.id, j.id);
  await assert.rejects(() => api.judgeCompetitionPortal(j.id, j.access), {
    status: 404,
  });
  const replacement = await api.addCompetitionJudge(
    ctx,
    p.id,
    {
      name: "Synthetic Judge",
      email: `judge-${suffix}@example.invalid`,
      rounds: ["virtual", "live"],
      conflicts: [],
    },
    origin,
  );
  assert.equal(replacement.id, j.id);
  assert.notEqual(replacement.access, j.access);
  await assert.rejects(() => api.judgeCompetitionPortal(j.id, j.access), {
    status: 404,
  });
  assert.equal(
    (await api.judgeCompetitionPortal(replacement.id, replacement.access)).judge
      .active,
    true,
  );
  const another = await api.createCompetition(
    { ...ctx, workspaceId: ids[1] },
    "Other competition",
  );
  assert.equal(
    (await api.getCompetition({ ...ctx, workspaceId: ids[1] }, another.id))
      .entries.length,
    0,
  );
  snapshot = await api.getCompetition(ctx, p.id);
  assert.equal(snapshot.entries.length, 1);
  assert.equal(snapshot.reviews.length, 2);
  assert.equal(
    snapshot.messages.filter((m) => m.id.startsWith(`judge-invite-${j.id}-`))
      .length,
    2,
  );
  console.log(
    "PASS: real SQL persistence/history, concurrent save fencing, duplicate submission receipt, hashed grants, tenant and role isolation, frozen rubrics, independent review score, private feedback release, finalist slide fencing, surveys, external-payment records, explicit message approval, finalist live eligibility and judge revocation.",
  );
} finally {
  await db.delete(operatorDrafts).where(eq(operatorDrafts.userId, ctx.userId));
  for (const id of ids)
    await db.delete(workspaces).where(eq(workspaces.id, id));
  assert.deepEqual(
    await counts(),
    before,
    "Existing event and registration counts must stay unchanged.",
  );
  console.log(
    "PASS: isolated QA workspaces removed; existing events and registrations unchanged. No email, AI or payment was sent.",
  );
}
