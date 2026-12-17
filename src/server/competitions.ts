import { isDeepStrictEqual } from "node:util";
import {
  type ParticipantAccess,
  hash,
  token,
  id,
  error,
  manage,
  program,
  entry,
  judge,
  review,
  message,
  competition,
  founderGrant,
  founderEntry,
  judgeGrant,
} from "./competitionAccess.ts";
import {
  getCompetition,
  competitionEntriesPage,
  reviewQueue,
  applicationCards,
} from "./competitionWorkspace.ts";
export { getCompetition, competitionEntriesPage };
export {
  saveCompetitionSurvey,
  saveCompetitionSurveyDraft,
} from "./competitionSurveys.ts";
import { asc, desc } from "drizzle-orm";
import { and, eq, isNull, sql, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  competitionConfigSchema,
  entryDocumentSchema,
  reviewDocumentSchema,
  validEnteredScores,
  judgeDraftSchema,
  decisionSchema,
  awardSchema,
  roundSchema,
  newCompetition,
  nextPlanProgress,
  planChecklistSchema,
  emptyEntry,
  emptyAward,
  isWindowOpen,
  entryMissing,
  rubricFor,
  competitionHistory,
  sameCompetitionQuestions,
  sameRoundRubrics,
  scuTrackQuestion,
  type CompetitionEntry,
  type CompetitionReview,
} from "../data/competitions.ts";
import { db } from "./db.ts";
import { type RequestContext } from "./auth.ts";
import {
  competitionPrograms as programs,
  competitionEntries as entries,
  competitionJudges as judges,
  competitionReviews as reviews,
  competitionMessages as messages,
} from "./schema.ts";
import { deliverCompetitionMessage as deliverMessage } from "./competitionDelivery.ts";
import {
  automationAuthoritySql,
  type AutomationAuthority,
} from "./competitionAutomationStore.ts";
import { wakeCompetitionAutomation } from "./competitionAutomationJobs.ts";
import {
  canAttachDeck,
  deckFile,
  deckPath,
  uploadRequest,
  type DeckFile,
  type DeckSlot,
} from "../data/powerPoint.ts";

