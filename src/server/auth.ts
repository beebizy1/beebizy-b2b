/**
 * Request authorization.
 *
 * Every API call resolves to a Clerk user and then to a workspace that user is a member
 * of. Nothing reads or writes without that pair, and every query is filtered by the
 * resolved `workspaceId` — which is the fix for the thing the in-memory store got wrong:
 * it stamped one hard-coded owner on writes and filtered reads by nothing.
 *
 * The token is verified with Clerk's secret key on the server. It is never trusted from
 * the request body, and the workspace is never taken from a client-supplied parameter —
 * both are derived, because a tenant id that arrives in a payload is a tenant id an
 * attacker can change.
 */

import { createClerkClient, verifyToken } from "@clerk/backend";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  canAccessOperatorFeedbackInbox,
  hasInternalAccess,
  isBeebizyOperator,
  INTERNAL_TEAM_WORKSPACE_ID,
} from "../lib/internalAccess.ts";
import { isPrivateBetaHost } from "../lib/privateBetaHost.ts";
import { db } from "./db.ts";
import { workspaceFitsPlanSeatLimit } from "./entitlements.ts";
import { workspaceInvites, workspaceMembers, workspaces } from "./schema.ts";
import { SOLO_TRIAL_DAYS } from "../data/plans.ts";
import type { WorkspaceAccess, WorkspaceAccessStatus } from "../data/workspaceAccess.ts";
import {
  accountExperienceForEmail,
  canSwitchAccountExperience,
  type AccountExperience,
} from "../data/accountExperience.ts";
import { workspaceMemberInsertSelection } from "./workspaceMemberInsert.ts";
import { VerifiedEmailCache } from "./verifiedEmailCache.ts";
import { verifiedClerkOrganizationId } from "./verifiedOrganization.ts";
import { normalizeWorkspaceProfile, type OrganizationWorkspace } from "../data/workspaceProfile.ts";

export type Role = "owner" | "admin" | "member";

export interface RequestContext {
  userId: string;
  /** Verified primary Clerk email. Never taken from a request payload. */
  email: string | null;
  workspaceId: string;
  role: Role;
  /** Server-derived customer presentation. Never accepted from the request body. */
  experience?: AccountExperience;
  /** Product operators may explicitly preview either customer presentation. */
  canSwitchExperience?: boolean;
  /** Null is a normal workspace seat; otherwise this session may access only this event. */
  eventScopeId?: string | null;
  access?: WorkspaceAccess;
  workspace?: OrganizationWorkspace;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/**
 * A scoped collaborator gets the same event tools as a normal member, but only for the
 * event named on their seat. Returning 404 for another id avoids confirming that an
 * event outside their scope exists.
 */
export function requireEventAccess(context: RequestContext, eventId: string): void {
  if (context.eventScopeId && context.eventScopeId !== eventId) {
    throw new HttpError(404, "That event no longer exists.");
  }
}

/** Workspace-level creation and administration are unavailable to event collaborators. */
export function requireWorkspaceAccess(context: RequestContext): void {
  if (context.eventScopeId) {
    throw new HttpError(403, "This account is limited to its assigned event.");
  }
}

/** Stops cross-workspace feedback reads unless the verified email is on the operator list. */
export function requireBeebizyOperator(email: string | null | undefined): void {
  if (!isBeebizyOperator(email)) {
    throw new HttpError(403, "Only the Beebizy product team can review pilot feedback.");
  }
}

const secretKey = process.env.CLERK_SECRET_KEY;
const clerk = secretKey ? createClerkClient({ secretKey }) : null;
const verifiedEmailCache = new VerifiedEmailCache(5 * 60_000);

/** Verifies the bearer token and the user's primary email before any workspace is resolved. */
export async function requireVerifiedIdentity(request: Request): Promise<{ userId: string; email: string; clerkOrgId: string | null }> {
  if (!secretKey || !clerk) throw new HttpError(500, "CLERK_SECRET_KEY is not configured on the server.");

  if (!isPrivateBetaHost(new URL(request.url).hostname)) {
    throw new HttpError(403, "Please use the Beebizy sign-in link.");
  }
  const header = request.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new HttpError(401, "Missing bearer token.");

  let userId: string;
  let clerkOrgId: string | null = null;
  try {
    const claims = await verifyToken(token, { secretKey });
    if (!claims.sub) throw new HttpError(401, "Token has no subject.");
    userId = claims.sub;
    clerkOrgId = verifiedClerkOrganizationId(claims);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, "Session token is invalid or expired.");
  }

