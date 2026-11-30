/** Real SQL verification. Only fresh QA workspaces are written; provider and queue transports are intercepted. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../src/server/db.ts";
import {
  workspaces,
  competitionMessages as messages,
  competitionPrograms,
  competitionAutomations,
} from "../src/server/schema.ts";
import type { RequestContext } from "../src/server/auth.ts";
import * as api from "../src/server/competitions.ts";
import * as store from "../src/server/competitionAutomationStore.ts";
import { runCompetitionAutomationJob } from "../src/server/competitionAutomationWorker.ts";
import {
  competitionAutomationQueue,
  dispatchCompetitionAutomations,
} from "../src/server/competitionAutomationJobs.ts";
import {
  defaultAutomationDocument,
  type AutomationProgramJob,
} from "../src/data/competitionAutomation.ts";

if (process.env.RESEND_API_KEY || process.env.OPENAI_PITCH_USAGE_ENABLED)
  throw new Error("Run without real email or pitch-AI credentials.");
const suffix = randomUUID();
const ids = [`ws_qa_compauto_${suffix}`, `ws_qa_compauto_other_${suffix}`];
const ctx: RequestContext = {
  userId: `qa_${suffix}`,
  workspaceId: ids[0],
  role: "owner",
  email: "qa@example.invalid",
};
const fetchBefore = globalThis.fetch,
  sendBefore = competitionAutomationQueue.send;
let providerCalls = 0,
  queueCalls = 0,
  failMail = true;
const keys: string[] = [];
const queuedPrograms: string[] = [];
competitionAutomationQueue.send = async (_topic, payload) => {
  queueCalls++;
  if (payload && typeof payload === "object" && "programId" in payload)
    queuedPrograms.push(String(payload.programId));
  return { messageId: "qa-intercepted" };
};
globalThis.fetch = async (input, init) => {
  if (String(input) === "https://api.resend.com/emails") {
    providerCalls++;
    keys.push(String(new Headers(init?.headers).get("Idempotency-Key")));
    return new Response(
      failMail
        ? JSON.stringify({ message: "Controlled QA provider failure" })
        : JSON.stringify({ id: "qa-intercepted" }),
      { status: failMail ? 503 : 200 },
    );
  }
  return fetchBefore(input, init);
};
const counts = async () =>
  (
    await db.execute(
      sql`select (select count(*)::int from events) as events,(select count(*)::int from registrations) as registrations`,
    )
  ).rows[0];
const before = await counts();
try {
  for (const id of ids)
    await db
      .insert(workspaces)
      .values({
        id,
        name: "Isolated competition automation QA",
        subscriptionStatus: "beta",
      });
  let p = await api.createCompetition(ctx, "Automation SQL QA");
  const start = new Date(Date.now() - 86400000).toISOString();
  let end = new Date(Date.now() + 2 * 3600000).toISOString();
  p = await api.saveCompetition(ctx, p.id, {
    revision: p.revision,
    config: {
      ...p.config,
      published: true,
      opensAt: start,
      closesAt: end,
      virtualStartsAt: start,
      virtualEndsAt: end,
    },
  });
  const entries = [];
  for (let i = 0; i < 2; i++) {
    const access = await api.startCompetitionEntry(p.publicToken, {
      name: `Synthetic founder ${i}`,
      email: `founder-${i}-${suffix}@example.invalid`,
    });
    const portal = await api.founderCompetitionPortal(access.id, access.access);
    const saved = await api.saveCompetitionEntry(access.id, access.access, {
      revision: portal.entry.revision,
      document: {
        ...portal.entry.document,
        venture: `Synthetic venture ${i}`,
        answers: Object.fromEntries(
          p.config.questions.map((q) => [q.id, "Complete SQL test answer"]),
        ),
      },
    });
    entries.push(
      await api.submitCompetitionEntry(
        access.id,
        access.access,
        { revision: saved.revision },
        "https://qa.example.invalid",
      ),
    );
  }
  const judges = [];
  for (const name of ["a", "b", "conflicted", "self", "revoked"]) {
    judges.push(
      await api.addCompetitionJudge(
        ctx,
        p.id,
        {
          name,
          email:
            name === "self"
              ? entries[0].document.email
              : `${name}-${suffix}@example.invalid`,
          rounds: ["virtual"],
          conflicts: name === "conflicted" ? [entries[0].id] : [],
        },
        "https://qa.example.invalid",
      ),
    );
  }
  await api.revokeCompetitionJudge(ctx, p.id, judges[4].id);
  let a = await store.getCompetitionAutomation(ctx, p.id);
  assert.equal(a.enabled, false);
  await assert.rejects(
    () => store.getCompetitionAutomation({ ...ctx, workspaceId: ids[1] }, p.id),
    { status: 404 },
  );
  await assert.rejects(
    () => store.getCompetitionAutomation({ ...ctx, role: "member" }, p.id),
    { status: 403 },
  );
  await assert.rejects(
    () =>
      store.getCompetitionAutomation(
        { ...ctx, eventScopeId: "other-event" },
        p.id,
      ),
    { status: 403 },
  );
  a = await store.saveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    document: {
      ...a.document,
      virtualReviews: 0,
      reminderSubject: "",
      reminderText: "Full unfinished private draft",
    },
  });
  assert.equal(
    (await store.getCompetitionAutomation(ctx, p.id)).document.reminderText,
    "Full unfinished private draft",
  );
  await assert.rejects(() =>
    store.approveCompetitionAutomation(ctx, p.id, {
      revision: a.revision,
      programRevision: p.revision,
      consent: true,
    }),
  );
  a = await store.saveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    document: {
      ...defaultAutomationDocument(),
      autoAssign: true,
      judgeIds: judges.slice(0, 4).map((j) => j.id),
    },
  });
  await assert.rejects(
    () =>
      store.saveCompetitionAutomation(ctx, p.id, {
        revision: a.revision - 1,
        document: a.document,
      }),
    { status: 409 },
  );
  await assert.rejects(() =>
    store.approveCompetitionAutomation(ctx, p.id, {
      revision: a.revision,
      programRevision: p.revision,
      consent: false,
    }),
  );
  await assert.rejects(
    () =>
      store.approveCompetitionAutomation(ctx, p.id, {
        revision: a.revision,
        programRevision: p.revision - 1,
        consent: true,
      }),
    { status: 409 },
  );
  a = await store.approveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    programRevision: p.revision,
    consent: true,
  });
  const job = (): AutomationProgramJob => ({
    kind: "program",
    programId: p.id,
    revision: a.revision,
    programRevision: p.revision,
    runId: randomUUID(),
    pass: 0,
  });
  const concurrent = await Promise.all([
    runCompetitionAutomationJob(job()),
    runCompetitionAutomationJob(job()),
  ]);
  assert.equal(concurrent.filter((r) => r.claimed).length, 1);
  a = await store.getCompetitionAutomation(ctx, p.id);
  assert.equal(a.lastError, null);
  assert.equal(a.lastResult?.assignments, 4);
  assert.equal(a.lastResult?.drafts, 4);
  assert.equal(providerCalls, 0);
  let snapshot = await api.getCompetition(ctx, p.id);
  assert.equal(snapshot.reviews.length, 4);
  assert.equal(
    snapshot.reviews.some((r) => r.judgeId === judges[4].id),
    false,
  );
  assert.equal(
    snapshot.reviews.some(
      (r) =>
        r.entryId === entries[0].id &&
        [judges[2].id, judges[3].id].includes(r.judgeId),
    ),
    false,
  );
  await runCompetitionAutomationJob(job());
  a = await store.getCompetitionAutomation(ctx, p.id);
  assert.equal(a.lastResult?.assignments, 0);
  assert.equal(a.lastResult?.drafts, 0);
  await store.pauseCompetitionAutomation(ctx, p.id);
  assert.equal((await runCompetitionAutomationJob(job())).claimed, false);
  a = await store.saveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    document: { ...a.document, reminderSubject: "Changed approved subject" },
  });
  assert.equal((await runCompetitionAutomationJob(job())).claimed, false);
  a = await store.approveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    programRevision: p.revision,
    consent: true,
  });
  p = await api.saveCompetition(ctx, p.id, {
    revision: p.revision,
    config: {
      ...p.config,
      description: "Changed settings invalidate previous authorization",
    },
  });
  assert.equal((await runCompetitionAutomationJob(job())).claimed, false);
  a = await store.approveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    programRevision: p.revision,
    consent: true,
  });
  await runCompetitionAutomationJob(job());
  a = await store.getCompetitionAutomation(ctx, p.id);
  assert.ok(
    a.lastResult?.attention.some((x) => x.includes("earlier reminder")),
  );
  // A new review deadline produces a new one-per-deadline reminder identity.
  end = new Date(Date.now() + 3 * 3600000).toISOString();
  p = await api.saveCompetition(ctx, p.id, {
    revision: p.revision,
    config: { ...p.config, virtualEndsAt: end },
  });
  a = await store.saveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    document: { ...a.document, reminderMode: "send" },
  });
  a = await store.approveCompetitionAutomation(ctx, p.id, {
    revision: a.revision,
    programRevision: p.revision,
    consent: true,
  });
  process.env.RESEND_API_KEY = "qa-intercepted-not-a-real-key";
  process.env.EMAIL_FROM = "Beebizy QA <qa@example.invalid>";
  await runCompetitionAutomationJob(job());
  assert.equal(providerCalls, 4);
  await runCompetitionAutomationJob(job());
  assert.equal(providerCalls, 8);
  assert.equal(new Set(keys).size, 4);
  await runCompetitionAutomationJob(job());
  assert.equal(providerCalls, 8);
  const failed = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.programId, p.id),
        eq(messages.automationRevision, a.revision),
        eq(messages.automationProgramRevision, p.revision),
      ),
    );
  assert.equal(failed.length, 4);
  assert.ok(failed.every((m) => m.attemptCount === 2 && m.status === "failed"));
  failMail = false;
  await api.sendCompetitionMessages(ctx, p.id, {
    messageIds: failed.map((m) => m.id),
    consent: true,
  });
  const reviewed = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.programId, p.id),
        eq(messages.automationRevision, a.revision),
        eq(messages.automationProgramRevision, p.revision),
      ),
    );
  assert.ok(reviewed.every((m) => m.status === "sent" && m.attemptCount === 3));
  await runCompetitionAutomationJob(job());
  assert.equal(providerCalls, 12);
  snapshot = await api.getCompetition(ctx, p.id);
  assert.ok(
    snapshot.entries.every(
      (e) => e.decision === "pending" && !e.feedbackReleased,
    ),
  );
  assert.equal(queueCalls, 0);
  // More expired workflows than the dispatch limit must not starve one eligible workspace.
  await db
    .update(workspaces)
    .set({ betaEndsAt: new Date(Date.now() - 86400000) })
    .where(eq(workspaces.id, ids[1]));
  const expiredPrograms = Array.from({ length: 101 }, () => ({
    id: randomUUID(),
    workspaceId: ids[1],
    publicToken: randomUUID(),
    config: p.config,
  }));
  await db.insert(competitionPrograms).values(expiredPrograms);
  await db
    .insert(competitionAutomations)
    .values(
      expiredPrograms.map((program) => ({
        programId: program.id,
        document: defaultAutomationDocument(),
        enabled: true,
        approvedRevision: 1,
        approvedProgramRevision: 1,
        approvedBy: ctx.userId,
        approvedAt: new Date(),
      })),
    );
  assert.equal(
    await dispatchCompetitionAutomations(
      randomUUID(),
      new Date(Date.now() + 1000),
    ),
    1,
  );
  assert.deepEqual(queuedPrograms, [p.id]);
  console.log(
    "PASS: scoped complete drafts/history, explicit approval, stale-revision rejection, concurrent worker lease, balanced independent assignments, self/conflict/revocation exclusions, duplicate replay, pause, settings invalidation, stale reminders, two bounded automatic attempts, stable provider keys and explicit reviewed retry. No external email or queue call occurred.",
  );
} finally {
  globalThis.fetch = fetchBefore;
  competitionAutomationQueue.send = sendBefore;
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  for (const id of ids)
    await db.delete(workspaces).where(eq(workspaces.id, id));
  assert.deepEqual(await counts(), before);
  console.log(
    "PASS: isolated QA workspaces removed; existing events and registrations unchanged.",
  );
}
