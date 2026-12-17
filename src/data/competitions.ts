import { z } from "zod";
import {
  deckFile,
  type DeckFile,
  type DeckSlot,
  type DeckUpload,
} from "./powerPoint.ts";

const text = (max = 4000) => z.string().max(max);
const stamp = z
  .string()
  .refine(
    (value) => !value || Number.isFinite(Date.parse(value)),
    "Choose a valid date and time.",
  );
export const httpsLink = z
  .string()
  .max(2000)
  .refine(
    (value) =>
      !value ||
      (() => {
        try {
          return new URL(value).protocol === "https:";
        } catch {
          return false;
        }
      })(),
    "Use a complete https:// link.",
  );
export const roundSchema = z.enum(["virtual", "live"]);
export type CompetitionRound = z.infer<typeof roundSchema>;
export const scuTrackQuestion = "scu-applicant-track";
export const scuTracks = [
  "High School",
  "Jesuit University",
  "SCU Undergraduate",
  "SCU Graduate",
  "SCU Alumni/Faculty/Staff",
] as const;
export const criterionSchema = z
  .object({
    id: text(80).min(1),
    label: text(180).min(1),
    description: text(1000),
    weight: z.number().int().min(0).max(100),
    minimum: z.literal(0).optional(),
  })
  .strict();
export type Criterion = z.infer<typeof criterionSchema>;
export const questionSchema = z
  .object({
    id: text(80).min(1),
    label: text(250).min(1),
    required: z.boolean(),
  })
  .strict();
const uniqueIds = (items: { id: string }[]) =>
  new Set(items.map((item) => item.id)).size === items.length;
export const planChecklistSchema = z
  .array(z.string().regex(/^[a-z-]{1,50}$/))
  .max(60)
  .refine((keys) => new Set(keys).size === keys.length);
const planVersion = z
  .object({
    revision: z.number().int().positive(),
    document: planChecklistSchema,
    savedAt: z.string().datetime(),
  })
  .strict();
const planProgressSchema = planVersion.extend({
  history: z.array(planVersion).max(10),
});
export type PlanProgress = z.infer<typeof planProgressSchema>;

export function nextPlanProgress(
  previous: PlanProgress | undefined,
  document: string[],
): PlanProgress {
  const history = previous
    ? competitionHistory([
        {
          document: previous.document,
          revision: previous.revision,
          savedAt: previous.savedAt,
        },
        ...previous.history,
      ])
    : [];
  return {
    revision: (previous?.revision ?? 1) + 1,
    document: planChecklistSchema.parse(document),
    savedAt: new Date().toISOString(),
    history,
  };
}

export const competitionConfigSchema = z
  .object({
    title: text(200).min(1),
    description: text(),
    organization: text(200),
    timeZone: text(100).refine((v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }),
    opensAt: stamp,
    closesAt: stamp,
    virtualStartsAt: stamp,
    virtualEndsAt: stamp,
    liveStartsAt: stamp,
    liveEndsAt: stamp,
    published: z.boolean(),
    season: z.literal(2027).optional(),
    planProgress: planProgressSchema.optional(),
    confirmationsEnabled: z.boolean(),
    questions: z
      .array(questionSchema)
      .min(1)
      .max(30)
      .refine(uniqueIds, "Question IDs must be unique."),
    virtualRubric: z
      .array(criterionSchema)
      .min(1)
      .max(20)
      .refine(uniqueIds, "Criterion IDs must be unique."),
    highSchoolLiveRubric: z
      .array(criterionSchema)
      .max(20)
      .refine(uniqueIds)
      .optional(),
    liveRubric: z
      .array(criterionSchema)
      .max(20)
      .refine(uniqueIds, "Criterion IDs must be unique."),
    founderInstructions: text(12000),
    judgeInstructions: text(12000),
    liveAgenda: text(12000),
    confirmationMessage: text(),
    sharedSlidesUrl: httpsLink,
    paymentFormUrl: httpsLink,
  })
  .strict()
  .superRefine((v, ctx) => {
    const tracks = v.highSchoolLiveRubric !== undefined;
    const track = v.questions.find((q) => q.id === scuTrackQuestion);
    if (tracks !== !!track || (track && !track.required))
      ctx.addIssue({
        code: "custom",
        path: ["questions"],
        message: "Track-based judging requires the applicant track question.",
      });
    if (tracks && v.published && v.questions.length < 2)
      ctx.addIssue({
        code: "custom",
        path: ["questions"],
        message: "Add the official founder questions before publishing.",
      });
    if (!tracks || v.published) {
      for (const key of [
        "virtualRubric",
        "liveRubric",
        "highSchoolLiveRubric",
      ] as const) {
        const rubric = v[key];
        if (rubric && (!rubric.length || rubric.some((c) => c.weight < 1)))
          ctx.addIssue({
            code: "custom",
            path: [key],
            message:
              "Enter the official criteria and positive scoring weights before publishing.",
          });
      }
    }
    for (const [a, b] of [
      ["opensAt", "closesAt"],
      ["virtualStartsAt", "virtualEndsAt"],
      ["liveStartsAt", "liveEndsAt"],
    ] as const) {
      if (v[a] && v[b] && Date.parse(v[a]) >= Date.parse(v[b]))
        ctx.addIssue({
          code: "custom",
          path: [b],
          message: "The end must be after the start.",
        });
    }
    if (v.published && (!v.opensAt || !v.closesAt))
      ctx.addIssue({
        code: "custom",
        path: ["opensAt"],
        message: "Set the opening and closing dates before publishing.",
      });
  });
