import { DataError } from "../adapter";
import { uploadRequest, canAttachDeck } from "../powerPoint";
import {
  automationDocumentSchema,
  automationRecoverySchema,
  defaultAutomationDocument,
  automationApproved,
  planCompetitionAutomation,
  type AutomationRecord,
} from "../competitionAutomation";
import {
  competitionConfigSchema,
  entryDocumentSchema,
  reviewDocumentSchema,
  validEnteredScores,
  judgeDraftSchema,
  awardSchema,
  decisionSchema,
  newCompetition,
  nextPlanProgress,
  emptyEntry,
  emptyAward,
  entryMissing,
  rubricFor,
  competitionEntrySummary,
  competitionReviewSummary,
  competitionHistory,
  sameCompetitionQuestions,
  sameRoundRubrics,
  scuTrackQuestion,
  isWindowOpen,
  type CompetitionRepository,
  type CompetitionEntry,
  type CompetitionProgram,
  type CompetitionJudge,
  type CompetitionReview,
  type CompetitionEntryDocument,
  type CompetitionMessage,
  type CompetitionSurveyDraft,
  competitionSurveySchema,
  emptyCompetitionSurvey,
} from "../competitions";

type Store = {
  programs: Array<{
    program: CompetitionProgram;
    entries: CompetitionEntry[];
    judges: CompetitionJudge[];
    reviews: CompetitionReview[];
    messages: CompetitionMessage[];
    automation?: AutomationRecord;
  }>;
  grants: Record<string, string>;
  surveyDrafts: Record<string, CompetitionSurveyDraft>;
};
let store: Store = { programs: [], grants: {}, surveyDrafts: {} };
const key = "beebizy:competition-demo:v1";
function read() {
  try {
    const s =
      typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
    if (s) {
      store = JSON.parse(s);
      store.surveyDrafts ??= {};
    }
  } catch {
    /* Device storage may be unavailable; the visible demo remains session-only. */
  }
}
function persist() {
  if (typeof localStorage !== "undefined")
    localStorage.setItem(key, JSON.stringify(store));
}
function clone<T>(v: T): T {
  return structuredClone(v);
}
function fail(message: string, code: DataError["code"] = "invalid"): never {
  throw new DataError(code, message);
}
function snap(id: string) {
  read();
  return (
    store.programs.find((p) => p.program.id === id) ??
    fail("This competition is not available.", "not-found")
  );
}
function access(id: string, grant: string) {
  read();
  if (!grant || store.grants[id] !== grant)
    fail("This private link is not active.", "not-found");
}
function findEntry(id: string, grant: string) {
  access(id, grant);
  const s =
    store.programs.find((s) => s.entries.some((e) => e.id === id)) ??
    fail("Application not found.", "not-found");
  return { s, e: s.entries.find((e) => e.id === id)! };
}
function findJudge(id: string, grant: string) {
  access(id, grant);
  const s =
    store.programs.find((s) => s.judges.some((j) => j.id === id && j.active)) ??
    fail("Judge link is not active.", "not-found");
  return { s, j: s.judges.find((j) => j.id === id)! };
}
const now = () => new Date().toISOString();
function publicInfo(p: CompetitionProgram) {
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
  } = p.config;
  return {
    id: p.id,
    publicToken: p.publicToken,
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
    accepting: p.config.published && isWindowOpen(opensAt, closesAt, checkedAt),
  };
}
function founderSafe(e: CompetitionEntry): CompetitionEntry {
  const safe = clone(e);
  safe.awardHistory = [];
  if (!e.feedbackReleased) safe.decision = "pending";
  if (!e.feedbackReleased || e.decision !== "winner") safe.award = emptyAward();
  return safe;
}
function saveDoc<T>(
  record: {
    revision: number;
    document: T;
    history: { revision: number; document: T; savedAt: string }[];
    updatedAt: string;
  },
  expected: number,
  document: T,
) {
  if (record.revision !== expected)
    fail(
      "This draft changed in another window. Your device copy is preserved.",
      "conflict",
    );
  record.history = competitionHistory([
    {
      revision: record.revision,
      document: clone(record.document),
      savedAt: record.updatedAt,
    },
    ...record.history,
  ]);
  record.document = clone(document);
  record.revision++;
  record.updatedAt = now();
}
export const memoryCompetitions: CompetitionRepository = {
  async automation(id) {
    const s = snap(id);
    s.automation ??= {
      programId: id,
      revision: 1,
      document: defaultAutomationDocument(),
      history: [],
      enabled: false,
      approvedRevision: null,
      approvedProgramRevision: null,
      approvedAt: null,
      approvedBy: null,
      queuedAt: null,
      running: false,
      lastRunAt: null,
      lastError: null,
      lastResult: null,
    };
    persist();
    return clone(s.automation);
  },
  async saveAutomation(id, revision, document) {
    await memoryCompetitions.automation(id);
    const r = snap(id).automation!;
    if (r.revision !== revision)
      fail(
        "This workflow changed in another window. Your device draft is preserved.",
        "conflict",
      );
    r.history = competitionHistory([
      { revision: r.revision, document: clone(r.document), savedAt: now() },
      ...r.history,
    ]);
    r.document = automationRecoverySchema.parse(document);
    r.revision++;
    persist();
    return clone(r);
  },
  async approveAutomation(id, revision, programRevision, consent) {
    await memoryCompetitions.automation(id);
    const s = snap(id),
      r = s.automation!;
    if (
      !consent ||
      r.revision !== revision ||
      s.program.revision !== programRevision
    )
      fail("Review the saved plan before enabling it.", "conflict");
    automationDocumentSchema.parse(r.document);
    if (
      !r.document.judgeIds.length ||
      r.document.judgeIds.some(
        (id) => !s.judges.some((j) => j.id === id && j.active),
      )
    )
      fail("Choose active judges before enabling the workflow.");
    const c = s.program.config;
    if (!(
      (c.virtualStartsAt && c.virtualEndsAt) ||
      (c.liveStartsAt && c.liveEndsAt)
    ))
      fail("Set at least one judging window first.");
    if (!r.document.autoAssign && r.document.reminderMode === "off")
      fail("Choose a workflow rule first.");
    r.enabled = true;
    r.approvedRevision = revision;
    r.approvedProgramRevision = programRevision;
    r.approvedBy = "demo";
    r.approvedAt = now();
    r.lastError = null;
    persist();
    return clone(r);
  },
  async pauseAutomation(id) {
    await memoryCompetitions.automation(id);
    const r = snap(id).automation!;
    r.enabled = false;
    r.running = false;
    persist();
    return clone(r);
  },
  async runAutomation(id) {
    const initial = await memoryCompetitions.automation(id);
    let s = snap(id);
    if (!automationApproved(initial, s.program.revision))
      fail("Approve the saved workflow before running it.", "conflict");
    const snapshot = await memoryCompetitions.get(id);
    const plan = planCompetitionAutomation(snapshot, initial.document);
    let assignments = 0,
      drafts = 0;
    for (const a of plan.assignments) {
      const latest = snap(id);
      if (!automationApproved(latest.automation!, latest.program.revision))
        break;
      await memoryCompetitions.assign(id, a.entryId, a.judgeId, a.round);
      assignments++;
    }
    const next = planCompetitionAutomation(
      await memoryCompetitions.get(id),
      initial.document,
    );
    s = snap(id);
    for (const m of next.reminders)
      if (!s.messages.some((row) => row.id === m.id)) {
        s.messages.push({
          id: m.id,
          programId: id,
          to: m.to,
          subject: m.subject,
          text: m.text,
          status: "draft",
          error: null,
          sentAt: null,
          automationRevision: initial.revision,
          automationProgramRevision: s.program.revision,
          attemptCount: 0,
        });
        drafts++;
      }
    const stale = s.messages.filter(
      (m) =>
        next.reminders.some((r) => r.id === m.id) &&
        m.status !== "sent" &&
        (m.automationRevision !== initial.revision ||
          m.automationProgramRevision !== s.program.revision),
    );
    if (stale.length)
      next.attention.push(
        `${stale.length} earlier reminder draft${stale.length === 1 ? " needs" : "s need"} review in Messages after settings changed.`,
      );
    s.automation!.lastResult = {
      assignments,
      drafts,
      sent: 0,
      attention: next.attention,
    };
    s.automation!.lastRunAt = now();
    s.automation!.lastError = null;
    if (initial.document.reminderMode === "send")
      for (const m of s.messages.filter(
        (m) =>
          next.reminders.some((r) => r.id === m.id) &&
          m.automationRevision === initial.revision &&
          m.automationProgramRevision === s.program.revision &&
          ["draft", "failed"].includes(m.status) &&
          (m.attemptCount ?? 0) < 2,
      )) {
        m.status = "failed";
        m.attemptCount = (m.attemptCount ?? 0) + 1;
        m.error = "Demo mode never sends email. Your draft is preserved.";
        s.automation!.lastError = m.error;
      }
    if (
      initial.document.reminderMode === "send" &&
      s.messages.some(
        (m) =>
          next.reminders.some((r) => r.id === m.id) && m.status === "failed",
      )
    )
      s.automation!.lastError =
        "Demo mode never sends email. Review your reminder drafts in Messages.";
    persist();
    return clone(s.automation!);
  },
  async list() {
    read();
    return clone(store.programs.map((s) => s.program));
  },
  async create(title) {
    read();
    const program: CompetitionProgram = {
      id: crypto.randomUUID(),
      publicToken: crypto.randomUUID(),
      config: newCompetition(title),
      revision: 1,
      updatedAt: now(),
      history: [],
    };
    store.programs.push({
      program,
      entries: [],
      judges: [],
      reviews: [],
      messages: [],
    });
    persist();
    return clone(program);
  },
  async get(id, options = {}) {
    const s = snap(id);
    const selected = options.entryId
      ? s.entries.filter((e) => e.id === options.entryId)
      : [];
    if (options.entryId && !selected.length)
      fail("Application not found.", "not-found");
    const entryReviews = options.entryId
      ? s.reviews
          .filter((r) => r.entryId === options.entryId)
          .slice(options.reviewOffset ?? 0, (options.reviewOffset ?? 0) + 11)
      : [];
    const page =
      options.messagesOffset === undefined
        ? []
        : [...s.messages]
            .reverse()
            .slice(options.messagesOffset, options.messagesOffset + 51);
    return clone({
      loaded: options.entryId
        ? "entry"
        : options.messagesOffset !== undefined
          ? "messages"
          : "workspace",
      program: s.program,
      entries: selected,
      entrySummaries:
        !options.entryId && options.messagesOffset === undefined
          ? s.entries.map(competitionEntrySummary)
          : [],
      entryReviews: entryReviews.slice(0, 10),
      hasMoreEntryReviews: entryReviews.length > 10,
      hasMoreMessages: page.length > 50,
      judges:
        !options.entryId && options.messagesOffset === undefined
          ? s.judges
          : [],
      reviews:
        !options.entryId && options.messagesOffset === undefined
          ? s.reviews.map(competitionReviewSummary)
          : [],
      messages: page.slice(0, 50),
    });
  },
  async entriesPage(id, offset) {
    const s = snap(id),
      rows = s.entries.slice(offset, offset + 10);
    const result: CompetitionEntry[] = [];
    let bytes = 0;
    for (const row of rows) {
      const e = { ...row, history: [] };
      const size = new TextEncoder().encode(JSON.stringify(e)).byteLength;
      if (result.length && bytes + size > 2000000) break;
      result.push(e);
      bytes += size;
    }
    return clone({
      entries: result,
      nextOffset:
        result.length === rows.length && rows.length < 10
          ? null
          : offset + result.length,
    });
  },
  async savePlan(id, revision, document) {
    const { program } = snap(id);
    if ((program.config.planProgress?.revision ?? 1) !== revision)
      fail("The team updated this plan. Review the saved version.", "conflict");
    const progress = nextPlanProgress(program.config.planProgress, document);
    program.config.planProgress = clone(progress);
    persist();
    return clone(progress);
  },
  async save(id, revision, raw) {
    const s = snap(id),
      config = competitionConfigSchema.parse(raw);
    if (s.program.revision !== revision)
      fail(
        "Your team changed this competition. Your device draft is preserved.",
        "conflict",
      );
    if (
      s.entries.length &&
      !sameCompetitionQuestions(s.program.config.questions, config.questions)
    )
      fail("Questions are locked after the first application.", "conflict");
    for (const round of ["virtual", "live"] as const)
      if (
        s.reviews.some((r) => r.round === round) &&
        !sameRoundRubrics(s.program.config, config, round)
      )
        fail("This rubric is locked after assignments.", "conflict");
    s.program.history = competitionHistory([
      {
        revision,
        document: clone(s.program.config),
        savedAt: s.program.updatedAt,
      },
      ...s.program.history,
    ]);
    config.planProgress = s.program.config.planProgress;
    s.program.config = clone(config);
    s.program.revision++;
    s.program.updatedAt = now();
    persist();
    return clone(s.program);
  },
  async publicProgram(token) {
    read();
    const p =
      store.programs.find(
        (s) => s.program.publicToken === token && s.program.config.published,
      )?.program ?? fail("This competition is not published.", "not-found");
    return clone(publicInfo(p));
  },
  async start(token, name, email) {
    read();
    const s =
      store.programs.find((s) => s.program.publicToken === token) ??
      fail("Competition not found.");
    if (!publicInfo(s.program).accepting)
      fail("Applications are not open.", "conflict");
    if (
      s.entries.some(
        (e) => e.document.email.toLowerCase() === email.toLowerCase(),
      )
    )
      fail(
        "An application already uses this email. Use your saved private link.",
        "conflict",
      );
    const id = crypto.randomUUID(),
      grant = crypto.randomUUID();
    const e: CompetitionEntry = {
      id,
      programId: s.program.id,
      document: emptyEntry(name, email.toLowerCase()),
      revision: 1,
      submittedAt: null,
      updatedAt: now(),
      history: [],
      decision: "pending",
      feedbackReleased: false,
      award: emptyAward(),
      awardHistory: [],
      survey: "",
    };
    s.entries.push(e);
    store.grants[id] = grant;
    persist();
    return {
      id,
      access: grant,
      path: `/pitch/application/${id}#access=${grant}`,
    };
  },
  async founder(id, grant) {
    const { s, e } = findEntry(id, grant);
    const safe = founderSafe(e);
    return {
      surveyDraft: clone(store.surveyDrafts[id] ?? emptyCompetitionSurvey()),
      program: clone(publicInfo(s.program)),
      entry: safe,
      feedback: e.feedbackReleased
        ? s.reviews
            .filter(
              (r) => r.entryId === id && r.submittedAt && !r.document.conflict,
            )
            .map((r) => ({ round: r.round, feedback: r.document.feedback }))
        : [],
      sharedSlidesUrl:
        e.feedbackReleased && ["finalist", "winner"].includes(e.decision)
          ? s.program.config.sharedSlidesUrl
          : "",
      paymentFormUrl:
        e.feedbackReleased && e.decision === "winner"
          ? s.program.config.paymentFormUrl
          : "",
    };
  },
  async requestDeckUpload(id, grant, slot, bytes) {
    const { s, e } = findEntry(id, grant);
    uploadRequest.parse({ slot, bytes });
    if (!canAttachDeck(slot, e, publicInfo(s.program).accepting))
      fail("This application is not open for uploads.", "permission-denied");
    return { local: true, id: crypto.randomUUID() };
  },
  async saveEntry(id, grant, revision, raw) {
    const { s, e } = findEntry(id, grant);
    if (e.submittedAt || !publicInfo(s.program).accepting)
      fail("The application is closed or already submitted.", "conflict");
    const document = entryDocumentSchema.parse(raw);
    if (document.slidesFile || (document.deckFile && document.deckUrl))
      fail("Choose one pitch deck for your application.");
    if (
      Object.keys(document.answers).some(
        (key) => !s.program.config.questions.some((q) => q.id === key),
      )
    )
      fail(
        "Your answers do not match this competition. Reload the latest form; your device draft is preserved.",
      );
    if (document.email !== e.document.email)
      fail("The email cannot be changed.");
    saveDoc<CompetitionEntryDocument>(e, revision, document);
    persist();
    return founderSafe(e);
  },
  async submitEntry(id, grant, revision) {
    const { s, e } = findEntry(id, grant);
    if (e.submittedAt) return founderSafe(e);
    if (e.revision !== revision || !publicInfo(s.program).accepting)
      fail(
        "Save the latest application while submissions are open.",
        "conflict",
      );
    const missing = entryMissing(s.program.config, e.document);
    if (missing.length) fail(`Complete: ${missing.join(", ")}.`);
    e.submittedAt = now();
    e.revision++;
    persist();
    return founderSafe(e);
  },
  async saveSlides(id, grant, slidesUrl, revision, slidesFile) {
    const { e } = findEntry(id, grant);
    if (e.revision !== revision)
      fail(
        "This application changed. Reload its saved slide link.",
        "conflict",
      );
    if (!e.feedbackReleased || !["finalist", "winner"].includes(e.decision))
      fail(
        "Slide updates are available to finalists only.",
        "permission-denied",
      );
    if (slidesUrl && slidesFile) fail("Choose one set of finalist slides.");
    saveDoc<CompetitionEntryDocument>(
      e,
      revision,
      entryDocumentSchema.parse({ ...e.document, slidesUrl, slidesFile }),
    );
    persist();
    return founderSafe(e);
  },
  async addJudge(id, raw) {
    const s = snap(id),
      draft = judgeDraftSchema.parse(raw);
    const existing = s.judges.find(
      (j) => j.email === draft.email.toLowerCase(),
    );
    if (existing?.active) fail("This judge already exists.", "conflict");
    const judgeId = existing?.id ?? crypto.randomUUID(),
      grant = crypto.randomUUID();
    const j: CompetitionJudge = {
      ...draft,
      id: judgeId,
      programId: id,
      email: draft.email.toLowerCase(),
      active: true,
      survey: existing?.survey ?? "",
    };
    if (existing) Object.assign(existing, j);
    else s.judges.push(j);
    store.grants[judgeId] = grant;
    const path = `/pitch/judge/${judgeId}#access=${grant}`;
    s.messages.push({
      id: `judge-invite-${judgeId}-${crypto.randomUUID()}`,
      programId: id,
      to: j.email,
      subject: `Your judging guide: ${s.program.config.title}`,
      text: `Hi ${j.name},\n\n${s.program.config.judgeInstructions}\n\nYour private judging link: ${typeof location !== "undefined" ? location.origin : "https://demo.invalid"}${path}`,
      status: "draft",
      error: null,
      sentAt: null,
    });
    persist();
    return { id: judgeId, access: grant, path };
  },
  async revokeJudge(id, judgeId) {
    const s = snap(id),
      j = s.judges.find((j) => j.id === judgeId) ?? fail("Judge not found.");
    j.active = false;
    delete store.grants[judgeId];
    for (const m of s.messages)
      if (
        m.id.startsWith(`judge-invite-${judgeId}-`) &&
        ["draft", "failed"].includes(m.status)
      ) {
        m.status = "cancelled";
        m.error = "This judge link was revoked.";
      }
    persist();
  },
  async assign(id, entryId, judgeId, round) {
    const s = snap(id),
      e = s.entries.find((e) => e.id === entryId),
      j = s.judges.find((j) => j.id === judgeId && j.active);
    if (
      !e?.submittedAt ||
      !j ||
      !j.rounds.includes(round) ||
      j.conflicts.includes(entryId) ||
      j.email === e.document.email
    )
      fail(
        "Choose a submitted pitch and an eligible judge without a conflict.",
      );
    if (round === "live" && !["finalist", "winner"].includes(e.decision))
      fail("Only finalists enter live judging.");
    const existing = s.reviews.find(
      (r) =>
        r.entryId === entryId && r.judgeId === judgeId && r.round === round,
    );
    if (existing?.submittedAt && existing.document.conflict)
      fail("This judge reported a conflict. Choose another judge.", "conflict");
    if (existing) return clone(existing);
    const rubric = rubricFor(
      s.program.config,
      round,
      e.document.answers[scuTrackQuestion],
    );
    if (!rubric.length || rubric.some((c) => c.weight <= 0))
      fail(
        "Complete the official scorecard and scoring weights for this track before assigning a judge.",
      );
    const r: CompetitionReview = {
      id: crypto.randomUUID(),
      programId: id,
      entryId,
      judgeId,
      round,
      rubric: clone(rubric),
      document: { scores: {}, feedback: "", privateNotes: "", conflict: false },
      revision: 1,
      submittedAt: null,
      updatedAt: now(),
      history: [],
    };
    s.reviews.push(r);
    persist();
    return clone(r);
  },
  async judge(id, grant, reviewId) {
    const { s, j } = findJudge(id, grant),
      r = s.reviews.filter(
        (r) => r.judgeId === id && !j.conflicts.includes(r.entryId),
      );
    const { email: _, ...safe } = j;
    return clone({
      surveyDraft: store.surveyDrafts[id] ?? emptyCompetitionSurvey(),
      judge: safe,
      title: s.program.config.title,
      organization: s.program.config.organization,
      questions: s.program.config.questions,
      instructions: s.program.config.judgeInstructions,
      agenda: s.program.config.liveAgenda,
      timeZone: s.program.config.timeZone,
      windows: {
        virtual: {
          startsAt: s.program.config.virtualStartsAt,
          endsAt: s.program.config.virtualEndsAt,
        },
        live: {
          startsAt: s.program.config.liveStartsAt,
          endsAt: s.program.config.liveEndsAt,
        },
      },
      entries: s.entries
        .filter((e) => r.some((r) => r.entryId === e.id))
        .map((e) => ({
          id: e.id,
          document: competitionEntrySummary(e).document,
        })),
      reviews: r.map(competitionReviewSummary),
      ...(reviewId &&
      !r.some((v) => v.id === reviewId && v.document.conflict && v.submittedAt)
        ? {
            reviewDetails:
              r.find((v) => v.id === reviewId) ??
              fail("This review is not assigned to you.", "not-found"),
            entryDetails: s.entries
              .filter((e) =>
                r.some((v) => v.id === reviewId && v.entryId === e.id),
              )
              .map((e) => ({ id: e.id, document: e.document }))[0],
          }
        : {}),
    });
  },
  async saveReview(judgeId, grant, id, revision, raw, submit) {
    const { s, j } = findJudge(judgeId, grant),
      r =
        s.reviews.find((r) => r.id === id && r.judgeId === judgeId) ??
        fail("Review not found.");
    if (r.submittedAt || j.conflicts.includes(r.entryId))
      fail("This review is locked.", "conflict");
    const c = s.program.config;
    if (
      !isWindowOpen(
        r.round === "virtual" ? c.virtualStartsAt : c.liveStartsAt,
        r.round === "virtual" ? c.virtualEndsAt : c.liveEndsAt,
      )
    )
      fail("The review window is not open.", "conflict");
    const document = reviewDocumentSchema.parse(raw);
    if (!validEnteredScores(r.rubric, document.scores))
      fail("Choose a score within the range shown for each criterion.");
    if (
      submit &&
      !document.conflict &&
      (r.rubric.some((c) => document.scores[c.id] === undefined) ||
        !document.feedback.trim())
    )
      fail("Score every criterion and add feedback.");
    saveDoc(r, revision, document);
    if (submit) r.submittedAt = now();
    persist();
    return clone(r);
  },
  async updateEntry(id, entryId, patch) {
    const s = snap(id),
      e =
        s.entries.find((e) => e.id === entryId && e.submittedAt) ??
        fail("Choose a submitted application.");
    if (e.revision !== patch.revision)
      fail("This entry changed. Refresh it first.", "conflict");
    if (patch.decision) e.decision = decisionSchema.parse(patch.decision);
    if (patch.feedbackReleased !== undefined)
      e.feedbackReleased = patch.feedbackReleased;
    if (patch.award) {
      if (e.decision !== "winner") fail("Only winners have award records.");
      e.awardHistory = competitionHistory([
        { revision: e.revision, document: clone(e.award), savedAt: now() },
        ...(e.awardHistory ?? []),
      ]);
      e.award = awardSchema.parse(patch.award);
    }
    e.revision++;
    persist();
    return clone(e);
  },
  async draftMessages(id, input) {
    const s = snap(id);
    const people = input.audience.endsWith("judges")
      ? s.judges
          .filter(
            (j) =>
              j.active &&
              j.rounds.includes(
                input.audience === "virtual-judges" ? "virtual" : "live",
              ),
          )
          .map((j) => ({ id: j.id, name: j.name, email: j.email }))
      : s.entries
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
            name: e.document.name,
            email: e.document.email,
          }));
    const result = people.map((person) => ({
      id: `${input.requestId}-${person.id}`,
      programId: id,
      to: person.email,
      subject: input.subject.replaceAll(
        "{{competition}}",
        s.program.config.title,
      ),
      text: input.text
        .replaceAll("{{name}}", person.name)
        .replaceAll("{{competition}}", s.program.config.title),
      status: "draft" as const,
      error: null,
      sentAt: null,
    }));
    for (const m of result)
      if (!s.messages.some((v) => v.id === m.id)) s.messages.push(m);
    persist();
    return clone(result.slice(-50).reverse());
  },
  async sendMessages(id, ids, consent) {
    if (!consent) fail("Review the recipients and confirm before sending.");
    const s = snap(id);
    for (const m of s.messages.filter(
      (m) => ids.includes(m.id) && ["draft", "failed"].includes(m.status),
    )) {
      m.status = "failed";
      m.error =
        "Demo mode never sends email. Connect to your live organization to send.";
    }
    persist();
    return clone(s.messages.filter((m) => ids.includes(m.id)));
  },
  async survey(role, id, grant, text, revision) {
    const row =
      role === "founder" ? findEntry(id, grant).e : findJudge(id, grant).j;
    const current = store.surveyDrafts[id] ?? emptyCompetitionSurvey();
    if (current.revision !== revision || current.document.text !== text)
      fail(
        "Your feedback changed. Save the latest draft before sharing.",
        "conflict",
      );
    row.survey = competitionSurveySchema.parse({ text }).text;
    const next = { ...current, revision: revision + 1 };
    store.surveyDrafts[id] = next;
    persist();
    return clone(next);
  },
  async saveSurveyDraft(role, id, grant, revision, document) {
    if (role === "founder") findEntry(id, grant);
    else findJudge(id, grant);
    const current = store.surveyDrafts[id] ?? emptyCompetitionSurvey();
    if (current.revision !== revision)
      fail(
        "Your feedback changed in another window. Your device draft is preserved.",
        "conflict",
      );
    const next = {
      revision: revision + 1,
      document: competitionSurveySchema.parse(document),
      history: competitionHistory([
        {
          revision: current.revision,
          document: current.document,
          savedAt: now(),
        },
        ...current.history,
      ]),
    };
    store.surveyDrafts[id] = next;
    persist();
    return clone(next);
  },
};
