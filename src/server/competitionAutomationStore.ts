import { and, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  automationDocumentSchema,
  automationRecoverySchema,
  defaultAutomationDocument,
  type AutomationRecord,
} from "../data/competitionAutomation.ts";
import { competitionHistory } from "../data/competitions.ts";
import type { RequestContext } from "./auth.ts";
import { db } from "./db.ts";
import {
  competitionAutomations as automations,
  competitionPrograms as programs,
  competitionJudges as judges,
  workspaces,
} from "./schema.ts";
import { competition, error } from "./competitionAccess.ts";

const revision = z.number().int().min(1).max(2_000_000_000);
export function automationRecord(
  row: typeof automations.$inferSelect,
): AutomationRecord {
  return {
    programId: row.programId,
    revision: row.revision,
    document: row.document,
    history: row.history,
    enabled: row.enabled,
    approvedRevision: row.approvedRevision,
    approvedProgramRevision: row.approvedProgramRevision,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    approvedBy: row.approvedBy,
    queuedAt: row.queuedAt?.toISOString() ?? null,
    running: !!row.leaseUntil && row.leaseUntil.getTime() > Date.now(),
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastError: row.lastError,
    lastResult: row.lastResult,
  };
}
export async function ownedAutomation(ctx: RequestContext, programId: string) {
  const program = await competition(ctx, programId);
  await db
    .insert(automations)
    .values({ programId, document: defaultAutomationDocument() })
    .onConflictDoNothing();
  const [row] = await db
    .select()
    .from(automations)
    .where(eq(automations.programId, programId))
    .limit(1);
  return { program, row };
}
export async function getCompetitionAutomation(
  ctx: RequestContext,
  programId: string,
) {
  return automationRecord((await ownedAutomation(ctx, programId)).row);
}
export async function saveCompetitionAutomation(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
) {
  const input = z
    .object({ revision, document: automationRecoverySchema })
    .strict()
    .parse(raw);
  const { row } = await ownedAutomation(ctx, programId);
  const [saved] = await db
    .update(automations)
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
        eq(automations.programId, programId),
        eq(automations.revision, input.revision),
      ),
    )
    .returning();
  if (!saved)
    error(
      "This workflow changed in another window. Your device draft is preserved.",
      409,
    );
  return automationRecord(saved);
}
export async function approveCompetitionAutomation(
  ctx: RequestContext,
  programId: string,
  raw: unknown,
) {
  const input = z
    .object({ revision, programRevision: revision, consent: z.literal(true) })
    .strict()
    .parse(raw);
  const { program, row } = await ownedAutomation(ctx, programId);
  const d = automationDocumentSchema.parse(row.document);
  if (!d.autoAssign && d.reminderMode === "off")
    error("Choose an assignment or reminder rule first.");
  if (!d.judgeIds.length)
    error("Choose the judges who may receive these assignments and reminders.");
  const pool = await db
    .select()
    .from(judges)
    .where(and(eq(judges.programId, programId), eq(judges.active, true)));
  if (d.judgeIds.some((id) => !pool.some((j) => j.id === id)))
    error("A selected judge is no longer active. Review your judge pool.", 409);
  const c = program.config;
  if (
    !(
      (c.virtualStartsAt && c.virtualEndsAt) ||
      (c.liveStartsAt && c.liveEndsAt)
    )
  )
    error(
      "Set at least one judging window in Setup before enabling the workflow.",
    );
  const [saved] = await db
    .update(automations)
    .set({
      enabled: true,
      approvedRevision: input.revision,
      approvedProgramRevision: input.programRevision,
      approvedBy: ctx.userId,
      approvedAt: new Date(),
      leaseToken: null,
      leaseUntil: null,
      lastError: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(automations.programId, programId),
        eq(automations.revision, input.revision),
        sql`exists(select 1 from ${programs} where ${programs.id}=${programId} and ${programs.workspaceId}=${ctx.workspaceId} and ${programs.revision}=${input.programRevision})`,
      ),
    )
    .returning();
  if (!saved)
    error(
      "Settings changed before approval. Review the saved plan and approve it again.",
      409,
    );
  return automationRecord(saved);
}
export async function pauseCompetitionAutomation(
  ctx: RequestContext,
  programId: string,
) {
  await competition(ctx, programId);
  await db
    .update(automations)
    .set({
      enabled: false,
      leaseToken: null,
      leaseUntil: null,
      updatedAt: new Date(),
    })
    .where(eq(automations.programId, programId));
  return getCompetitionAutomation(ctx, programId);
}

export interface AutomationAuthority {
  programId: string;
  revision: number;
  programRevision: number;
  leaseToken: string;
}
export function automationWorkspaceActiveSql(): SQL {
  return sql`(${workspaces.subscriptionStatus}='active' or (${workspaces.subscriptionStatus}='beta' and ${workspaces.betaEndsAt}>clock_timestamp()))`;
}
/** Checked again for every external disclosure/write, not just when a job starts. */
export function automationAuthoritySql(a: AutomationAuthority): SQL {
  return sql`exists(select 1 from ${automations} inner join ${programs} on ${programs.id}=${automations.programId} inner join ${workspaces} on ${workspaces.id}=${programs.workspaceId}
    where ${automations.programId}=${a.programId} and ${automations.enabled}=true and ${automations.revision}=${a.revision}
    and ${automations.approvedRevision}=${a.revision} and ${automations.approvedProgramRevision}=${a.programRevision} and ${programs.revision}=${a.programRevision}
    and ${automations.leaseToken}=${a.leaseToken} and ${automations.leaseUntil}>clock_timestamp()
    and ${automationWorkspaceActiveSql()})`;
}
