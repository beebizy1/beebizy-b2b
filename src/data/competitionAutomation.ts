import { z } from "zod";
import {
  isWindowOpen,
  type CompetitionSnapshot,
  type CompetitionRound,
  type Version,
} from "./competitions.ts";

export const automationDocumentSchema = z
  .object({
    autoAssign: z.boolean(),
    virtualReviews: z.number().int().min(1).max(5),
    liveReviews: z.number().int().min(1).max(5),
    judgeIds: z
      .array(z.string().min(1).max(100))
      .max(100)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        "Choose each judge once.",
      ),
    reminderMode: z.enum(["off", "draft", "send"]),
    reminderHours: z.number().int().min(6).max(168),
    reminderSubject: z.string().trim().min(1).max(200),
    reminderText: z.string().trim().min(1).max(12000),
  })
  .strict();
export const automationRecoverySchema = automationDocumentSchema.extend({
  virtualReviews: z.number().finite(),
  liveReviews: z.number().finite(),
  reminderHours: z.number().finite(),
  reminderSubject: z.string().max(200),
  reminderText: z.string().max(12000),
});
export type AutomationDocument = z.infer<typeof automationDocumentSchema>;
export function defaultAutomationDocument(): AutomationDocument {
  return {
    autoAssign: false,
    virtualReviews: 2,
    liveReviews: 2,
    judgeIds: [],
    reminderMode: "draft",
    reminderHours: 24,
    reminderSubject: "Your reviews for {{competition}} are due soon",
    reminderText:
      "Hi {{name}},\n\nPlease finish your assigned {{round}} reviews for {{competition}} by {{deadline}}. Open the private judging link in your invitation to continue. Your unfinished scores are saved.\n\nThank you for helping our founders!",
  };
}
export interface AutomationResult {
  assignments: number;
  drafts: number;
  sent: number;
  attention: string[];
}
export interface AutomationRecord {
  programId: string;
  revision: number;
  document: AutomationDocument;
  history: Version<AutomationDocument>[];
  enabled: boolean;
  approvedRevision: number | null;
  approvedProgramRevision: number | null;
  approvedAt: string | null;
  approvedBy: string | null;
  queuedAt: string | null;
  running: boolean;
  lastRunAt: string | null;
  lastError: string | null;
  lastResult: AutomationResult | null;
}
export interface PlannedAssignment {
  entryId: string;
  judgeId: string;
  round: CompetitionRound;
}
export interface PlannedReminder {
  id: string;
  judgeId: string;
  round: CompetitionRound;
  to: string;
  subject: string;
  text: string;
  deadline: string;
}
export interface AutomationPreview {
  assignments: PlannedAssignment[];
  reminders: PlannedReminder[];
  attention: string[];
}
export function automationApproved(
  record: AutomationRecord,
  programRevision: number,
) {
  return (
    record.enabled &&
    record.approvedRevision === record.revision &&
    record.approvedProgramRevision === programRevision
  );
}

