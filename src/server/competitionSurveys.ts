/** Private participant drafts are separate from explicitly shared event feedback. */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  competitionHistory,
  competitionSurveySchema,
  type CompetitionSurveyDraft,
} from "../data/competitions.ts";
import { db } from "./db.ts";
import { competitionEntries, competitionJudges } from "./schema.ts";
import {
  type ParticipantAccess,
  founderGrant,
  judgeGrant,
  error,
} from "./competitionAccess.ts";

async function save(
  role: "founder" | "judge",
  recordId: string,
  access: ParticipantAccess,
  raw: unknown,
  share: boolean,
): Promise<CompetitionSurveyDraft> {
  const input = z
    .object({
      revision: z.number().int().min(1),
      document: competitionSurveySchema,
    })
    .strict()
    .parse(raw);
  const { row } =
    role === "founder"
      ? await founderGrant(recordId, access)
      : await judgeGrant(recordId, access);
  const current = row.surveyDraft;
  if (share && input.document.text !== current.document.text)
    error("Save your latest feedback draft before sharing.", 409);
  const next: CompetitionSurveyDraft = {
    revision: input.revision + 1,
    document: input.document,
    history: competitionHistory([
      {
        revision: current.revision,
        document: current.document,
        savedAt: new Date().toISOString(),
      },
      ...current.history,
    ]),
  };
  const table = role === "founder" ? competitionEntries : competitionJudges;
  const saved = await db
    .update(table)
    .set({
      surveyDraft: next,
      ...(share ? { survey: input.document.text } : {}),
    })
    .where(
      and(
        eq(table.id, recordId),
        sql`(${table.surveyDraft}->>'revision')::integer=${input.revision}`,
      ),
    )
    .returning({ id: table.id });
  if (!saved.length)
    error(
      "Your feedback changed in another window. Your device draft is preserved.",
      409,
    );
  return next;
}
export async function saveCompetitionSurveyDraft(
  role: "founder" | "judge",
  recordId: string,
  access: ParticipantAccess,
  raw: unknown,
) {
  return save(role, recordId, access, raw, false);
}
export async function saveCompetitionSurvey(
  role: "founder" | "judge",
  recordId: string,
  access: ParticipantAccess,
  raw: unknown,
) {
  const input = z
    .object({
      text: competitionSurveySchema.shape.text,
      revision: z.number().int().min(1),
    })
    .strict()
    .parse(raw);
  return save(
    role,
    recordId,
    access,
    { revision: input.revision, document: { text: input.text } },
    true,
  );
}