export const competitionMaterialsSchema = competitionConfigSchema
  .innerType()
  .pick({
    season: true,
    questions: true,
    virtualRubric: true,
    liveRubric: true,
    highSchoolLiveRubric: true,
    founderInstructions: true,
    organization: true,
  })
  .extend({
    opensAt: stamp.optional(),
    closesAt: stamp.optional(),
    virtualStartsAt: stamp.optional(),
    virtualEndsAt: stamp.optional(),
    timeZone: z.string().optional(),
    confirmationMessage: text().optional(),
    judgeInstructions: text(12000).optional(),
    description: text().optional(),
  })
  .strict();
export type CompetitionConfig = z.infer<typeof competitionConfigSchema>;
// Recovery validates structure while retaining unfinished labels, links and settings.
const draftCriterion = criterionSchema.extend({
  label: text(180),
  weight: z.number().finite(),
});
export const competitionConfigRecoverySchema = competitionConfigSchema
  .innerType()
  .extend({
    title: text(200),
    timeZone: text(100),
    opensAt: text(100),
    closesAt: text(100),
    virtualStartsAt: text(100),
    virtualEndsAt: text(100),
    liveStartsAt: text(100),
    liveEndsAt: text(100),
    sharedSlidesUrl: text(2000),
    paymentFormUrl: text(2000),
    questions: z.array(questionSchema.extend({ label: text(250) })).max(30),
    virtualRubric: z.array(draftCriterion).max(20),
    liveRubric: z.array(draftCriterion).max(20),
    highSchoolLiveRubric: z.array(draftCriterion).max(20).optional(),
  });
export const entryDocumentSchema = z
  .object({
    name: text(200),
    email: text(320),
    venture: text(200),
    answers: z
      .record(text(80), text(8000))
      .refine(
        (v) => Object.keys(v).length <= 30,
        "Use the competition’s configured questions.",
      ),
    videoUrl: httpsLink,
    deckUrl: httpsLink,
    slidesUrl: httpsLink,
    deckFile: deckFile.optional(),
    slidesFile: deckFile.optional(),
  })
  .strict();
export const entryDocumentRecoverySchema = entryDocumentSchema.extend({
  videoUrl: text(2000),
  deckUrl: text(2000),
  slidesUrl: text(2000),
});
export type CompetitionEntryDocument = z.infer<typeof entryDocumentSchema>;
export const awardSchema = z
  .object({
    amountCents: z.number().int().min(0).max(100_000_000),
    formStatus: z.enum(["not-requested", "requested", "received", "approved"]),
    paid: z.boolean(),
    paidAt: stamp,
    paidBy: text(200),
    reference: text(300),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.paid &&
      (!v.paidAt ||
        !v.paidBy.trim() ||
        !v.reference.trim() ||
        v.formStatus !== "approved")
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Approve the form and record payment date, payer and reference before marking paid.",
      });
  });
