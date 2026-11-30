import { and, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { CompetitionRound } from "../data/competitions.ts";
import { db } from "./db.ts";
import {
  competitionMessages as messages,
  competitionJudges as judges,
  competitionReviews as reviews,
} from "./schema.ts";
import { sendEmail } from "./notify.ts";
import {
  automationAuthoritySql,
  type AutomationAuthority,
} from "./competitionAutomationStore.ts";

export interface ReminderAuthority extends AutomationAuthority {
  judgeId: string;
  round: CompetitionRound;
  deadline: string;
}
/** An approved reminder gets two bounded automatic attempts; explicit reviewed retries stay possible. */
export async function deliverCompetitionMessage(
  messageId: string,
  authority?: ReminderAuthority,
) {
  const conditions = [
    eq(messages.id, messageId),
    or(
      inArray(messages.status, ["draft", "failed"]),
      and(
        eq(messages.status, "sending"),
        lt(messages.updatedAt, new Date(Date.now() - 300000)),
      ),
    ),
  ];
  if (authority)
    conditions.push(
      automationAuthoritySql(authority),
      eq(messages.programId, authority.programId),
      eq(messages.automationRevision, authority.revision),
      eq(messages.automationProgramRevision, authority.programRevision),
      lt(messages.attemptCount, 2),
      sql`(${messages.firstAttemptAt} is null or ${messages.firstAttemptAt}>now()-interval '20 hours')`,
      sql`clock_timestamp()<${authority.deadline}::timestamptz`,
      sql`exists(select 1 from ${judges} inner join ${reviews} on ${reviews.judgeId}=${judges.id} and ${reviews.programId}=${judges.programId}
      where ${judges.id}=${authority.judgeId} and ${judges.programId}=${authority.programId} and ${judges.active}=true and lower(${judges.email})=lower(${messages.to})
      and ${judges.rounds} ? ${authority.round} and ${reviews.round}=${authority.round} and ${reviews.submittedAt} is null
      and coalesce((${reviews.document}->>'conflict')::boolean,false)=false and not(${judges.conflicts} ? ${reviews.entryId}))`,
      sql`exists(select 1 from competition_automations where program_id=${authority.programId} and document->>'reminderMode'='send')`,
    );
  const [claimed] = await db
    .update(messages)
    .set({
      status: "sending",
      updatedAt: new Date(),
      error: null,
      attemptCount: sql`${messages.attemptCount}+1`,
      firstAttemptAt: sql`coalesce(${messages.firstAttemptAt},now())`,
    })
    .where(and(...conditions))
    .returning();
  if (!claimed) return false;
  const outcome = await sendEmail({
    to: claimed.to,
    subject: claimed.subject,
    text: claimed.text,
    idempotencyKey: `competition-${claimed.id}`,
  });
  await db
    .update(messages)
    .set({
      status: outcome.status === "sent" ? "sent" : "failed",
      error: outcome.status === "sent" ? null : outcome.reason,
      sentAt: outcome.status === "sent" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(messages.id, claimed.id),
        eq(messages.status, "sending"),
        eq(messages.attemptCount, claimed.attemptCount),
      ),
    );
  return outcome.status === "sent";
}
