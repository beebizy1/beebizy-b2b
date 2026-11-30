import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  planCompetitionAutomation,
  automationProgramJobSchema,
  automationScheduleTickSchema,
  type AutomationProgramJob,
  type AutomationResult,
} from "../data/competitionAutomation.ts";
import { db } from "./db.ts";
import {
  competitionAutomations as automations,
  competitionPrograms as programs,
  competitionMessages as messages,
  workspaces,
} from "./schema.ts";
import { assignCompetitionReview } from "./competitions.ts";
import { getCompetition } from "./competitionWorkspace.ts";
import { deliverCompetitionMessage } from "./competitionDelivery.ts";
import {
  automationAuthoritySql,
  automationWorkspaceActiveSql,
  type AutomationAuthority,
} from "./competitionAutomationStore.ts";
import {
  dispatchCompetitionAutomations,
  enqueueCompetitionAutomation,
} from "./competitionAutomationJobs.ts";

/** Each competition has one fenced lease; duplicate queue deliveries cannot share it. */
export async function runCompetitionAutomationJob(job: AutomationProgramJob) {
  const leaseToken = randomUUID();
  const [row] = await db
    .update(automations)
    .set({ leaseToken, leaseUntil: new Date(Date.now() + 240000) })
    .where(
      and(
        eq(automations.programId, job.programId),
        eq(automations.enabled, true),
        eq(automations.revision, job.revision),
        eq(automations.approvedRevision, job.revision),
        eq(automations.approvedProgramRevision, job.programRevision),
        sql`(${automations.leaseUntil} is null or ${automations.leaseUntil}<clock_timestamp())`,
        sql`exists(select 1 from ${programs} inner join ${workspaces} on ${workspaces.id}=${programs.workspaceId} where ${programs.id}=${job.programId} and ${programs.revision}=${job.programRevision} and ${automationWorkspaceActiveSql()})`,
      ),
    )
    .returning();
  if (!row) return { more: false, claimed: false };
  const authority: AutomationAuthority = {
    programId: job.programId,
    revision: job.revision,
    programRevision: job.programRevision,
    leaseToken,
  };
  const result: AutomationResult = {
    assignments: 0,
    drafts: 0,
    sent: 0,
    attention: [],
  };
  let lastError: string | null = null,
    more = false;
  try {
    const [p] = await db
      .select({ workspaceId: programs.workspaceId })
      .from(programs)
      .where(eq(programs.id, job.programId))
      .limit(1);
    const ctx = {
      userId: "competition-automation",
      email: null,
      workspaceId: p.workspaceId,
      role: "owner" as const,
    };
    let snapshot = await getCompetition(ctx, job.programId, {
      workspaceOnly: true,
    });
    const plan = planCompetitionAutomation(snapshot, row.document);
    for (const assignment of plan.assignments) {
      await assignCompetitionReview(ctx, job.programId, assignment, authority);
      result.assignments++;
    }
    snapshot = await getCompetition(ctx, job.programId, {
      workspaceOnly: true,
    });
    const next = planCompetitionAutomation(snapshot, row.document);
    result.attention = next.attention;
    more = next.assignments.length > 0;
    if (next.reminders.length) {
      // Insertion itself is fenced, so pause/settings edits cannot prepare stale messages.
      const values = sql.join(
        next.reminders.map(
          (m) =>
            sql`(${m.id},${job.programId},${m.to},${m.subject},${m.text},${job.revision}::integer,${job.programRevision}::integer)`,
        ),
        sql`, `,
      );
      const inserted = await db.execute<{
        id: string;
      }>(sql`with approved as (select 1 where ${automationAuthoritySql(authority)}), candidates(id,program_id,recipient,subject,body,automation_revision,automation_program_revision) as (values ${values})
        insert into competition_messages(id,program_id,recipient,subject,body,automation_revision,automation_program_revision)
        select candidates.* from candidates cross join approved on conflict do nothing returning id`);
      result.drafts = inserted.rows.length;
      const ids = next.reminders.map((m) => m.id);
      const stored = await db
        .select()
        .from(messages)
        .where(
          and(eq(messages.programId, job.programId), inArray(messages.id, ids)),
        );
      const stale = stored.filter(
        (m) =>
          m.status !== "sent" &&
          (m.automationRevision !== job.revision ||
            m.automationProgramRevision !== job.programRevision),
      );
      if (stale.length)
        result.attention.push(
          `${stale.length} earlier reminder draft${stale.length === 1 ? " needs" : "s need"} review in Messages after settings changed.`,
        );
      if (row.document.reminderMode === "send") {
        const candidates = stored
          .filter(
            (m) =>
              m.automationRevision === job.revision &&
              m.automationProgramRevision === job.programRevision &&
              m.attemptCount < 2 &&
              (["draft", "failed"].includes(m.status) ||
                (m.status === "sending" &&
                  m.updatedAt.getTime() < Date.now() - 300000)),
          )
          .sort((a, b) => a.attemptCount - b.attemptCount)
          .slice(0, 50);
        for (let i = 0; i < candidates.length; i += 2) {
          const delivered = await Promise.all(
            candidates.slice(i, i + 2).map((m) => {
              const reminder = next.reminders.find((r) => r.id === m.id)!;
              return deliverCompetitionMessage(m.id, {
                ...authority,
                judgeId: reminder.judgeId,
                round: reminder.round,
                deadline: reminder.deadline,
              });
            }),
          );
          result.sent += delivered.filter(Boolean).length;
          if (i + 2 < candidates.length)
            await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        const remaining = await db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.programId, job.programId),
              inArray(messages.id, ids),
            ),
          );
        more ||= remaining.some(
          (m) =>
            m.status === "draft" &&
            m.attemptCount === 0 &&
            m.automationRevision === job.revision &&
            m.automationProgramRevision === job.programRevision,
        );
        const failed = remaining.filter((m) => m.status === "failed");
        if (failed.length) {
          lastError = `${failed.length} reminder${failed.length === 1 ? " could" : "s could"} not reach the email service. After two automatic attempts, review delivery in Messages.`;
          result.attention.push(lastError);
        }
        if (
          remaining.some((m) => m.status === "sending" && m.attemptCount >= 2)
        )
          result.attention.push(
            "An earlier delivery was not confirmed. Review its status in Messages before another attempt.",
          );
      }
    }
    if (more && job.pass >= 50) {
      result.attention.push(
        "This large batch will continue on the next scheduled check.",
      );
      more = false;
    }
  } catch (error) {
    const cause =
      error && typeof error === "object" && "cause" in error
        ? error.cause
        : null;
    const code =
      cause && typeof cause === "object" && "code" in cause
        ? String(cause.code)
        : "unknown";
    console.error("[competition-automation] Check failed", {
      programId: job.programId,
      code,
    });
    lastError =
      error instanceof Error && "status" in error
        ? error.message
        : "This workflow check could not finish. Your saved rules and completed work are preserved; choose Check now to retry.";
    result.attention.push(lastError);
  } finally {
    await db
      .update(automations)
      .set({
        leaseToken: null,
        leaseUntil: null,
        lastRunAt: new Date(),
        lastError,
        lastResult: {
          ...result,
          attention: [...new Set(result.attention)].slice(0, 8),
        },
      })
      .where(
        and(
          eq(automations.programId, job.programId),
          eq(automations.leaseToken, leaseToken),
        ),
      );
  }
  return { more, claimed: true };
}

/** Only private schedule metadata or the app's validated program job is accepted. */
export async function handleCompetitionAutomation(raw: unknown) {
  const job = automationProgramJobSchema.safeParse(raw);
  if (job.success) {
    const result = await runCompetitionAutomationJob(job.data);
    if (result.more)
      await enqueueCompetitionAutomation({
        ...job.data,
        pass: job.data.pass + 1,
      });
    return;
  }
  const tick = automationScheduleTickSchema.parse(raw);
  const scheduledAt = new Date(tick.scheduledAt);
  if (
    Date.now() - scheduledAt.getTime() > 30 * 60000 ||
    scheduledAt.getTime() > Date.now() + 5 * 60000
  )
    return;
  await dispatchCompetitionAutomations(tick.executionId, scheduledAt);
}