export const awardRecoverySchema = awardSchema.innerType();
export type CompetitionAward = z.infer<typeof awardSchema>;
export const decisionSchema = z.enum([
  "pending",
  "not-selected",
  "finalist",
  "winner",
]);
export interface Version<T> {
  revision: number;
  document: T;
  savedAt: string;
}
export const competitionSurveySchema = z
  .object({ text: z.string().max(8000) })
  .strict();
export interface CompetitionSurveyDraft {
  revision: number;
  document: z.infer<typeof competitionSurveySchema>;
  history: Version<z.infer<typeof competitionSurveySchema>>[];
}
export const emptyCompetitionSurvey = (): CompetitionSurveyDraft => ({
  revision: 1,
  document: { text: "" },
  history: [],
});
export interface CompetitionProgram {
  id: string;
  publicToken: string;
  config: CompetitionConfig;
  revision: number;
  updatedAt: string;
  history: Version<CompetitionConfig>[];
}
export interface CompetitionEntry {
  id: string;
  programId: string;
  document: CompetitionEntryDocument;
  revision: number;
  submittedAt: string | null;
  updatedAt: string;
  history: Version<CompetitionEntryDocument>[];
  decision: z.infer<typeof decisionSchema>;
  feedbackReleased: boolean;
  award: CompetitionAward;
  awardHistory: Version<CompetitionAward>[];
  survey: string;
}
export interface CompetitionJudge {
  id: string;
  programId: string;
  name: string;
  email: string;
  rounds: CompetitionRound[];
  conflicts: string[];
  active: boolean;
  survey: string;
}
export const reviewDocumentSchema = z
  .object({
    scores: z.record(z.number().int().min(0).max(5)),
    feedback: text(8000),
    privateNotes: text(8000),
    conflict: z.boolean(),
  })
  .strict();
export type CompetitionReviewDocument = z.infer<typeof reviewDocumentSchema>;
export interface CompetitionReview {
  id: string;
  programId: string;
  entryId: string;
  judgeId: string;
  round: CompetitionRound;
  rubric: Criterion[];
  document: CompetitionReviewDocument;
  revision: number;
  submittedAt: string | null;
  updatedAt: string;
  history: Version<CompetitionReviewDocument>[];
}
export interface CompetitionMessage {
  automationRevision?: number | null;
  automationProgramRevision?: number | null;
  attemptCount?: number;
  id: string;
  programId: string;
  to: string;
  subject: string;
  text: string;
  status: "draft" | "sending" | "sent" | "failed" | "cancelled";
  error: string | null;
  sentAt: string | null;
  canRetry?: boolean;
}
export type CompetitionEntrySummary = Pick<
  CompetitionEntry,
  | "id"
  | "programId"
  | "revision"
  | "submittedAt"
  | "updatedAt"
  | "decision"
  | "feedbackReleased"
  | "award"
> & { document: Pick<CompetitionEntryDocument, "name" | "email" | "venture"> };
export type CompetitionReviewSummary = Pick<
  CompetitionReview,
  | "id"
  | "programId"
  | "entryId"
  | "judgeId"
  | "round"
  | "revision"
  | "submittedAt"
  | "updatedAt"
> & { score: number | null; conflict: boolean };
export interface CompetitionLoadOptions {
  entryId?: string;
  reviewOffset?: number;
  messagesOffset?: number;
}
export interface CompetitionSnapshot {
  /** Full collections are loaded only for the explicitly requested section. */
  loaded: "workspace" | "entry" | "messages" | "full";
  program: CompetitionProgram;
  entries: CompetitionEntry[];
  entrySummaries: CompetitionEntrySummary[];
  entryReviews: CompetitionReview[];
  hasMoreEntryReviews: boolean;
  hasMoreMessages: boolean;
  judges: CompetitionJudge[];
  reviews: CompetitionReviewSummary[];
  messages: CompetitionMessage[];
}
export interface PublicCompetition {
  id: string;
  publicToken: string;
  config: Pick<
    CompetitionConfig,
    | "title"
    | "description"
    | "organization"
    | "opensAt"
    | "closesAt"
    | "questions"
    | "founderInstructions"
    | "confirmationMessage"
    | "timeZone"
  >;
  accepting: boolean;
  /** Server timestamp used to schedule the next application status check. */
  checkedAt?: number;
}
export interface FounderCompetitionPortal {
  surveyDraft: CompetitionSurveyDraft;
  program: PublicCompetition;
  entry: CompetitionEntry;
  feedback: Array<{ round: CompetitionRound; feedback: string }>;
  sharedSlidesUrl: string;
  paymentFormUrl: string;
}
export interface JudgeCompetitionPortal {
  surveyDraft: CompetitionSurveyDraft;
  judge: Omit<CompetitionJudge, "email">;
  organization?: string;
  title: string;
  timeZone: string;
  questions: CompetitionConfig["questions"];
  instructions: string;
  agenda: string;
  windows: Record<CompetitionRound, { startsAt: string; endsAt: string }>;
  entries: Array<Pick<CompetitionEntrySummary, "id" | "document">>;
  reviews: CompetitionReviewSummary[];
  entryDetails?: Pick<CompetitionEntry, "id" | "document">;
  reviewDetails?: CompetitionReview;
}
export interface CompetitionAccess {
  id: string;
  access: string;
  path: string;
}
export const judgeDraftSchema = z
  .object({
    name: text(200).min(1),
    email: z.string().email().max(320),
    rounds: z.array(roundSchema).min(1).max(2),
    conflicts: z.array(text(100)).max(200),
  })
  .strict();