  let primaryEmail: string | null = null;
  try {
    primaryEmail = await verifiedEmailCache.get(userId, async () => {
      const user = await clerk.users.getUser(userId);
      const primary = user.emailAddresses.find((address) => address.id === user.primaryEmailAddressId);
      /*
       * Only a verified address counts. The allowlist is an identity check, and an
       * unverified address is a claim rather than an identity: anyone can type a pilot
       * customer's address at sign-up, and without this that claim alone would pass the
       * check below. Clerk verifies email sign-ups by default, so this is the belt to that
       * braces - it costs nothing and it is the difference between the allowlist being a
       * lock and being a formality.
       */
      return primary?.verification?.status === "verified" ? primary.emailAddress : null;
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("Clerk user lookup failed while verifying the account.", error);
    throw new HttpError(503, `Unable to verify this account: ${detail}`);
  }

  if (!primaryEmail) throw new HttpError(403, "Verify your primary email to continue.");
  return {userId, email: primaryEmail.trim().toLowerCase(), clerkOrgId};
}

// Participant accounts verify identity independently of Studio membership.
async function requireVerifiedUser(request: Request) {
  const {userId, email: primaryEmail, clerkOrgId} = await requireVerifiedIdentity(request);

  /*
   * Three ways in, and the third is the one that is easy to forget: already belonging to
   * a workspace.
   *
   * An invite only counts while it is unclaimed, so checking the allowlist and the invite
   * alone lets an invited colleague through exactly once - the request that claims the
   * invite - and refuses every request after it. They would be a member of the workspace
   * and locked out of it at the same time.
   */
  const approved =
    hasInternalAccess(primaryEmail, process.env.BETA_ACCESS_EMAILS) ||
    // Customer-specific pilot anchors are additive to the secret allowlist. This
    // avoids replacing that secret and accidentally locking out existing pilots.
    accountExperienceForEmail(primaryEmail) === "santa-clara" ||
    (await isWorkspaceMember(userId)) ||
    (await hasPendingInvite(primaryEmail));
  if (!approved) {
    throw new HttpError(403, "This account does not have access to Beebizy Studio. Ask Beebizy for an invitation.");
  }

  return { userId, email: primaryEmail, clerkOrgId };
}

/** Membership is itself proof of approval: someone with authority added this account. */
async function isWorkspaceMember(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId))
    .limit(1);
  return Boolean(row);
}

/** An offered seat is approval, before it is claimed as well as after. */
async function hasPendingInvite(email: string): Promise<boolean> {
  const [invite] = await db
    .select({ id: workspaceInvites.id })
    .from(workspaceInvites)
    .where(and(eq(workspaceInvites.email, email.trim().toLowerCase()), isNull(workspaceInvites.acceptedAt)))
    .limit(1);
  return Boolean(invite);
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
}

/**
 * The workspace a request acts on.
 *
 * An approved user's first request creates a workspace when one does not exist. When
 * Clerk organizations are in play the org id claims the workspace, which lets a team
 * share one.
 */
function accessForWorkspace(workspace: typeof workspaces.$inferSelect): WorkspaceAccess {
  const stored = workspace.subscriptionStatus;
  const status: WorkspaceAccessStatus =
    stored === "beta" && workspace.betaEndsAt.getTime() <= Date.now() ? "expired" : stored;
  return {
    status,
    plan: workspace.subscriptionPlan,
    betaStartedAt: workspace.betaStartedAt.toISOString(),
    betaEndsAt: workspace.betaEndsAt.toISOString(),
    currentPeriodEnd: workspace.subscriptionCurrentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: workspace.subscriptionCancelAtPeriodEnd,
    billingPortalAvailable: Boolean(workspace.stripeCustomerId),
    stripeConnectExempt: workspace.stripeConnectExempt,
  };
}

/**
 * Serializes seat creation with Solo activation and checks the plan from the database,
 * not from a request context that may have been authorized before a webhook ran.
 */