const revision = z.number().int().min(1).max(2_000_000_000);
export async function listCompetitions(ctx: RequestContext) {
  manage(ctx);
  return (
    await db
      .select()
      .from(programs)
      .where(eq(programs.workspaceId, ctx.workspaceId))
  ).map(program);
}
export async function createCompetition(ctx: RequestContext, title: unknown) {
  manage(ctx);
  const config = newCompetition(z.string().trim().min(1).max(200).parse(title));
  const [row] = await db
    .insert(programs)
    .values({
      id: id(),
      workspaceId: ctx.workspaceId,
      publicToken: token(),
      config,
    })
    .returning();
  return program(row);
}
// Checklist edits must not invalidate approved automation or conflict with a schedule edit.
export async function saveCompetitionPlan(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
) {
  const input = z
    .object({ revision, document: planChecklistSchema })
    .strict()
    .parse(raw);
  const current = await competition(ctx, programId);
  const previous = current.config.planProgress;
  if ((previous?.revision ?? 1) !== input.revision)
    error("The team updated this plan. Review the saved version.", 409);
  const next = nextPlanProgress(previous, input.document);
  const [row] = await db
    .update(programs)
    .set({
      config: sql`jsonb_set(${programs.config},'{planProgress}',${JSON.stringify(next)}::jsonb)`,
    })
    .where(
      and(
        eq(programs.workspaceId, ctx.workspaceId),
        eq(programs.id, programId),
        sql`coalesce((${programs.config}->'planProgress'->>'revision')::int,1)=${input.revision}`,
      ),
    )
    .returning({ id: programs.id });
  if (!row) error("The team updated this plan. Review the saved version.", 409);
  return next;
}
export async function saveCompetition(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
) {
  manage(ctx);
  const input = z
    .object({ revision, config: competitionConfigSchema })
    .strict()
    .parse(raw);
  const current = await competition(ctx, programId);
  const [application] = await db
    .select({ id: entries.id })
    .from(entries)
    .where(eq(entries.programId, programId))
    .limit(1);
  if (
    application &&
    !sameCompetitionQuestions(current.config.questions, input.config.questions)
  )
    error(
      "Application questions are locked after the first application. Create a new competition to use different questions.",
      409,
    );
  const activeReviews = await db
    .select({ round: reviews.round })
    .from(reviews)
    .where(eq(reviews.programId, programId));
  for (const round of ["virtual", "live"] as const)
    if (
      activeReviews.some((r) => r.round === round) &&
      !sameRoundRubrics(current.config, input.config, round)
    )
      error(
        "This round's rubric is locked because pitches have been assigned.",
        409,
      );
  const [row] = await db
    .update(programs)
    .set({
      // Concurrent plan updates have their own revision. Settings may only replace settings.
      config: sql`(${JSON.stringify(input.config)}::jsonb - 'planProgress') ||
        case when ${programs.config} ? 'planProgress'
        then jsonb_build_object('planProgress',${programs.config}->'planProgress')
        else '{}'::jsonb end`,
      revision: input.revision + 1,
      updatedAt: new Date(),
      history: competitionHistory([
        {
          revision: current.revision,
          document: current.config,
          savedAt: current.updatedAt.toISOString(),
        },
        ...current.history,
      ]),
    })
    .where(
      and(
        eq(programs.id, programId),
        eq(programs.workspaceId, ctx.workspaceId),
        eq(programs.revision, input.revision),
        ...(sameCompetitionQuestions(
          current.config.questions,
          input.config.questions,
        )
          ? []
          : [eq(programs.questionsLocked, false)]),
        ...(sameRoundRubrics(current.config, input.config, "virtual")
          ? []
          : [eq(programs.virtualRubricLocked, false)]),
        ...(sameRoundRubrics(current.config, input.config, "live")
          ? []
          : [eq(programs.liveRubricLocked, false)]),
      ),
    )
    .returning();
  return row
    ? program(row)
    : error(
        "This competition changed in another window. Your device draft is preserved; reload the saved version before continuing.",
        409,
      );
}
function publicInfo(row: typeof programs.$inferSelect) {
  const checkedAt = Date.now();
  const {
    title,
    description,
    organization,
    opensAt,
    closesAt,
    questions,
    founderInstructions,
    confirmationMessage,
    timeZone,
  } = row.config;
  return {
    id: row.id,
    publicToken: row.publicToken,
    config: {
      title,
      description,
      organization,
      opensAt,
      closesAt,
      questions,
      founderInstructions,
      confirmationMessage,
      timeZone,
    },
    checkedAt,
    accepting: row.config.published && isWindowOpen(opensAt, closesAt, checkedAt),
  };
}
export async function publicCompetition(publicToken: string) {
  const [row] = await db
    .select()
    .from(programs)
    .where(eq(programs.publicToken, publicToken))
    .limit(1);
  if (!row?.config.published) error("This competition is not published.", 404);
  return publicInfo(row);
}
export async function startCompetitionEntry(
  publicToken: string,
  raw: unknown,
  venture = "",
) {
  const input = z
    .object({
      name: z.string().trim().min(1).max(200),
      email: z.string().trim().email().max(320),
    })
    .strict()
    .parse(raw);
  const [p] = await db
    .select()
    .from(programs)
    .where(eq(programs.publicToken, publicToken))
    .limit(1);
  if (
    !p?.config.published ||
    !isWindowOpen(p.config.opensAt, p.config.closesAt)
  )
    error(
      "Applications are not open. Check the competition opening and closing dates.",
      409,
    );
  const access = token(),
    entryId = id();
  const email = input.email.toLowerCase();
  const created = await db.execute<{ id: string }>(sql`with locked as (
  update competition_programs set questions_locked=true where id=${p.id}
  and (config->>'published')::boolean=true and (config->>'opensAt')::timestamptz<=clock_timestamp() and (config->>'closesAt')::timestamptz>clock_timestamp() returning id
 ), inserted as (
  insert into competition_entries(id,program_id,email,access_hash,document,award)
  select ${entryId},locked.id,${email},${hash(access)},${JSON.stringify({ ...emptyEntry(input.name, email), venture })}::jsonb,${JSON.stringify(emptyAward())}::jsonb from locked
  on conflict do nothing returning id
 ) select id from inserted`);
  if (!created.rows.length)
    error(
      "The submission window changed or an application already uses this email. Use its saved private link or contact the organizer for help.",
      409,
    );
  return {
    id: entryId,
    access,
    path: `/pitch/application/${entryId}#access=${access}`,
  };
}
export async function founderCompetitionPortal(
  entryId: string,
  access: ParticipantAccess,
) {
  const { row, p } = await founderGrant(entryId, access);
  const feedback = row.feedbackReleased
    ? await db
        .select({
          round: reviews.round,
          feedback: sql<string>`${reviews.document}->>'feedback'`,
        })
        .from(reviews)
        .where(
          and(
            eq(reviews.entryId, row.id),
            sql`${reviews.submittedAt} is not null`,
            sql`coalesce((${reviews.document}->>'conflict')::boolean,false)=false`,
          ),
        )
    : [];
  const safe = founderEntry(row);
  return {
    surveyDraft: row.surveyDraft,
    program: publicInfo(p),
    entry: safe,
    feedback,
    sharedSlidesUrl:
      row.feedbackReleased && ["finalist", "winner"].includes(row.decision)
        ? p.config.sharedSlidesUrl
        : "",
    paymentFormUrl:
      row.feedbackReleased && row.decision === "winner"
        ? p.config.paymentFormUrl
        : "",
  };
}
export async function requestDeckUpload(
  entryId: string,
  access: ParticipantAccess,
  raw: unknown,
) {
  const { slot, bytes } = uploadRequest.parse(raw);
  const { row, p } = await founderGrant(entryId, access);
  if (
    !canAttachDeck(
      slot,
      row,
      p.config.published && isWindowOpen(p.config.opensAt, p.config.closesAt),
    )
  )
    error("This application is not open for uploads.", 403);
  const fileId = id();
  const pathname = deckPath(row.id, slot, fileId);
  const { generateClientTokenFromReadWriteToken } =
    await import("@vercel/blob/client");
  const token = await generateClientTokenFromReadWriteToken({
    pathname,
    allowedContentTypes: ["application/octet-stream"],
    maximumSizeInBytes: bytes + 16,
    validUntil: Date.now() + 600_000,
    addRandomSuffix: false,
    allowOverwrite: false,
  });
  return { id: fileId, pathname, token };
}