export type CompetitionJudgeDraft = z.infer<typeof judgeDraftSchema>;
export interface CompetitionRepository {
  automation(
    id: string,
  ): Promise<import("./competitionAutomation").AutomationRecord>;
  saveAutomation(
    id: string,
    revision: number,
    document: import("./competitionAutomation").AutomationDocument,
  ): Promise<import("./competitionAutomation").AutomationRecord>;
  approveAutomation(
    id: string,
    revision: number,
    programRevision: number,
    consent: boolean,
  ): Promise<import("./competitionAutomation").AutomationRecord>;
  pauseAutomation(
    id: string,
  ): Promise<import("./competitionAutomation").AutomationRecord>;
  runAutomation(
    id: string,
  ): Promise<import("./competitionAutomation").AutomationRecord>;
  savePlan(
    id: string,
    revision: number,
    document: string[],
  ): Promise<PlanProgress>;
  list(): Promise<CompetitionProgram[]>;
  create(title: string): Promise<CompetitionProgram>;
  get(
    id: string,
    options?: CompetitionLoadOptions,
  ): Promise<CompetitionSnapshot>;
  entriesPage(
    id: string,
    offset: number,
  ): Promise<{ entries: CompetitionEntry[]; nextOffset: number | null }>;
  save(
    id: string,
    revision: number,
    config: CompetitionConfig,
  ): Promise<CompetitionProgram>;
  addJudge(
    id: string,
    draft: CompetitionJudgeDraft,
  ): Promise<CompetitionAccess>;
  assign(
    id: string,
    entryId: string,
    judgeId: string,
    round: CompetitionRound,
  ): Promise<CompetitionReview>;
  revokeJudge(id: string, judgeId: string): Promise<void>;
  updateEntry(
    id: string,
    entryId: string,
    patch: {
      revision: number;
      decision?: CompetitionEntry["decision"];
      feedbackReleased?: boolean;
      award?: CompetitionAward;
    },
  ): Promise<CompetitionEntry>;
  draftMessages(
    id: string,
    input: {
      requestId: string;
      audience:
        "founders" | "finalists" | "winners" | "virtual-judges" | "live-judges";
      subject: string;
      text: string;
    },
  ): Promise<CompetitionMessage[]>;
  sendMessages(
    id: string,
    messageIds: string[],
    consent: boolean,
  ): Promise<CompetitionMessage[]>;
  publicProgram(token: string): Promise<PublicCompetition>;
  start(token: string, name: string, email: string): Promise<CompetitionAccess>;
  founder(id: string, access: string): Promise<FounderCompetitionPortal>;
  requestDeckUpload(
    id: string,
    access: string,
    slot: DeckSlot,
    bytes: number,
  ): Promise<DeckUpload>;
  saveEntry(
    id: string,
    access: string,
    revision: number,
    document: CompetitionEntryDocument,
  ): Promise<CompetitionEntry>;
  submitEntry(
    id: string,
    access: string,
    revision: number,
  ): Promise<CompetitionEntry>;
  saveSlides(
    id: string,
    access: string,
    slidesUrl: string,
    revision: number,
    slidesFile?: DeckFile,
  ): Promise<CompetitionEntry>;
  judge(
    id: string,
    access: string,
    reviewId?: string,
  ): Promise<JudgeCompetitionPortal>;
  saveReview(
    judgeId: string,
    access: string,
    id: string,
    revision: number,
    document: CompetitionReviewDocument,
    submit: boolean,
  ): Promise<CompetitionReview>;
  survey(
    role: "founder" | "judge",
    id: string,
    access: string,
    text: string,
    revision: number,
  ): Promise<CompetitionSurveyDraft>;
  saveSurveyDraft(
    role: "founder" | "judge",
    id: string,
    access: string,
    revision: number,
    document: z.infer<typeof competitionSurveySchema>,
  ): Promise<CompetitionSurveyDraft>;
}
export function emptyAward(): CompetitionAward {
  return {
    amountCents: 0,
    formStatus: "not-requested",
    paid: false,
    paidAt: "",
    paidBy: "",
    reference: "",
  };
}
export function emptyEntry(name = "", email = ""): CompetitionEntryDocument {
  return {
    name,
    email,
    venture: "",
    answers: {},
    videoUrl: "",
    deckUrl: "",
    slidesUrl: "",
  };
}
export function newCompetition(title: string): CompetitionConfig {
  const rubric: Criterion[] = [
    {
      id: "problem",
      label: "Problem and customer",
      description: "How clearly is the customer need explained?",
      weight: 25,
    },
    {
      id: "solution",
      label: "Solution and value",
      description: "How well does the proposal address that need?",
      weight: 25,
    },
    {
      id: "validation",
      label: "Evidence and validation",
      description: "What evidence supports the idea?",
      weight: 25,
    },
    {
      id: "execution",
      label: "Team and execution",
      description: "How credible and specific is the execution plan?",
      weight: 25,
    },
  ];
  return {
    title,
    description: "",
    organization: "",
    timeZone: "America/Los_Angeles",
    opensAt: "",
    closesAt: "",
    virtualStartsAt: "",
    virtualEndsAt: "",
    liveStartsAt: "",
    liveEndsAt: "",
    published: false,
    confirmationsEnabled: false,
    questions: [
      {
        id: "problem",
        label: "What problem are you solving, and for whom?",
        required: true,
      },
      { id: "solution", label: "What is your solution?", required: true },
      {
        id: "validation",
        label: "What have you tested or validated?",
        required: true,
      },
    ],
    virtualRubric: rubric,
    liveRubric: rubric.map((v) => ({ ...v })),
    founderInstructions:
      "Tell us about your venture, answer each question, and add your pitch video link. Upload a PowerPoint or share a link to your slides. Review everything before submitting.",
    judgeInstructions:
      "Review your assigned pitches independently. Use the scoring scale on each criterion and share constructive feedback. Declare a conflict before reviewing a team you cannot assess independently.",
    liveAgenda: "",
    confirmationMessage:
      "Thank you for submitting your pitch. The team will review your application and share next steps here.",
    sharedSlidesUrl: "",
    paymentFormUrl: "",
  };
}
export function isWindowOpen(
  start: string,
  end: string,
  now = Date.now(),
): boolean {
  return !!start && !!end && Date.parse(start) <= now && now < Date.parse(end);
}
export function rubricFor(
  config: CompetitionConfig,
  round: CompetitionRound,
  track?: string,
) {
  if (round === "virtual") return config.virtualRubric;
  if (config.highSchoolLiveRubric === undefined) return config.liveRubric;
  if (!scuTracks.some((value) => value === track)) return [];
  return track === "High School"
    ? config.highSchoolLiveRubric
    : config.liveRubric;
}