async function addWorkspaceMember(
  workspaceId: string,
  userId: string,
  role: Role,
  seatAlreadyReserved = false,
  eventScopeId: string | null = null,
  email: string | null = null,
): Promise<boolean> {
  const entitlementLock = db
    .select({ locked: sql<number>`pg_advisory_xact_lock(hashtext(${workspaceId}))` })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  const memberInsert = db
    .insert(workspaceMembers)
    .select(
      db
        .select(workspaceMemberInsertSelection(userId, role, eventScopeId, email))
        .from(workspaces)
        .where(
          and(
            eq(workspaces.id, workspaceId),
            isNull(workspaces.stripeCheckoutSessionId),
            // The seat ceiling of whatever plan the workspace is on, not Solo's alone.
            workspaceFitsPlanSeatLimit(workspaceId, seatAlreadyReserved ? 0 : 1),
          ),
        ),
    )
    .onConflictDoNothing()
    .returning({ userId: workspaceMembers.userId });

  const [, inserted] = await db.batch([entitlementLock, memberInsert]);
  if (inserted.length > 0) return true;
  const [existing] = await db
    .select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)))
    .limit(1);
  return Boolean(existing);
}

async function resolveWorkspace(
  userId: string,
  clerkOrgId: string | null,
  email: string | null,
  selectedWorkspaceId: string | null = null,
): Promise<{ workspaceId: string; role: Role; eventScopeId: string | null; access: WorkspaceAccess }> {
  /*
   * An unclaimed invite is claimed before organization membership or an existing seat.
   * The invite carries the narrowest deliberate access decision, including an optional
   * single-event scope. Letting a Clerk organization run first would silently replace
   * that restriction with a workspace-wide membership.
   */
  if (email) {
    const [invite] = await db
      .select()
      .from(workspaceInvites)
      .where(and(eq(workspaceInvites.email, email.trim().toLowerCase()), isNull(workspaceInvites.acceptedAt), ...(selectedWorkspaceId ? [eq(workspaceInvites.workspaceId, selectedWorkspaceId)] : [])))
      .limit(1);
    if (invite) {
      const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, invite.workspaceId)).limit(1);
      if (workspace) {
        if (!(await addWorkspaceMember(invite.workspaceId, userId, invite.role, true, invite.eventScopeId, email))) {
          throw new HttpError(403, "This workspace's Solo plan does not include another user.");
        }
        await db
          .update(workspaceInvites)
          .set({ acceptedAt: new Date(), acceptedUserId: userId })
          .where(eq(workspaceInvites.id, invite.id));
        return {
          workspaceId: invite.workspaceId,
          role: invite.role,
          eventScopeId: invite.eventScopeId,
          access: accessForWorkspace(workspace),
        };
      }
    }
  }

  if (selectedWorkspaceId) {
    const [selected] = await db.select({ member: workspaceMembers, workspace: workspaces })
      .from(workspaceMembers).innerJoin(workspaces, eq(workspaceMembers.workspaceId, workspaces.id))
      .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.workspaceId, selectedWorkspaceId))).limit(1);
    if (!selected) throw new HttpError(403, "You do not have access to this organization. Sign in with the email your organization invited.");
    return { workspaceId: selected.workspace.id, role: selected.member.role, eventScopeId: selected.member.eventScopeId, access: accessForWorkspace(selected.workspace) };
  }

  if (clerkOrgId) {
    const [existing] = await db.select().from(workspaces).where(eq(workspaces.clerkOrgId, clerkOrgId)).limit(1);
    if (existing) {
      const [membership] = await db
        .select()
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, existing.id), eq(workspaceMembers.userId, userId)))
        .limit(1);
      // Being in the Clerk org is the source of truth; mirror it into membership once.
      if (!membership) {
        if (!(await addWorkspaceMember(existing.id, userId, "member", false, null, email))) {
          throw new HttpError(403, "This workspace's Solo plan does not include another user.");
        }
        return { workspaceId: existing.id, role: "member", eventScopeId: null, access: accessForWorkspace(existing) };
      }
      return {
        workspaceId: existing.id,
        role: membership.role,
        eventScopeId: membership.eventScopeId,
        access: accessForWorkspace(existing),
      };
    }
  }

  const [membership] = await db
    .select()
    .from(workspaceMembers)
    .where(eq(workspaceMembers.userId, userId))
    // Most recently joined wins. Someone can hold their own workspace and later be
    // invited into a team's; without an order the tie is arbitrary and they flip between
    // the two on consecutive requests.
    .orderBy(...(isBeebizyOperator(email) ? [sql`case when ${workspaceMembers.workspaceId} = ${INTERNAL_TEAM_WORKSPACE_ID} then 0 else 1 end`] : []), desc(workspaceMembers.createdAt))
    .limit(1);
  if (membership) {
    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, membership.workspaceId)).limit(1);
    if (!workspace) throw new HttpError(403, "Your workspace is no longer available.");
    return {
      workspaceId: membership.workspaceId,
      role: membership.role,
      eventScopeId: membership.eventScopeId,
      access: accessForWorkspace(workspace),
    };
  }

  const workspaceId = newId("ws");
  /*
   * Three kinds of new workspace, and the first one is the reason this is not a boolean.
   *
   * Beebizy staff are not customers of Beebizy. A beta expires, so leaving them on one
   * meant the founder and the CTO would eventually be shown a card form for the product
   * they are building. They get the full plan outright, with no subscription behind it
   * and nothing to renew.
   *
   * A pilot customer keeps the three free months they were promised and is asked to
   * choose a plan when that ends. Every public signup stays locked until card-backed
   * Solo Checkout completes.
   */
  const staff = isBeebizyOperator(email);
  const pilot = hasInternalAccess(email, process.env.BETA_ACCESS_EMAILS);
  const [workspace] = await db
    .insert(workspaces)
    .values({
      id: workspaceId,
      name: "My workspace",
      clerkOrgId,
      subscriptionStatus: staff ? "active" : pilot ? "beta" : "pending",
      subscriptionPlan: staff ? "enterprise" : null,
      eventQuotaExempt: staff,
    })
    .returning();
  await db.insert(workspaceMembers).values({ workspaceId, userId, email, role: "owner" });
  if (!workspace) throw new HttpError(500, "The workspace could not be created.");
  return { workspaceId, role: "owner", eventScopeId: null, access: accessForWorkspace(workspace) };
}

