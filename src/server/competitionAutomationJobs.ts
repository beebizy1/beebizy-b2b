import { randomUUID, createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { QueueClient } from "@vercel/queue";
import {
  automationApproved,
  type AutomationProgramJob,
} from "../data/competitionAutomation.ts";
import type { RequestContext } from "./auth.ts";
import { db } from "./db.ts";
import {
  competitionAutomations as automations,
  competitionPrograms as programs,
  workspaces,
} from "./schema.ts";
import {
  automationRecord,
  ownedAutomation,
  automationWorkspaceActiveSql,
} from "./competitionAutomationStore.ts";
import { error } from "./competitionAccess.ts";

export const competitionAutomationQueue = new QueueClient();
const topic = "competition-automation";
export async function enqueueCompetitionAutomation(job: AutomationProgramJob) {
  const key = createHash("sha256")
    .update(`${job.runId}:${job.programId}:${job.pass}`)
    .digest("hex");
  const queuedAt = new Date();
  await competitionAutomationQueue.send(topic, job, {
    retentionSeconds: 3600,
    idempotencyKey: key,
  });
  await db
    .update(automations)
    .set({ queuedAt })
    .where(
      and(
        eq(automations.programId, job.programId),
        eq(automations.revision, job.revision),
      ),
    );
}
export async function wakeCompetitionAutomation(programId: string) {
  try {
    const [row] = await db
      .select({ automation: automations, programRevision: programs.revision })
      .from(automations)
      .innerJoin(programs, eq(programs.id, automations.programId))
      .where(eq(automations.programId, programId))
      .limit(1);
    if (
      !row ||
      !automationApproved(automationRecord(row.automation), row.programRevision)
    )
      return;
    await enqueueCompetitionAutomation({
      kind: "program",
      programId,
      revision: row.automation.revision,
      programRevision: row.programRevision,
      runId: randomUUID(),
      pass: 0,
    });
  } catch {
    console.warn("[competition-automation] Queueing failed", programId);
    await db
      .update(automations)
      .set({
        lastError:
          "The approved workflow could not queue. The next scheduled check will retry; you can also choose Check now.",
      })
      .where(eq(automations.programId, programId))
      .catch(() => {});
  }
}
export async function queueCompetitionAutomation(
  ctx: RequestContext,
  programId: string,
) {
  const { row, program } = await ownedAutomation(ctx, programId);
  if (!automationApproved(automationRecord(row), program.revision))
    error(
      "Review the saved rules and approve this workflow before running it.",
      409,
    );
  await wakeCompetitionAutomation(programId);
  return automationRecord((await ownedAutomation(ctx, programId)).row);
}
/** One lightweight dispatch tick; each competition runs in its own bounded queue delivery. */
export async function dispatchCompetitionAutomations(
  executionId: string,
  scheduledAt: Date,
) {
  const runId = executionId;
  const rows = await db
    .select({
      programId: automations.programId,
      revision: automations.revision,
      programRevision: programs.revision,
    })
    .from(automations)
    .innerJoin(programs, eq(programs.id, automations.programId))
    .innerJoin(workspaces, eq(workspaces.id, programs.workspaceId))
    .where(
      and(
        eq(automations.enabled, true),
        eq(automations.approvedRevision, automations.revision),
        eq(automations.approvedProgramRevision, programs.revision),
        automationWorkspaceActiveSql(),
        sql`(${automations.leaseUntil} is null or ${automations.leaseUntil}<clock_timestamp())`,
        sql`(${automations.lastRunAt} is null or ${automations.lastRunAt}<${scheduledAt})`,
      ),
    )
    .orderBy(sql`${automations.lastRunAt} asc nulls first`)
    .limit(100);
  for (let i = 0; i < rows.length; i += 5)
    await Promise.all(
      rows.slice(i, i + 5).map((row) =>
        enqueueCompetitionAutomation({
          kind: "program",
          ...row,
          runId,
          pass: 0,
        }),
      ),
    );
  return rows.length;
}