export function sameRoundRubrics(
  a: CompetitionConfig,
  b: CompetitionConfig,
  round: CompetitionRound,
) {
  if (round === "virtual")
    return sameCompetitionRubric(a.virtualRubric, b.virtualRubric);
  return (
    sameCompetitionRubric(a.liveRubric, b.liveRubric) &&
    (a.highSchoolLiveRubric === undefined) ===
      (b.highSchoolLiveRubric === undefined) &&
    sameCompetitionRubric(
      a.highSchoolLiveRubric ?? [],
      b.highSchoolLiveRubric ?? [],
    )
  );
}
type Scorecard = Pick<CompetitionReview, "rubric"> & {
  document: Pick<CompetitionReviewDocument, "scores" | "conflict">;
};
/** A judge-only draft calculation. It never makes an unfinished review count as submitted. */
export function previewReviewScore(review: Scorecard): number | null {
  if (
    review.document.conflict ||
    !review.rubric.length ||
    review.rubric.some(
      (c) =>
        !Number.isInteger(review.document.scores[c.id]) ||
        review.document.scores[c.id] < (c.minimum ?? 1) ||
        review.document.scores[c.id] > 5,
    )
  )
    return null;
  const weight = review.rubric.reduce((n, c) => n + c.weight, 0);
  if (!Number.isFinite(weight) || weight <= 0) return null;
  return (
    Math.round(
      (10000 *
        review.rubric.reduce(
          (n, c) => n + (review.document.scores[c.id] / 5) * c.weight,
          0,
        )) /
        weight,
    ) / 100
  );
}
export const cioccaScoreLabels = [
  "Missing",
  "Poor",
  "Average",
  "Good",
  "Very good",
  "Excellent",
];

