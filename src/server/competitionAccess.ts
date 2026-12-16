/** Shared authorization and safe serialization for the competition package. */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  decisionSchema,
  emptyAward,
  roundSchema,
  type CompetitionProgram,
  type CompetitionEntry,
  type CompetitionJudge,
  type CompetitionReview,
  type CompetitionMessage,
} from "../data/competitions.ts";
import {
  HttpError,
  requireWorkspaceAccess,
  type RequestContext,
} from "./auth.ts";
import { db } from "./db.ts";
import {
  competitionPrograms as programs,
  competitionEntries as entries,
  competitionJudges as judges,
  competitionReviews as reviews,
  competitionMessages as messages,
} from "./schema.ts";
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const token = () => randomBytes(32).toString("hex");
export const id = () => randomUUID();
export const error = (message: string, status = 400): never => {
  throw new HttpError(status, message);
};
export function manage(ctx: RequestContext) {
  requireWorkspaceAccess(ctx);
  if (ctx.role !== "owner" && ctx.role !== "admin")
    error(
      "Only an organization owner or administrator can change a competition.",
      403,
    );
}
export function program(row: typeof programs.$inferSelect): CompetitionProgram {
  return { ...row, updatedAt: row.updatedAt.toISOString() };
}
export function entry(row: typeof entries.$inferSelect): CompetitionEntry {
  const { accessHash: _, email: _email, surveyDraft: _draft, ...safe } = row;
  return {
    ...safe,
    decision: decisionSchema.parse(row.decision),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
export function judge(row: typeof judges.$inferSelect): CompetitionJudge {
  const { accessHash: _, surveyDraft: _draft, ...safe } = row;
  return safe;
}
/** Every founder response uses the same result-release boundary, including retries. */
export function founderEntry(
  row: typeof entries.$inferSelect,
): CompetitionEntry {
  const safe = entry(row);
  if (!row.feedbackReleased) safe.decision = "pending";
  if (!row.feedbackReleased || safe.decision !== "winner")
    safe.award = emptyAward();
  safe.awardHistory = [];
  return safe;
}
export function review(row: typeof reviews.$inferSelect): CompetitionReview {
  return {
    ...row,
    round: roundSchema.parse(row.round),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
export function message(row: typeof messages.$inferSelect): CompetitionMessage {
  return {
    ...row,
    status: z
      .enum(["draft", "sending", "sent", "failed", "cancelled"])
      .parse(row.status),
    sentAt: row.sentAt?.toISOString() ?? null,
    canRetry:
      row.status === "sending" && row.updatedAt.getTime() < Date.now() - 300000,
  };
}
export async function competition(ctx: RequestContext, programId: string) {
  manage(ctx);
  const [row] = await db
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.id, programId),
        eq(programs.workspaceId, ctx.workspaceId),
      ),
    )
    .limit(1);
  return row ?? error("This competition is not available.", 404);
}
// Only the router may construct the account variant from a verified Clerk session.
export type ParticipantAccess = string | { verifiedEmail: string };
export async function founderGrant(entryId: string, access: ParticipantAccess) {
  if (typeof access === "string" && !/^[a-f0-9]{64}$/.test(access))
    error("Your private application link is not valid.", 404);
  const [row] = await db
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.id, entryId),
        typeof access === "string"
          ? eq(entries.accessHash, hash(access))
          : eq(entries.email, access.verifiedEmail),
      ),
    )
    .limit(1);
  if (!row) error("Your private application link is not valid.", 404);
  const [p] = await db
    .select()
    .from(programs)
    .where(eq(programs.id, row.programId))
    .limit(1);
  return { row, p };
}
export async function judgeGrant(judgeId: string, access: ParticipantAccess) {
  if (typeof access === "string" && !/^[a-f0-9]{64}$/.test(access))
    error("This judge link is not active.", 404);
  const [row] = await db
    .select()
    .from(judges)
    .where(
      and(
        eq(judges.id, judgeId),
        typeof access === "string"
          ? eq(judges.accessHash, hash(access))
          : eq(judges.email, access.verifiedEmail),
        eq(judges.active, true),
      ),
    )
    .limit(1);
  if (!row) error("This judge link is not active.", 404);
  const [p] = await db
    .select()
    .from(programs)
    .where(eq(programs.id, row.programId))
    .limit(1);
  return { row, p };
}