export async function authorize(request: Request): Promise<RequestContext> {
  if (!isPrivateBetaHost(new URL(request.url).hostname)) {
    throw new HttpError(403, "Beebizy Studio beta access is available only at the private preview link.");
  }

  const { userId, email, clerkOrgId } = await requireVerifiedUser(request);
  const url = new URL(request.url);
  const route = url.searchParams.get("__path") ?? url.pathname.replace(/^\/api\/?/, "");
  const selectedWorkspaceId = route === "workspaces" || route.startsWith("admin/") ? null : request.headers.get("x-beebizy-workspace-id")?.trim() || null;
  const { workspaceId, role, eventScopeId, access } = await resolveWorkspace(
    userId,
    clerkOrgId,
    email,
    selectedWorkspaceId,
  );

  const operatorFeedbackInbox = canAccessOperatorFeedbackInbox(route, email);
  const billingRecoveryRoute = route === "billing/checkout" || route === "billing/portal" || route === "workspaces";
  if (access.status === "active" && !access.plan && route !== "me" && !billingRecoveryRoute && !operatorFeedbackInbox) {
    throw new HttpError(402, "Your workspace plan is not assigned yet. Ask Beebizy support to finish activation.");
  }
  if (
    access.status !== "beta" &&
    access.status !== "active" &&
    route !== "me" &&
    !billingRecoveryRoute &&
    !operatorFeedbackInbox
  ) {
    const message = access.status === "pending"
      ? `Add a card and start your ${SOLO_TRIAL_DAYS}-day Solo trial to continue.`
      : access.status === "past_due"
        ? "Your Beebizy Studio payment is past due. Update the subscription to continue."
        : access.status === "cancelled"
          ? "Your Beebizy Studio subscription is cancelled. Reactivate it to continue."
          : "Your three-month Beebizy Studio beta has ended. Activate a subscription to continue.";
    throw new HttpError(402, message);
  }

  const [workspace] = await db.select({ name: workspaces.name, profile: workspaces.productProfile, revision: workspaces.profileRevision, updatedAt: workspaces.updatedAt }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!workspace) throw new HttpError(403, "Your organization is no longer available.");
  const profile = normalizeWorkspaceProfile(workspace.profile, accountExperienceForEmail(email));
  return {
    userId,
    email,
    workspaceId,
    role,
    eventScopeId,
    access,
    experience: profile.experience,
    canSwitchExperience: canSwitchAccountExperience(email),
    workspace: { id: workspaceId, name: workspace.name, profile, revision: workspace.revision, updatedAt: workspace.updatedAt?.toISOString() ?? "", signInPath: `/organization/${encodeURIComponent(workspaceId)}` },
  };
}

