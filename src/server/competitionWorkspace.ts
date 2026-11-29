/** Bounded workspace loading: cards and queues first, complete material only on demand. */
import { getTableColumns, asc, desc, and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  competitionReviewSummary,
  roundSchema,
  decisionSchema,
  type CompetitionReview,
  type CompetitionReviewDocument,
  type CompetitionEntrySummary,
  type CompetitionEntryDocument,
  type CompetitionLoadOptions,
  type CompetitionSnapshot,
  type CompetitionEntry,
} from "../data/competitions.ts";
import type { RequestContext } from "./auth.ts";
import { db } from "./db.ts";
import {
  competitionEntries as entries,
  competitionJudges as judges,
  competitionReviews as reviews,
  competitionMessages as messages,
} from "./schema.ts";
import {
  program,
  entry,
  judge,
  review,
  message,
  competition,
  error,
} from "./competitionAccess.ts";
export async function reviewQueue(programId: string, judgeId?: string) {
  const rows = await db
    .select({
      ...getTableColumns(reviews),
      history: sql<CompetitionReview["history"]>`'[]'::jsonb`,
      document: sql<
        Pick<CompetitionReviewDocument, "scores" | "conflict">
      >`jsonb_build_object('scores',${reviews.document}->'scores','conflict',${reviews.document}->'conflict')`,
    })
    .from(reviews)
    .where(
      and(
        eq(reviews.programId, programId),
        ...(judgeId ? [eq(reviews.judgeId, judgeId)] : []),
      ),
    );
  return rows.map((row) =>
    competitionReviewSummary({
      ...row,
      round: roundSchema.parse(row.round),
      submittedAt: row.submittedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    }),
  );
}
export async function applicationCards(
  programId: string,
  entryIds?: string[],
): Promise<CompetitionEntrySummary[]> {
  const {
    document: _document,
    history: _history,
    email: _email,
    accessHash: _accessHash,
    survey: _survey,
    surveyDraft: _surveyDraft,
    awardHistory: _awardHistory,
    ...columns
  } = getTableColumns(entries);
  const rows = await db
    .select({
      ...columns,
      document: sql<
        Pick<CompetitionEntryDocument, "name" | "email" | "venture">
      >`jsonb_build_object('name',${entries.document}->>'name','email',${entries.document}->>'email','venture',${entries.document}->>'venture')`,
    })
    .from(entries)
    .where(
      and(
        eq(entries.programId, programId),
        ...(entryIds ? [inArray(entries.id, entryIds)] : []),
      ),
    );
  return rows.map((row) => ({
    ...row,
    decision: decisionSchema.parse(row.decision),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  }));
}
export async function getCompetition(
  ctx: RequestContext,
  programId: string,
  options: CompetitionLoadOptions & { workspaceOnly?: boolean } = {},
): Promise<CompetitionSnapshot> {
  const current = await competition(ctx, programId);
  const offset = z
    .number()
    .int()
    .min(0)
    .max(100000)
    .parse(options.reviewOffset ?? 0);
  const messageOffset =
    options.messagesOffset === undefined
      ? undefined
      : z.number().int().min(0).max(100000).parse(options.messagesOffset);
  if (options.entryId && messageOffset !== undefined)
    error("Load one competition data section at a time.");
  const workspace =
    !options.workspaceOnly || (!options.entryId && messageOffset === undefined);
  const [cards, j, queue, e, m, details] = await Promise.all([
    workspace ? applicationCards(programId) : Promise.resolve([]),
    workspace
      ? db.select().from(judges).where(eq(judges.programId, programId))
      : Promise.resolve([]),
    workspace ? reviewQueue(programId) : Promise.resolve([]),
    options.workspaceOnly
      ? options.entryId
        ? db
            .select()
            .from(entries)
            .where(
              and(
                eq(entries.programId, programId),
                eq(entries.id, options.entryId),
              ),
            )
            .limit(1)
        : Promise.resolve([])
      : db.select().from(entries).where(eq(entries.programId, programId)),
    options.workspaceOnly
      ? messageOffset === undefined
        ? Promise.resolve([])
        : db
            .select()
            .from(messages)
            .where(eq(messages.programId, programId))
            .orderBy(desc(messages.updatedAt), asc(messages.id))
            .limit(51)
            .offset(messageOffset)
      : db.select().from(messages).where(eq(messages.programId, programId)),
    options.entryId
      ? db
          .select({
            ...getTableColumns(reviews),
            history: sql<CompetitionReview["history"]>`'[]'::jsonb`,
          })
          .from(reviews)
          .where(
            and(
              eq(reviews.programId, programId),
              eq(reviews.entryId, options.entryId),
            ),
          )
          .orderBy(asc(reviews.id))
          .limit(11)
          .offset(offset)
      : Promise.resolve([]),
  ]);
  if (options.entryId && !e.length)
    error("This application is not available.", 404);
  return {
    loaded: !options.workspaceOnly
      ? "full"
      : options.entryId
        ? "entry"
        : messageOffset !== undefined
          ? "messages"
          : "workspace",
    program: program(current),
    entries: e.map(entry),
    entrySummaries: cards,
    entryReviews: details.slice(0, 10).map(review),
    hasMoreEntryReviews: details.length > 10,
    hasMoreMessages: !!options.workspaceOnly && m.length > 50,
    judges: j.map(judge),
    reviews: queue,
    messages: (options.workspaceOnly ? m.slice(0, 50) : m).map(message),
  };
}
export async function competitionEntriesPage(
  ctx: RequestContext,
  programId: string,
  rawOffset: unknown,
) {
  await competition(ctx, programId);
  const offset = z.coerce
    .number()
    .int()
    .min(0)
    .max(100000)
    .parse(rawOffset ?? 0);
  const rows = await db
    .select({
      ...getTableColumns(entries),
      history: sql<CompetitionEntry["history"]>`'[]'::jsonb`,
    })
    .from(entries)
    .where(eq(entries.programId, programId))
    .orderBy(asc(entries.id))
    .limit(10)
    .offset(offset);
  const result: CompetitionEntry[] = [];
  let bytes = 0;
  for (const row of rows) {
    const value = entry(row);
    const size = Buffer.byteLength(JSON.stringify(value));
    if (result.length && bytes + size > 2000000) break;
    result.push(value);
    bytes += size;
  }
  return {
    entries: result,
    nextOffset:
      result.length === rows.length && rows.length < 10
        ? null
        : offset + result.length,
  };
}
