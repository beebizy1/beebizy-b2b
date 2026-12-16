import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db.ts";
import {
  operatorDrafts,
  competitionPrograms as programs,
  competitionEntries as entries,
  competitionJudges as judges,
} from "./schema.ts";
import { competition, error } from "./competitionAccess.ts";
import { publicCompetition, startCompetitionEntry } from "./competitions.ts";
import type { RequestContext } from "./auth.ts";
import {
  emptyProfile,
  profileChange,
  reviseProfile,
  completeProfile,
  type ProfileRole,
  type ProfileRecord,
  type ProfileHome,
  type JudgeRequest,
} from "../data/pitchProfiles.ts";

type User = { userId: string; email: string };
const profileKey = (role: ProfileRole) => `buzzpitch:profile:${role}`;
const requestPrefix = "buzzpitch:judge-request:";
const requestKey = (programId: string) => requestPrefix + programId;

// The existing per-user JSON store keeps drafts private. Only an explicit request
// copies a submitted profile to the corresponding competition's review queue.
async function profileFor(
  user: User,
  role: ProfileRole,
): Promise<ProfileRecord> {
  const [row] = await db
    .select({ draft: operatorDrafts.draft })
    .from(operatorDrafts)
    .where(
      and(
        eq(operatorDrafts.userId, user.userId),
        eq(operatorDrafts.key, profileKey(role)),
      ),
    );
  if (!row) return emptyProfile();
  return JSON.parse(row.draft.values.record);
}
export async function saveProfile(user: User, role: ProfileRole, raw: unknown) {
  const change = profileChange.parse(raw);
  const current = await profileFor(user, role);
  if (current.revision !== change.revision)
    error(
      "This profile changed on another device. Reload the saved version.",
      409,
    );
  const next = reviseProfile(current, change);
  const draft = {
    revision: next.revision,
    discarded: false,
    values: { record: JSON.stringify(next) },
  };
  const [saved] = await db
    .insert(operatorDrafts)
    .values({ userId: user.userId, key: profileKey(role), draft })
    .onConflictDoUpdate({
      target: [operatorDrafts.userId, operatorDrafts.key],
      set: { draft, updatedAt: new Date() },
      setWhere: sql`(${operatorDrafts.draft}->>'revision')::bigint = ${change.revision}`,
    })
    .returning({ revision: operatorDrafts.updatedAt });
  if (!saved)
    error(
      "This profile changed on another device. Reload the saved version.",
      409,
    );
  return next;
}
export async function profileHome(
  user: User,
  role: ProfileRole,
): Promise<ProfileHome> {
  const profile = await profileFor(user, role);
  const activity =
    role === "startup"
      ? await db
          .select({
            id: entries.id,
            programId: entries.programId,
            title: sql<string>`${programs.config}->>'title'`,
            status: sql<string>`case when ${entries.feedbackReleased} then 'Results available' when ${entries.submittedAt} is not null then 'Submitted' else 'Application draft' end`,
          })
          .from(entries)
          .innerJoin(programs, eq(programs.id, entries.programId))
          .where(eq(entries.email, user.email))
      : await db
          .select({
            id: judges.id,
            programId: judges.programId,
            title: sql<string>`${programs.config}->>'title'`,
            status: sql<string>`'Judge workspace'`,
          })
          .from(judges)
          .innerJoin(programs, eq(programs.id, judges.programId))
          .where(and(eq(judges.email, user.email), eq(judges.active, true)));
  const requests =
    role === "judge"
      ? await db
          .select({
            programId: programs.id,
            title: sql<string>`${programs.config}->>'title'`,
            revoked: sql<boolean>`${judges.active} is false`,
          })
          .from(operatorDrafts)
          .innerJoin(
            programs,
            sql`${operatorDrafts.key} = ${requestPrefix}::text || ${programs.id}`,
          )
          .leftJoin(
            judges,
            and(
              eq(judges.programId, programs.id),
              eq(judges.email, user.email),
            ),
          )
          .where(
            and(
              eq(operatorDrafts.userId, user.userId),
              sql`${operatorDrafts.draft}->'values'->>'email'=${user.email}`,
              sql`${judges.active} is not true`,
            ),
          )
      : [];
  return { profile, email: user.email, activity, requests };
}
export async function joinPitch(user: User, role: ProfileRole, raw: unknown) {
  const { token } = z
    .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
    .strict()
    .parse(raw);
  const program = await publicCompetition(token);
  const home = await profileHome(user, role);
  const profile = home.profile.saved;
  if (!profile) return error("Finish creating your profile first.", 409);
  const existing = home.activity.find((a) => a.programId === program.id);
  if (existing) return { id: existing.id };
  if (role === "startup") {
    const entry = await startCompetitionEntry(
      token,
      { name: profile.name, email: user.email },
      profile.organization,
    );
    return { id: entry.id };
  }
  const [revoked] = await db
    .select({ id: judges.id })
    .from(judges)
    .where(
      and(
        eq(judges.programId, program.id),
        eq(judges.email, user.email),
        eq(judges.active, false),
      ),
    );
  if (revoked) error("Contact the organizer to restore access.", 403);
  const draft = {
    revision: home.profile.revision,
    discarded: false,
    values: { ...profile, email: user.email },
  };
  await db
    .insert(operatorDrafts)
    .values({ userId: user.userId, key: requestKey(program.id), draft })
    .onConflictDoUpdate({
      target: [operatorDrafts.userId, operatorDrafts.key],
      set: { draft, updatedAt: new Date() },
      setWhere: sql`(${operatorDrafts.draft}->>'revision')::bigint <= ${draft.revision}`,
    });
  return { id: null };
}
export async function pendingJudges(
  ctx: RequestContext,
  programId: string,
): Promise<JudgeRequest[]> {
  await competition(ctx, programId);
  const rows = await db
    .select({ draft: operatorDrafts.draft })
    .from(operatorDrafts)
    .where(
      and(
        eq(operatorDrafts.key, requestKey(programId)),
        sql`not exists (select 1 from competition_judges j where j.program_id=${programId} and j.email=${operatorDrafts.draft}->'values'->>'email')`,
      ),
    );
  return rows.map((row) =>
    completeProfile
      .extend({ email: z.string().email() })
      .parse(row.draft.values),
  );
}