/** Deterministic, bounded plans. No winner selection, publishing, money movement or AI calls. */
export function planCompetitionAutomation(
  s: CompetitionSnapshot,
  d: AutomationDocument,
  now = new Date(),
): AutomationPreview {
  const assignments: PlannedAssignment[] = [],
    reminders: PlannedReminder[] = [],
    attention: string[] = [];
  const judges = s.judges.filter((j) => j.active && d.judgeIds.includes(j.id));
  if (!judges.length)
    return {
      assignments,
      reminders,
      attention: [
        "Choose at least one active judge before enabling this workflow.",
      ],
    };
  const activeIds = new Set(s.judges.filter((j) => j.active).map((j) => j.id));
  for (const round of ["virtual", "live"] as const) {
    const starts =
      round === "virtual"
        ? s.program.config.virtualStartsAt
        : s.program.config.liveStartsAt;
    const ends =
      round === "virtual"
        ? s.program.config.virtualEndsAt
        : s.program.config.liveEndsAt;
    if (!isWindowOpen(starts, ends, now.getTime())) continue;
    const eligible = judges.filter((j) => j.rounds.includes(round));
    const roundReviews = s.reviews.filter((r) => r.round === round);
    const loads = new Map(
      eligible.map((j) => [
        j.id,
        roundReviews.filter((r) => r.judgeId === j.id && !r.conflict).length,
      ]),
    );
    const byEntry = new Map<string, typeof roundReviews>();
    for (const r of roundReviews) {
      const group = byEntry.get(r.entryId) ?? [];
      group.push(r);
      byEntry.set(r.entryId, group);
    }
    const target = round === "virtual" ? d.virtualReviews : d.liveReviews;
    const pending = s.entrySummaries
      .filter(
        (entry) =>
          entry.submittedAt &&
          (round !== "live" || ["finalist", "winner"].includes(entry.decision)),
      )
      .map((entry) => {
        const previous = byEntry.get(entry.id) ?? [];
        const coverage = previous.filter(
          (r) => !r.conflict && (r.submittedAt || activeIds.has(r.judgeId)),
        ).length;
        return {
          entry,
          missing: Math.max(0, target - coverage),
          available: eligible.filter(
            (j) =>
              !j.conflicts.includes(entry.id) &&
              j.email.toLowerCase() !== entry.document.email.toLowerCase() &&
              !previous.some((r) => r.judgeId === j.id),
          ),
        };
      })
      .filter((item) => item.missing > 0)
      .sort(
        (a, b) =>
          a.available.length - b.available.length ||
          a.entry.id.localeCompare(b.entry.id),
      );
    if (d.autoAssign)
      for (const item of pending) {
        const { entry, available } = item;
        let missing = item.missing;
        while (missing && available.length && assignments.length < 25) {
          available.sort(
            (a, b) =>
              (loads.get(a.id) ?? 0) - (loads.get(b.id) ?? 0) ||
              a.id.localeCompare(b.id),
          );
          const j = available.shift()!;
          assignments.push({ entryId: entry.id, judgeId: j.id, round });
          loads.set(j.id, (loads.get(j.id) ?? 0) + 1);
          missing--;
        }
        if (missing && assignments.length < 25)
          attention.push(
            `${entry.document.venture || "A pitch"} needs ${missing} more eligible ${round} judge${missing === 1 ? "" : "s"}.`,
          );
        if (assignments.length >= 25) break;
      }
    if (
      d.reminderMode !== "off" &&
      Date.parse(ends) - now.getTime() <= d.reminderHours * 3600000
    ) {
      const deadline =
        new Intl.DateTimeFormat("en-US", {
          timeZone: s.program.config.timeZone,
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(ends)) + ` (${s.program.config.timeZone})`;
      for (const j of eligible) {
        if (
          !roundReviews.some(
            (r) =>
              r.judgeId === j.id &&
              !r.submittedAt &&
              !r.conflict &&
              !j.conflicts.includes(r.entryId),
          )
        )
          continue;
        const render = (value: string) =>
          value
            .replaceAll("{{name}}", j.name)
            .replaceAll("{{competition}}", s.program.config.title)
            .replaceAll("{{round}}", round)
            .replaceAll("{{deadline}}", deadline);
        reminders.push({
          id: `reminder-${s.program.id}-${j.id}-${round}-${Date.parse(ends)}`,
          judgeId: j.id,
          round,
          to: j.email,
          subject: render(d.reminderSubject),
          text: render(d.reminderText),
          deadline: ends,
        });
        if (reminders.length >= 200) break;
      }
    }
  }
  return {
    assignments,
    reminders,
    attention: [...new Set(attention)].slice(0, 8),
  };
}
export const automationProgramJobSchema = z
  .object({
    kind: z.literal("program"),
    programId: z.string().min(1).max(100),
    revision: z.number().int().min(1),
    programRevision: z.number().int().min(1),
    runId: z.string().min(1).max(200),
    pass: z.number().int().min(0).max(50),
  })
  .strict();
export const automationScheduleTickSchema = z
  .object({
    name: z.literal("competition-automation"),
    namespace: z.literal("default"),
    source: z.literal("static"),
    scheduleId: z.string().min(1),
    executionId: z.string().min(1),
    scheduledAt: z.string().datetime({ offset: true }),
  })
  .passthrough();
export type AutomationProgramJob = z.infer<typeof automationProgramJobSchema>;