async function checkDeck(entryId: string, slot: DeckSlot, file: DeckFile) {
  const path = deckPath(entryId, slot, file.id);
  if (!file.url.endsWith("/" + path))
    error("This upload belongs to a different application.", 400);
  // Resolve only the server-built path in this store. Never fetch a submitted URL.
  const { head } = await import("@vercel/blob");
  const uploaded = await head(path).catch(() =>
    error("Could not verify the PowerPoint upload. Try saving again.", 503),
  );
  if (
    uploaded.url !== file.url ||
    uploaded.size !== file.bytes + 16 ||
    uploaded.contentType !== "application/octet-stream"
  )
    error(
      "The uploaded presentation did not match. Choose the file again.",
      400,
    );
}

export async function saveCompetitionEntry(
  entryId: string,
  access: ParticipantAccess,
  raw: unknown,
) {
  const input = z
    .object({ revision, document: entryDocumentSchema })
    .strict()
    .parse(raw);
  const { row, p } = await founderGrant(entryId, access);
  if (
    row.submittedAt ||
    !p.config.published ||
    !isWindowOpen(p.config.opensAt, p.config.closesAt)
  )
    error(
      "Applications are closed or this pitch is already submitted. Your device draft is preserved.",
      409,
    );
  if (
    Object.keys(input.document.answers).some(
      (key) => !p.config.questions.some((q) => q.id === key),
    )
  )
    error(
      "Your answers do not match this competition. Reload the latest form; your device draft is preserved.",
    );
  if (input.document.email.trim().toLowerCase() !== row.email)
    error("The application email cannot be changed after creation.");
  if (
    input.document.slidesFile ||
    (input.document.deckFile && input.document.deckUrl)
  )
    error("Choose one pitch deck for your application.");
  if (
    input.document.deckFile &&
    !isDeepStrictEqual(input.document.deckFile, row.document.deckFile)
  )
    await checkDeck(row.id, "pitch", input.document.deckFile);
  const [saved] = await db
    .update(entries)
    .set({
      document: input.document,
      revision: input.revision + 1,
      updatedAt: new Date(),
      history: competitionHistory([
        {
          revision: row.revision,
          document: row.document,
          savedAt: row.updatedAt.toISOString(),
        },
        ...row.history,
      ]),
    })
    .where(
      and(
        eq(entries.id, row.id),
        eq(entries.revision, input.revision),
        isNull(entries.submittedAt),
      ),
    )
    .returning();
  return saved
    ? founderEntry(saved)
    : error(
        "Your application changed in another window. Your device copy is safe; reload the server version.",
        409,
      );
}
export async function submitCompetitionEntry(
  entryId: string,
  access: ParticipantAccess,
  raw: unknown,
  origin: string,
) {
  const input = z.object({ revision }).strict().parse(raw);
  const { row, p } = await founderGrant(entryId, access);

  if (
    !row.submittedAt &&
    (!p.config.published || !isWindowOpen(p.config.opensAt, p.config.closesAt))
  )
    error("The submission window is closed.", 409);
  const missing = entryMissing(p.config, row.document);
  if (!row.submittedAt && missing.length)
    error(`Complete: ${missing.join(", ")}.`);
  if (!row.submittedAt && row.document.deckFile)
    await checkDeck(row.id, "pitch", row.document.deckFile);
  const saved = row.submittedAt
    ? row
    : (
        await db
          .update(entries)
          .set({
            submittedAt: new Date(),
            revision: input.revision + 1,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(entries.id, row.id),
              eq(entries.revision, input.revision),
              isNull(entries.submittedAt),
            ),
          )
          .returning()
      )[0];
  if (!saved) error("Save your latest application before submitting.", 409);
  if (!row.submittedAt) await wakeCompetitionAutomation(p.id);
  if (p.config.confirmationsEnabled) {
    const messageId = `submission-${entryId}`;
    await db
      .insert(messages)
      .values({
        id: messageId,
        programId: p.id,
        to: row.email,
        subject: `Application received: ${p.config.title}`,
        text: `Hi ${row.document.name},\n\n${p.config.confirmationMessage}\n\nYour private application: ${origin}${typeof access === "string" ? `/pitch/application/${entryId}#access=${access}` : `/buzzpitch/startup/work/${entryId}`}`,
      })
      .onConflictDoNothing();
    await deliverMessage(messageId);
  }
  return founderEntry(saved);
}
export async function saveCompetitionSlides(
  entryId: string,
  access: ParticipantAccess,
  raw: unknown,
) {
  const {
    slidesUrl,
    slidesFile,
    revision: expectedRevision,
  } = z
    .object({
      slidesUrl: entryDocumentSchema.shape.slidesUrl,
      slidesFile: deckFile.optional(),
      revision,
    })
    .strict()
    .parse(raw);
  const { row } = await founderGrant(entryId, access);
  if (!row.feedbackReleased || !["finalist", "winner"].includes(row.decision))
    error("Slide updates are available to approved finalists only.", 403);
  if (slidesFile && slidesUrl) error("Choose one set of finalist slides.");
  if (slidesFile) await checkDeck(row.id, "final", slidesFile);
  const [saved] = await db
    .update(entries)
    .set({
      document: { ...row.document, slidesUrl, slidesFile },
      history: competitionHistory([
        {
          revision: row.revision,
          document: row.document,
          savedAt: row.updatedAt.toISOString(),
        },
        ...row.history,
      ]),
      updatedAt: new Date(),
      revision: sql`${entries.revision}+1`,
    })
    .where(and(eq(entries.id, row.id), eq(entries.revision, expectedRevision)))
    .returning();
  return saved
    ? founderEntry(saved)
    : error(
        "Your application changed. Reload the saved slide link before continuing.",
        409,
      );
}
export async function addCompetitionJudge(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
  origin: string,
) {
  manage(ctx);
  const p = await competition(ctx, programId);
  const input = judgeDraftSchema.parse(raw);
  const access = token(),
    proposedId = id();
  const [created] = await db
    .insert(judges)
    .values({
      id: proposedId,
      programId,
      ...input,
      email: input.email.toLowerCase(),
      accessHash: hash(access),
    })
    .onConflictDoUpdate({
      target: [judges.programId, judges.email],
      set: {
        ...input,
        email: input.email.toLowerCase(),
        accessHash: hash(access),
        active: true,
      },
      setWhere: eq(judges.active, false),
    })
    .returning();
  if (!created) error("That judge already exists in this competition.", 409);
  const judgeId = created.id;
  const path = `/pitch/judge/${judgeId}#access=${access}`;
  await db
    .insert(messages)
    .values({
      id: `judge-invite-${judgeId}-${hash(access).slice(0, 16)}`,
      programId,
      to: input.email.toLowerCase(),
      subject: `Your judging guide: ${p.config.title}`,
      text: `Hi ${input.name},\n\nThank you for judging ${p.config.title}.\n\n${p.config.judgeInstructions}\n\nYour private judging link: ${origin}${path}\n\n${p.config.liveAgenda}`,
    })
    .onConflictDoNothing();
  return { id: judgeId, access, path };
}
export async function revokeCompetitionJudge(
  ctx: RequestContext,
  programId: string,
  judgeId: string,
) {
  manage(ctx);
  await competition(ctx, programId);
  await db
    .update(judges)
    .set({ active: false })
    .where(and(eq(judges.id, judgeId), eq(judges.programId, programId)));
  await db
    .update(messages)
    .set({ status: "cancelled", error: "This judge link was revoked." })
    .where(
      and(
        eq(messages.programId, programId),
        sql`${messages.id} like ${`judge-invite-${judgeId}-%`}`,
        inArray(messages.status, ["draft", "failed"]),
      ),
    );
  await wakeCompetitionAutomation(programId);
}
export async function assignCompetitionReview(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
  authority?: AutomationAuthority,
) {
  manage(ctx);
  const input = z
    .object({ entryId: z.string(), judgeId: z.string(), round: roundSchema })
    .strict()
    .parse(raw);
  if (authority && authority.programId !== programId)
    error("The workflow does not belong to this competition.", 403);
  const program = await competition(ctx, programId);
  const [e] = await db
    .select()
    .from(entries)
    .where(and(eq(entries.id, input.entryId), eq(entries.programId, programId)))
    .limit(1);
  const [j] = await db
    .select()
    .from(judges)
    .where(
      and(
        eq(judges.id, input.judgeId),
        eq(judges.programId, programId),
        eq(judges.active, true),
      ),
    )
    .limit(1);
  if (
    !e?.submittedAt ||
    !j ||
    !j.rounds.includes(input.round) ||
    j.conflicts.includes(e.id) ||
    j.email.toLowerCase() === e.email.toLowerCase()
  )
    error("Choose an eligible judge without a conflict and a submitted pitch.");
  if (input.round === "live" && !["finalist", "winner"].includes(e.decision))
    error("Only approved finalists can enter live judging.");
  const rubric = rubricFor(
    program.config,
    input.round,
    e.document.answers[scuTrackQuestion],
  );
  if (!rubric.length || rubric.some((c) => c.weight <= 0))
    error(
      "Complete the official scorecard and scoring weights for this track before assigning a judge.",
    );
  await db.execute(sql`with locked as (
  update competition_programs set virtual_rubric_locked=virtual_rubric_locked or ${input.round}='virtual',live_rubric_locked=live_rubric_locked or ${input.round}='live' where id=${programId} and revision=${program.revision} and workspace_id=${ctx.workspaceId} and ${authority ? automationAuthoritySql(authority) : sql`true`} returning id,config
 ) insert into competition_reviews(id,program_id,entry_id,judge_id,round,rubric,document)
 select ${id()},locked.id,e.id,j.id,${input.round},${JSON.stringify(rubric)}::jsonb,${JSON.stringify({ scores: {}, feedback: "", privateNotes: "", conflict: false })}::jsonb
 from locked join competition_entries e on e.program_id=locked.id and e.id=${input.entryId}
 join competition_judges j on j.program_id=locked.id and j.id=${input.judgeId}
 where e.submitted_at is not null and j.active=true and j.rounds ? ${input.round} and not(j.conflicts ? e.id) and lower(j.email)<>lower(e.email)
 and (${input.round}='virtual' or e.decision in ('finalist','winner'))
 and ${authority ? sql`nullif(locked.config->>${input.round === "virtual" ? "virtualStartsAt" : "liveStartsAt"},'')::timestamptz<=clock_timestamp() and nullif(locked.config->>${input.round === "virtual" ? "virtualEndsAt" : "liveEndsAt"},'')::timestamptz>clock_timestamp()` : sql`true`} on conflict do nothing`);
  const [existing] = await db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.programId, programId),
        eq(reviews.entryId, e.id),
        eq(reviews.judgeId, j.id),
        eq(reviews.round, input.round),
      ),
    )
    .limit(1);
  if (existing?.submittedAt && existing.document.conflict)
    error("This judge reported a conflict. Choose another judge.", 409);
  return existing
    ? review(existing)
    : error(
        "This assignment changed while you were reviewing it. Refresh and try again.",
        409,
      );
}
export async function judgeCompetitionPortal(
  judgeId: string,
  access: ParticipantAccess,
  reviewId?: string,
) {
  const { row, p } = await judgeGrant(judgeId, access);
  const assigned = (await reviewQueue(p.id, row.id)).filter(
    (r) => row.rounds.includes(r.round) && !row.conflicts.includes(r.entryId),
  );
  const ids = assigned.map((r) => r.entryId);
  const cards = ids.length
    ? (await applicationCards(p.id, ids))
        .filter((e) => ids.includes(e.id))
        .map((e) => ({ id: e.id, document: e.document }))
    : [];
  let reviewDetails: CompetitionReview | undefined,
    entryDetails: Pick<CompetitionEntry, "id" | "document"> | undefined;
  if (reviewId && !assigned.some((r) => r.id === reviewId))
    error("This scorecard is not assigned to you.", 404);
  if (
    reviewId &&
    !assigned.some((r) => r.id === reviewId && r.conflict && r.submittedAt)
  ) {
    if (!assigned.some((r) => r.id === reviewId))
      error("This scorecard is not assigned to you.", 404);
    const [detail] = await db
      .select()
      .from(reviews)
      .where(
        and(
          eq(reviews.id, reviewId),
          eq(reviews.judgeId, row.id),
          eq(reviews.programId, p.id),
        ),
      )
      .limit(1);
    if (!detail) error("This scorecard is not available.", 404);
    const [application] = await db
      .select({ id: entries.id, document: entries.document })
      .from(entries)
      .where(and(eq(entries.programId, p.id), eq(entries.id, detail.entryId)))
      .limit(1);
    reviewDetails = review(detail);
    entryDetails = application;
  }
  const { email: _, ...safe } = judge(row);
  return {
    surveyDraft: row.surveyDraft,
    judge: safe,
    title: p.config.title,
    organization: p.config.organization,
    questions: p.config.questions,
    instructions: p.config.judgeInstructions,
    agenda: p.config.liveAgenda,
    timeZone: p.config.timeZone,
    windows: {
      virtual: {
        startsAt: p.config.virtualStartsAt,
        endsAt: p.config.virtualEndsAt,
      },
      live: { startsAt: p.config.liveStartsAt, endsAt: p.config.liveEndsAt },
    },
    entries: cards,
    reviews: assigned,
    ...(reviewDetails ? { reviewDetails, entryDetails } : {}),
  };
}
export async function saveCompetitionReview(
  judgeId: string,
  access: ParticipantAccess,
  reviewId: string,
  raw: unknown,
) {
  const input = z
    .object({ revision, document: reviewDocumentSchema, submit: z.boolean() })
    .strict()
    .parse(raw);
  const { row: j, p } = await judgeGrant(judgeId, access);
  const [r] = await db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.id, reviewId),
        eq(reviews.judgeId, j.id),
        eq(reviews.programId, p.id),
      ),
    )
    .limit(1);
  if (
    !r ||
    r.submittedAt ||
    !j.rounds.includes(roundSchema.parse(r.round)) ||
    j.conflicts.includes(r.entryId)
  )
    error("This review is not editable.", 409);
  const starts =
      r.round === "virtual" ? p.config.virtualStartsAt : p.config.liveStartsAt,
    ends = r.round === "virtual" ? p.config.virtualEndsAt : p.config.liveEndsAt;
  if (!isWindowOpen(starts, ends))
    error("This review window is not open. Contact the organizer.", 409);
  if (!validEnteredScores(r.rubric, input.document.scores))
    error("Choose a score within the range shown for each criterion.");
  if (
    input.submit &&
    !input.document.conflict &&
    (r.rubric.some((c) => input.document.scores[c.id] === undefined) ||
      !input.document.feedback.trim())
  )
    error("Score every criterion and add feedback before submitting.");
  const [saved] = await db
    .update(reviews)
    .set({
      document: input.document,
      revision: input.revision + 1,
      updatedAt: new Date(),
      submittedAt: input.submit ? new Date() : null,
      history: competitionHistory([
        {
          revision: r.revision,
          document: r.document,
          savedAt: r.updatedAt.toISOString(),
        },
        ...r.history,
      ]),
    })
    .where(
      and(
        eq(reviews.id, r.id),
        eq(reviews.revision, input.revision),
        isNull(reviews.submittedAt),
      ),
    )
    .returning();
  if (saved && input.submit) await wakeCompetitionAutomation(p.id);
  return saved
    ? review(saved)
    : error(
        "This review changed in another window. Your device draft is preserved.",
        409,
      );
}
export async function updateCompetitionEntry(
  ctx: RequestContext,
  programId: string,
  entryId: string,
  raw: unknown,
) {
  manage(ctx);
  await competition(ctx, programId);
  const { revision: expectedRevision, ...patch } = z
    .object({
      revision,
      decision: decisionSchema.optional(),
      feedbackReleased: z.boolean().optional(),
      award: awardSchema.optional(),
    })
    .strict()
    .parse(raw);
  const [row] = await db
    .select()
    .from(entries)
    .where(and(eq(entries.id, entryId), eq(entries.programId, programId)))
    .limit(1);
  if (!row?.submittedAt) error("Choose a submitted application.", 404);
  if (patch.award && (patch.decision ?? row.decision) !== "winner")
    error("Award records are only available for selected winners.");
  const [saved] = await db
    .update(entries)
    .set({
      ...patch,
      ...(patch.award
        ? {
            awardHistory: competitionHistory([
              {
                revision: row.revision,
                document: row.award,
                savedAt: row.updatedAt.toISOString(),
              },
              ...row.awardHistory,
            ]),
          }
        : {}),
      revision: expectedRevision + 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(entries.id, row.id),
        eq(entries.programId, programId),
        eq(entries.revision, expectedRevision),
      ),
    )
    .returning();
  if (saved && patch.decision && patch.decision !== row.decision)
    await wakeCompetitionAutomation(programId);
  return saved
    ? entry(saved)
    : error(
        "This application changed. Refresh before changing its decision or award.",
        409,
      );
}
export async function draftCompetitionMessages(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
) {
  manage(ctx);
  const p = await competition(ctx, programId);
  const input = z
    .object({
      requestId: z.string().uuid(),
      audience: z.enum([
        "founders",
        "finalists",
        "winners",
        "virtual-judges",
        "live-judges",
      ]),
      subject: z.string().trim().min(1).max(200),
      text: z.string().trim().min(1).max(20000),
    })
    .strict()
    .parse(raw);
  const snap = await getCompetition(ctx, programId, { workspaceOnly: true });
  const recipients = input.audience.endsWith("judges")
    ? snap.judges
        .filter(
          (j) =>
            j.active &&
            j.rounds.includes(
              input.audience === "virtual-judges" ? "virtual" : "live",
            ),
        )
        .map((j) => ({ id: j.id, email: j.email, name: j.name }))
    : snap.entrySummaries
        .filter(
          (e) =>
            e.submittedAt &&
            (input.audience === "founders" ||
              (input.audience === "finalists" &&
                ["finalist", "winner"].includes(e.decision)) ||
              (input.audience === "winners" && e.decision === "winner")),
        )
        .map((e) => ({
          id: e.id,
          email: e.document.email,
          name: e.document.name,
        }));
  if (recipients.length > 500)
    error(
      "Choose a smaller audience; at most 500 messages can be prepared together.",
    );
  if (recipients.length)
    await db
      .insert(messages)
      .values(
        recipients.map((recipient) => ({
          id: `${input.requestId}-${recipient.id}`,
          programId: p.id,
          to: recipient.email,
          subject: input.subject.replaceAll("{{competition}}", p.config.title),
          text: input.text
            .replaceAll("{{name}}", recipient.name)
            .replaceAll("{{competition}}", p.config.title),
        })),
      )
      .onConflictDoNothing();
  return (
    await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.programId, programId),
          sql`${messages.id} like ${input.requestId + "-%"}`,
        ),
      )
      .orderBy(desc(messages.updatedAt), asc(messages.id))
      .limit(50)
  ).map(message);
}
export async function sendCompetitionMessages(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
) {
  manage(ctx);
  await competition(ctx, programId);
  const input = z
    .object({
      messageIds: z.array(z.string()).min(1).max(50),
      consent: z.literal(true),
    })
    .strict()
    .parse(raw);
  const selected = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.programId, programId),
        inArray(messages.id, input.messageIds),
      ),
    );
  const startedAt = Date.now();
  for (let index = 0; index < selected.length; index += 2) {
    if (Date.now() - startedAt > 200000) break;
    await Promise.all(
      selected.slice(index, index + 2).map((m) => deliverMessage(m.id)),
    );
    if (index + 2 < selected.length)
      await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return (
    await db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.programId, programId),
          inArray(messages.id, input.messageIds),
        ),
      )
  ).map(message);
}