export function scorecardTotal(review: Scorecard): string | null {
  const percent = previewReviewScore(review);
  if (percent === null) return null;
  if (
    review.rubric.every(
      (c) => c.minimum === 0 && c.weight === review.rubric[0].weight,
    )
  ) {
    const points = review.rubric.reduce(
      (sum, criterion) => sum + review.document.scores[criterion.id],
      0,
    );
    return `${points} / ${5 * review.rubric.length}`;
  }
  return `${percent.toFixed(1)} / 100`;
}

export function validEnteredScores(
  rubric: Criterion[],
  scores: Record<string, number>,
) {
  return Object.entries(scores).every(([id, value]) => {
    const criterion = rubric.find((c) => c.id === id);
    return (
      criterion &&
      Number.isInteger(value) &&
      value >= (criterion.minimum ?? 1) &&
      value <= 5
    );
  });
}
export function reviewScore(
  review: Scorecard & Pick<CompetitionReview, "submittedAt">,
): number | null {
  return review.submittedAt ? previewReviewScore(review) : null;
}
export function entryMissing(
  config: CompetitionConfig,
  doc: CompetitionEntryDocument,
): string[] {
  return [
    !doc.name.trim() && "Your name",
    !z.string().email().safeParse(doc.email).success && "A valid email",
    !doc.venture.trim() && "Venture name",
    ...(config.highSchoolLiveRubric !== undefined
      ? [
          !scuTracks.some((track) => track === doc.answers[scuTrackQuestion]) &&
            "Select an applicant track",
          !doc.videoUrl && "Pitch video link",
          !doc.deckUrl && !doc.deckFile && "Pitch deck or link",
        ]
      : []),
    ...config.questions
      .filter((q) => q.required && !doc.answers[q.id]?.trim())
      .map((q) => q.label),
  ].filter((v): v is string => !!v);
}
export function competitionMilestones(config: CompetitionConfig) {
  return [
    { label: "Submissions open", at: config.opensAt },
    { label: "Submissions close", at: config.closesAt },
    { label: "Virtual reviews due", at: config.virtualEndsAt },
    {
      label: "Results target (one week before live round)",
      at:
        config.liveStartsAt && Number.isFinite(Date.parse(config.liveStartsAt))
          ? new Date(
              Date.parse(config.liveStartsAt) - 7 * 86400000,
            ).toISOString()
          : "",
    },
    { label: "Live competition", at: config.liveStartsAt },
  ];
}
export function competitionCsv(snapshot: CompetitionSnapshot): string {
  const cell = (value: unknown) => {
    let v = String(value ?? "");
    if (/^[=+@\-\t\r]/.test(v)) v = "'" + v;
    return `"${v.replaceAll('"', '""')}"`;
  };
  const rows = snapshot.entries.map((e) => {
    const scores = (["virtual", "live"] as const).map((round) => {
      const submitted = snapshot.reviews
        .filter((r) => r.entryId === e.id && r.round === round)
        .map((r) => r.score)
        .filter((n): n is number => n !== null);
      return submitted.length
        ? (submitted.reduce((a, b) => a + b, 0) / submitted.length).toFixed(2)
        : "";
    });
    return [
      e.document.name,
      e.document.email,
      e.document.venture,
      e.submittedAt,
      e.decision,
      ...scores,
      e.award.amountCents / 100,
      e.award.formStatus,
      e.award.paid ? "Paid" : "Unpaid",
      e.award.paidAt,
      e.award.paidBy,
      e.award.reference,
      e.survey,
      ...snapshot.program.config.questions.map(
        (q) => e.document.answers[q.id] ?? "",
      ),
    ];
  });
  return [
    [
      "Name",
      "Email",
      "Venture",
      "Submitted",
      "Decision",
      "Virtual score /100",
      "Live score /100",
      "Award amount",
      "Payment form",
      "Payment status",
      "Paid date",
      "Paid by",
      "Reference",
      "Team feedback",
      ...snapshot.program.config.questions.map((q) => q.label),
    ],
    ...rows,
  ]
    .map((r) => r.map(cell).join(","))
    .join("\r\n");
}