/** Writes are closed to `member` on the destructive operations. */
/**
 * Names and emails for a set of user ids, in one call to the identity provider.
 *
 * Membership lives in our database and identity lives in Clerk, so a team list has to
 * join the two. A lookup failure degrades to ids rather than failing the page — knowing
 * someone is an admin is more useful than an error, even without their name.
 */
export async function lookupUsers(
  userIds: string[],
): Promise<Map<string, { name: string | null; email: string | null }>> {
  const directory = new Map<string, { name: string | null; email: string | null }>();
  if (!clerk || userIds.length === 0) return directory;

  try {
    const { data } = await clerk.users.getUserList({ userId: userIds, limit: userIds.length });
    for (const user of data) {
      const email =
        user.emailAddresses.find((address) => address.id === user.primaryEmailAddressId)?.emailAddress ?? null;
      const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || null;
      directory.set(user.id, { name, email });
    }
  } catch (error) {
    console.warn("MEMBER_DIRECTORY_LOOKUP_FAILED", error instanceof Error ? error.message : String(error));
  }
  return directory;
}

/** Finds an existing verified Clerk account so an invitation can grant access immediately. */
export async function lookupUserByEmail(
  rawEmail: string,
): Promise<{ userId: string; name: string | null; email: string } | null> {
  if (!clerk) return null;
  const email = rawEmail.trim().toLowerCase();
  try {
    const { data } = await clerk.users.getUserList({ emailAddress: [email], limit: 10 });
    for (const user of data) {
      const primary = user.emailAddresses.find((address) => address.id === user.primaryEmailAddressId);
      if (primary?.emailAddress.toLowerCase() !== email || primary.verification?.status !== "verified") continue;
      return {
        userId: user.id,
        name: [user.firstName, user.lastName].filter(Boolean).join(" ") || null,
        email,
      };
    }
  } catch (error) {
    console.warn("MEMBER_EMAIL_LOOKUP_FAILED", email, error instanceof Error ? error.message : String(error));
  }
  return null;
}

/**
 * Emails an invitation, using the identity provider that already sends this workspace's
 * sign-in codes.
 *
 * No separate email service is involved on purpose: Clerk owns the sign-in flow, so it is
 * the one thing that can send a link which actually signs the person in. `ignoreExisting`
 * covers the case where they already have an account — they do not need a sign-up link,
 * and failing the invite over that would be perverse.
 *
 * Returns whether the mail went. The invite itself does not depend on it: access is
 * granted by the row in our database, and someone who never got the email can still sign
 * in normally. The caller says which happened rather than claiming an email was sent.
 */
export async function sendInvitationEmail(email: string, redirectUrl: string): Promise<boolean> {
  if (!clerk) return false;
  try {
    await clerk.invitations.createInvitation({
      emailAddress: email,
      redirectUrl,
      ignoreExisting: true,
      notify: true,
    });
    return true;
  } catch (error) {
    console.warn("INVITE_EMAIL_NOT_SENT", email, error instanceof Error ? error.message : String(error));
    return false;
  }
}

/** Best effort: an unsent revocation must not stop the seat being taken back. */
export async function revokeInvitationEmail(email: string): Promise<void> {
  if (!clerk) return;
  try {
    const { data } = await clerk.invitations.getInvitationList({ query: email, status: "pending" });
    for (const invitation of data) {
      if (invitation.emailAddress.toLowerCase() === email) await clerk.invitations.revokeInvitation(invitation.id);
    }
  } catch (error) {
    console.warn("INVITE_REVOKE_FAILED", email, error instanceof Error ? error.message : String(error));
  }
}

export function requireRole(context: RequestContext, allowed: Role[]): void {
  if (!allowed.includes(context.role)) {
    throw new HttpError(403, `Your role (${context.role}) can't perform that action.`);
  }
}

export { newId };