export function competitionRoundSummary(
  snapshot: CompetitionSnapshot,
  entryId: string,
  round: CompetitionRound,
) {
  const assigned = snapshot.reviews.filter(
    (r) =>
      r.entryId === entryId &&
      r.round === round &&
      !r.conflict &&
      (r.submittedAt ||
        snapshot.judges.some((j) => j.id === r.judgeId && j.active)),
  );
  const scored = assigned
    .map((r) => r.score)
    .filter((v): v is number => v !== null);
  return {
    assigned: assigned.length,
    completed: scored.length,
    score: scored.length
      ? Math.round((100 * scored.reduce((a, b) => a + b, 0)) / scored.length) /
        100
      : null,
  };
}
export function competitionErrorMessage(error: unknown) {
  return error instanceof z.ZodError
    ? error.issues.map((i) => i.message).join(" ")
    : error instanceof Error
      ? error.message
      : "The change could not be saved. Your device draft is preserved.";
}

/** JSONB key ordering is not a change to a question or criterion. Array order remains meaningful. */
export function sameCompetitionQuestions(
  a: CompetitionConfig["questions"],
  b: CompetitionConfig["questions"],
) {
  return (
    JSON.stringify(a.map((q) => [q.id, q.label, q.required])) ===
    JSON.stringify(b.map((q) => [q.id, q.label, q.required]))
  );
}
export function sameCompetitionRubric(a: Criterion[], b: Criterion[]) {
  return (
    JSON.stringify(
      a.map((c) => [c.id, c.label, c.description, c.weight, c.minimum]),
    ) ===
    JSON.stringify(
      b.map((c) => [c.id, c.label, c.description, c.weight, c.minimum]),
    )
  );
}

export function competitionEntrySummary(
  e: CompetitionEntry,
): CompetitionEntrySummary {
  return {
    id: e.id,
    programId: e.programId,
    revision: e.revision,
    submittedAt: e.submittedAt,
    updatedAt: e.updatedAt,
    decision: e.decision,
    feedbackReleased: e.feedbackReleased,
    award: e.award,
    document: {
      name: e.document.name,
      email: e.document.email,
      venture: e.document.venture,
    },
  };
}
export function competitionReviewSummary(
  r: Pick<
    CompetitionReview,
    | "id"
    | "programId"
    | "entryId"
    | "judgeId"
    | "round"
    | "revision"
    | "submittedAt"
    | "updatedAt"
    | "rubric"
  > & { document: Pick<CompetitionReviewDocument, "scores" | "conflict"> },
): CompetitionReviewSummary {
  return {
    id: r.id,
    programId: r.programId,
    entryId: r.entryId,
    judgeId: r.judgeId,
    round: r.round,
    revision: r.revision,
    submittedAt: r.submittedAt,
    updatedAt: r.updatedAt,
    score: reviewScore(r),
    conflict: r.document.conflict,
  };
}
/** Bound complete version history by bytes as well as count; never truncate a version's fields. */
export function competitionHistory<T>(versions: Version<T>[]): Version<T>[] {
  const kept: Version<T>[] = [];
  let bytes = 0;
  for (const v of versions.slice(0, 10)) {
    const size = new TextEncoder().encode(JSON.stringify(v)).byteLength;
    if (kept.length && bytes + size > 500000) break;
    kept.push(v);
    bytes += size;
  }
  return kept;
}
