/**
 * Server-side data access.
 *
 * Every customer-facing function takes a `RequestContext` and filters by its
 * `workspaceId`. The one cross-workspace query is the pilot-feedback inbox, which checks
 * the caller against the three-person Beebizy operator list before reading anything.
 *
 * Three things the relational model does that the document model could not, and which
 * this file exists to use:
 *   - joins, so `locationRecord` and `vendor` are read rather than denormalized and
 *     kept in sync by hand;
 *   - `SUM`/`COUNT` in the database, so portfolio analytics is one round trip instead of
 *     one query per event;
 *   - transactions and unique constraints, so overselling a ticket allocation is
 *     prevented by the database rather than by a check that a concurrent request can
 *     race past.
 */

import { canManageClientPricing } from "./vendorPricing.ts";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "./db.ts";
import { workspaceFitsPlanSeatLimit } from "./entitlements.ts";
import * as s from "./schema.ts";
import {
  HttpError,
  lookupUserByEmail,
  lookupUsers,
  newId,
  requireBeebizyOperator,
  requireEventAccess,
  requireRole,
  requireWorkspaceAccess,
  revokeInvitationEmail,
  sendInvitationEmail,
  type RequestContext,
} from "./auth.ts";
import * as map from "./mappers.ts";
import { parseDate, parseOptionalDate } from "./mappers.ts";
import type {
  Canvas,
  CanvasCard,
  CustomReportRow,
  Event,
  Deposit,
  VendorPaymentPlan,
  AssignmentSummaryResult,
  EventHealth,
  EventHistoryChange,
  EventHistoryEntry,
  FeedbackInboxItem,
  Floorplan,
  FloorplanDraft,
  Location,
  OpenTask,
  PortfolioSummary,
  ProductFeedback,
  ProductFeedbackDraft,
  Registration,
  RegistrationWithGuest,
  TemplateContents,
  TicketTypeWithEvent,
  UserSettings,
  Vendor,
  HistoryResource,
  CheckInStation,
  ChecklistItem,
  InviteResult,
  MemberRoleChangeResult,
  ImportedSpreadsheetField,
  RunOfShowItem,
  VolunteerShift,
  WalkInRegistrationDraft,
  WorkspaceMember,
  TeamUpdate,
  PublicAssignmentPayload,
  PublicCheckInGuest,
  PublicCheckInStationPayload,
  PublicAttendanceDashboardPayload,
  PublicFloorplanPayload,
  PublicRegistrationDraft,
  PublicRegistrationResult,
  PublicVolunteerSignupDraft,
  PublicRfpPayload,
  PublicVendorConversation,
  AuctionDonor,
  AuctionBidder,
  AuctionBid,
  AuctionPageSettings,
  PublicAuctionPayload,
  PublicAuctionItem,
  PublicAuctionBidResult,
  PublicAuctionDonorPayload,
  Rfp,
  RfpWithResponses,
} from "../data/entities.ts";

import { DEPOSIT_STATUSES, REGISTRATION_STATUSES, RFP_EVENT_TYPES, RFP_RESPONSE_STATUSES, RFP_STATUSES, RFP_TARGET_TYPES, TEAM_UPDATE_KINDS, VOLUNTEER_STATUSES, WORKSPACE_ROLES } from "../data/entities.ts";
import { effectivePlan, PLAN_NAMES, PLAN_SEAT_LIMITS, SOLO_LIMITS } from "../data/plans.ts";
import { workspaceInviteInsertSelection } from "./workspaceMemberInsert.ts";
import { feedbackDraftSchema, feedbackValidationMessage } from "../data/feedback.ts";
import { buildAttention, computeEventHealth, computePortfolio } from "../data/derive.ts";
import { describeHistoryChange } from "../data/history.ts";
import { daysBetweenInZone, isValidTimeZone } from "../lib/datetime.ts";
import { parseFloorplanDraft, readStoredFloorplan, writeStoredFloorplan } from "../data/floorplan.ts";
import { teamUpdateFromHistory, teamUpdateKind } from "../data/teamUpdates.ts";
import { volunteerCompletionTransition, type AssignmentCompletionAction } from "../data/assignmentCompletion.ts";
import { timeAfterMinutes } from "../data/assignmentCalendar.ts";
import { rfpDraftSchema, rfpSpaceRequirementSchema, validHotelRfp, validRfpBudget } from "../data/rfp.ts";
import {
  notifyAssignmentSummary,
  notifyFeedbackSubmission,
  notifyRegistrationConfirmation,
  notifyRfpInvitation,
  notifyTeamUpdate,
  notifyVendorMessage,
  notifyVolunteerAssignment,
  notifyWorkAssignment,
  notifyAuctionOutbid,
  notifyAuctionDonorThankYou,
  notifyCombinedFundraisingReceipt,
} from "./notify.ts";
import { queueAuctionOutbidNotification } from "./auctionOutbidNotifications.ts";
import { deliverMemberRoleNotification } from "./memberRoleNotifications.ts";
import { PRIVATE_BETA_ORIGIN } from "../lib/privateBetaHost.ts";
import { invitationAcceptanceUrl } from "../lib/invitation.ts";
import { volunteerCoverage } from "../data/santaClara.ts";
import { DEFAULT_REGISTRATION_PAGE, normalizeRegistrationPage, normalizeRegistrationPagePatch } from "../data/registrationPage.ts";
import { preparePublicRsvpParty } from "../data/publicRsvpParty.ts";
import { publicRsvpPartyQueries } from "./publicRsvpStore.ts";
import { DEFAULT_EVENT_NAVIGATION, normalizeEventNavigation } from "../data/eventNavigation.ts";
import { assignmentDeliveryEmail, assignmentSummaryCounts } from "../data/assignmentSummary.ts";
import { parseAccountExperience, type AccountExperience } from "../data/accountExperience.ts";
import { lastNameSearchValue, parseAlphabeticalLane } from "../data/checkInLanes.ts";
import { buildUniqueAttendanceReport, normalizeAttendeeName, type UniqueAttendeeRecord } from "../data/attendanceReport.ts";
import { normalizeAuctionPageSettings } from "../data/auctionSettings.ts";
import { auctionCatalogReadiness } from "../data/commerce.ts";
import { bidIncrementCents } from "../data/fundraising.ts";
import { allocateAuctionBidder } from "./auctionBidderAllocation.ts";
import { errorMessages } from "./errorMessage.ts";
import { roleChangeOwnerGuard, roleRemovalOwnerGuard } from "./workspaceMemberRoleGuards.ts";
import { validRunOfShowOrder } from "../data/runOfShowOrder.ts";

/**
 * Where a notification should send someone. Configurable because the private-beta origin
 * is a stopgap: an email is the one place a stale URL is permanent, since it outlives the
 * deployment that sent it.
 */
function appOrigin(): string {
  return process.env.APP_ORIGIN ?? PRIVATE_BETA_ORIGIN;
}
import { selectSimilarPastEvents, type PastEventPlanningRecord } from "../data/planner.ts";

type Body = Record<string, unknown>;

const runOfShowOrderColumns = () => [
  asc(s.runOfShowItems.dayNumber),
  asc(s.runOfShowItems.sortOrder),
  asc(s.runOfShowItems.startTime),
] as const;

function isQuotaConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  return ["23505", "23514"].includes(String(candidate.code)) || String(candidate.message ?? "").includes("event_quota_slots");
}

/**
 * Pilot workspaces are not metered against the Solo event limit.
 *
 * They joined before Beebizy published plans and several hold more events in a year than
 * Solo includes, so the limit is applied from the day a workspace signs up rather than
 * backwards over work that already exists.
 */
async function isEventQuotaExempt(workspaceId: string): Promise<boolean> {
  const [row] = await db
    .select({ exempt: s.workspaces.eventQuotaExempt })
    .from(s.workspaces)
    .where(eq(s.workspaces.id, workspaceId))
    .limit(1);
  return Boolean(row?.exempt);
}

function nextEventQuotaSlot(workspaceId: string, calendarYear: number) {
  return sql<number>`coalesce((
    select min(slots.candidate)
    from generate_series(1, ${SOLO_LIMITS.eventsPerYear}) as slots(candidate)
    where not exists (
      select 1
      from ${s.eventQuotaSlots} as existing
      where existing.workspace_id = ${workspaceId}
        and existing.calendar_year = ${calendarYear}
        and existing.slot = slots.candidate
    )
  ), 1)::integer`;
}

const str = (body: Body, key: string, fallback?: string): string => {
  const value = body[key];
  if (typeof value === "string" && value.trim() !== "") return value;
  if (fallback !== undefined) return fallback;
  throw new HttpError(400, `${key} is required.`);
};
const optStr = (body: Body, key: string): string | null => {
  const value = body[key];
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new HttpError(400, `${key} must be a string.`);
  return value;
};
const optInt = (body: Body, key: string): number | null => {
  const value = body[key];
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value));
  if (!Number.isSafeInteger(parsed)) throw new HttpError(400, `${key} must be an integer.`);
  return parsed;
};
const optNonnegativeInt = (body: Body, key: string): number | null => {
  const value = optInt(body, key);
  if (value !== null && value < 0) throw new HttpError(400, `${key} cannot be negative.`);
  return value;
};
const positiveInt = (body: Body, key: string, fallback = 1): number => {
  const value = optInt(body, key) ?? fallback;
  if (value < 1) throw new HttpError(400, `${key} must be at least 1.`);
  return value;
};
const optBool = (body: Body, key: string): boolean | undefined =>
  body[key] === undefined ? undefined : Boolean(body[key]);
const optLocalTime = (body: Body, key: string): string | null => {
  const value = optStr(body, key);
  if (value !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new HttpError(400, `${key} must use HH:mm.`);
  }
  return value;
};
const rfpSpaces = (body: Body) => {
  const parsed = rfpSpaceRequirementSchema.array().max(50).safeParse(body.spaceRequirements ?? []);
  if (!parsed.success) throw new HttpError(400, "Check every function space date, time, capacity and description.");
  return parsed.data;
};

/** Only assigns keys the client actually sent, so a patch never blanks a field. */
function patchFrom<T extends object>(body: Body, spec: Record<string, (body: Body) => unknown>): T {
  const patch: Record<string, unknown> = {};
  for (const [key, read] of Object.entries(spec)) {
    if (key in body) patch[key] = read(body);
  }
  return patch as T;
}

function historyValues(
  ctx: RequestContext,
  input: EventHistoryChange,
) {
  return {
    id: newId("hist"),
    workspaceId: ctx.workspaceId,
    actorId: ctx.userId,
    summary: describeHistoryChange(input),
    ...input,
  };
}

/**
 * Whether a failed write was rejected by this named database constraint.
 *
 * The name is not in the error's message. Drizzle reports "Failed query: insert into
 * ..." and hangs the driver's error off `cause`, where Postgres puts the SQLSTATE and the
 * constraint. Matching on the message alone therefore never matched, and a duplicate
 * email came back to the user as a 500 with the raw SQL in it.
 */
function isConstraintViolation(error: unknown, constraint: string): boolean {
  for (let current: unknown = error, depth = 0; current != null && depth < 5; depth += 1) {
    const candidate = current as { code?: string; constraint?: string; message?: string; cause?: unknown };
    if (candidate.constraint === constraint) return true;
    if (typeof candidate.message === "string" && candidate.message.includes(constraint)) return true;
    current = candidate.cause;
  }
  return false;
}

async function requireOwnedEvent(ctx: RequestContext, eventId: string): Promise<void> {
  requireEventAccess(ctx, eventId);
  const conditions = [eq(s.events.id, eventId), eq(s.events.workspaceId, ctx.workspaceId)];
  // Membership and optional event scope are the boundary. A presentation profile
  // cannot hide authorized records, including updates from workspace-bound workers.
  const [row] = await db
    .select({ id: s.events.id })
    .from(s.events)
    .where(and(...conditions))
    .limit(1);
  if (!row) throw new HttpError(404, "That event no longer exists.");
}

function requestedExperience(ctx: RequestContext, value: unknown): AccountExperience {
  if (!ctx.canSwitchExperience) return ctx.experience ?? "standard";
  if (typeof value !== "string") return ctx.experience ?? "standard";
  return parseAccountExperience(value) ?? (ctx.experience ?? "standard");
}

/* --------------------------------------------------------------- events */

/** Registration counts for a set of events, in one grouped query. */
async function registrationCounts(eventIds: string[]): Promise<Map<string, number>> {
  if (eventIds.length === 0) return new Map();
  const rows = await db
    .select({
      eventId: s.registrations.eventId,
      total: sql<number>`coalesce(sum(${s.registrations.quantity}), 0)`,
    })
    .from(s.registrations)
    .where(and(inArray(s.registrations.eventId, eventIds), sql`${s.registrations.status} <> 'cancelled'`))
    .groupBy(s.registrations.eventId);
  return new Map(rows.map((row) => [row.eventId, Number(row.total)]));
}

export const events = {
  async list(ctx: RequestContext, filter: { experience?: string; status?: string; category?: string; locationId?: string; search?: string } = {}): Promise<Event[]> {
    const conditions = [eq(s.events.workspaceId, ctx.workspaceId)];
    if (ctx.eventScopeId) conditions.push(eq(s.events.id, ctx.eventScopeId));
    if (filter.status === "published") {
      conditions.push(or(eq(s.events.status, "published"), and(eq(s.events.status, "draft"), isNotNull(s.events.shareToken)))!);
    } else if (filter.status === "draft") {
      conditions.push(eq(s.events.status, "draft"), isNull(s.events.shareToken));
    } else if (filter.status) conditions.push(eq(s.events.status, filter.status as Event["status"]));
    if (filter.category) conditions.push(eq(s.events.category, filter.category));
    if (filter.locationId) conditions.push(eq(s.events.locationId, filter.locationId));
    if (filter.search) {
      const needle = `%${filter.search.trim()}%`;
      conditions.push(
        or(
          sql`${s.events.title} ILIKE ${needle}`,
          sql`${s.events.category} ILIKE ${needle}`,
          sql`coalesce(${s.events.venue}, '') ILIKE ${needle}`,
          sql`coalesce(${s.locations.name}, '') ILIKE ${needle}`,
        )!,
      );
    }

    // The join is the point: no denormalized venue snapshot to keep in step.
    const rows = await db
      .select({ event: s.events, location: s.locations })
      .from(s.events)
      .leftJoin(s.locations, eq(s.events.locationId, s.locations.id))
      .where(and(...conditions))
      .orderBy(desc(s.events.startsAt));

    const counts = await registrationCounts(rows.map((row) => row.event.id));
    return rows.map((row) =>
      map.toEvent(row.event, { location: row.location, registrationCount: counts.get(row.event.id) ?? 0 }),
    );
  },

  async get(ctx: RequestContext, id: string): Promise<Event | null> {
    requireEventAccess(ctx, id);
    const conditions = [eq(s.events.id, id), eq(s.events.workspaceId, ctx.workspaceId)];
    const [row] = await db
      .select({ event: s.events, location: s.locations })
      .from(s.events)
      .leftJoin(s.locations, eq(s.events.locationId, s.locations.id))
      .where(and(...conditions))
      .limit(1);
    if (!row) return null;
    const counts = await registrationCounts([id]);
    return map.toEvent(row.event, { location: row.location, registrationCount: counts.get(id) ?? 0 });
  },

  async create(ctx: RequestContext, body: Body, conferenceCreationId?: string): Promise<Event> {
    requireWorkspaceAccess(ctx);
    if (conferenceCreationId && !/^evt_conference_[0-9a-f-]{36}$/.test(conferenceCreationId)) throw new HttpError(400, "Invalid conference creation reference.");
    const id = conferenceCreationId ?? newId("evt");
    const createdAt = new Date();
    const eventTimeZone = optStr(body, "timeZone");
    if (eventTimeZone && !isValidTimeZone(eventTimeZone)) throw new HttpError(400, "Choose a valid event time zone.");
    const values = {
      id,
      workspaceId: ctx.workspaceId,
      experience: requestedExperience(ctx, body.experience),
      title: str(body, "title"),
      description: optStr(body, "description"),
      startsAt: parseDate(body.date, "date"),
      endsAt: parseOptionalDate(body.endDate, "endDate"),
      timeZone: eventTimeZone,
      venue: optStr(body, "location"),
      locationId: optStr(body, "locationId"),
      capacity: optInt(body, "capacity"),
      status: (optStr(body, "status") ?? "draft") as "draft",
      category: str(body, "category", "Other"),
      imageUrl: optStr(body, "imageUrl"),
      registrationPage: normalizeRegistrationPage(body.registrationPage ?? DEFAULT_REGISTRATION_PAGE),
      navigation: normalizeEventNavigation(body.navigation ?? DEFAULT_EVENT_NAVIGATION),
      hubspotSyncEnabled: body.hubspotSyncEnabled === true,
      createdAt,
    };
    const location = values.locationId ? await locations.get(ctx, values.locationId) : null;
    if (values.locationId && !location) throw new HttpError(400, "That venue is not available in this workspace.");

    /*
     * Solo is sold as a fixed number of events a year, so the number is counted here
     * rather than left to the pricing page to assert.
     *
     * Events count towards the year they happen in, not the year they were created:
     * a planner booking next spring should not be turned away because this spring is
     * already full. Beta workspaces resolve to the enterprise plan and are untouched.
     */
    if (effectivePlan(ctx.access) === "solo" && !(await isEventQuotaExempt(ctx.workspaceId))) {
      const year = values.startsAt.getUTCFullYear();
      const [used] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(s.events)
        .where(
          and(
            eq(s.events.workspaceId, ctx.workspaceId),
            sql`extract(year from ${s.events.startsAt}) = ${year}`,
          ),
        );
      if ((used?.count ?? 0) >= SOLO_LIMITS.eventsPerYear) {
        throw new HttpError(
          403,
          `The Solo plan includes ${SOLO_LIMITS.eventsPerYear} events a year, and ${year} is full. Upgrade to Team for unlimited events.`,
        );
      }
    }
    const after: Event = {
      id,
      ownerId: ctx.workspaceId,
      experience: values.experience,
      title: values.title,
      description: values.description,
      date: values.startsAt.toISOString(),
      endDate: values.endsAt?.toISOString() ?? null,
      timeZone: values.timeZone,
      location: values.venue ?? (location ? [location.name, location.city].filter(Boolean).join(", ") : null),
      locationId: values.locationId,
      locationRecord: location,
      capacity: values.capacity,
      status: values.status as Event["status"],
      category: values.category,
      imageUrl: values.imageUrl,
      registrationCount: 0,
      shareToken: null,
      registrationPage: values.registrationPage ?? { ...DEFAULT_REGISTRATION_PAGE },
      navigation: values.navigation,
      hubspotSyncEnabled: values.hubspotSyncEnabled,
      createdAt: createdAt.toISOString(),
    };
    const eventInsert = db.insert(s.events).values(values);
    const historyInsert = db.insert(s.eventHistory).values(
      historyValues(ctx, {
        eventId: id,
        resource: "event",
        resourceId: id,
        action: "created",
        before: null,
        after: after as unknown as Record<string, unknown>,
      }),
    );
    const entitlementLock = db.select({
      locked: sql<number>`pg_advisory_xact_lock(hashtext(${ctx.workspaceId}))`,
    }).from(s.workspaces).where(eq(s.workspaces.id, ctx.workspaceId)).limit(1);
    const quotaInsert = db.insert(s.eventQuotaSlots).select(
      db
        .select({
          workspaceId: s.workspaces.id,
          calendarYear: sql<number>`${values.startsAt.getUTCFullYear()}::integer`.as("calendar_year"),
          slot: nextEventQuotaSlot(ctx.workspaceId, values.startsAt.getUTCFullYear()).as("slot"),
          eventId: sql<string>`${id}::text`.as("event_id"),
        })
        .from(s.workspaces)
        .where(
          and(
            eq(s.workspaces.id, ctx.workspaceId),
            eq(s.workspaces.eventQuotaExempt, false),
            or(
              and(
                eq(s.workspaces.subscriptionStatus, "active"),
                eq(s.workspaces.subscriptionPlan, "solo"),
              ),
              isNotNull(s.workspaces.stripeCheckoutSessionId),
            ),
          ),
        ),
    );
    try {
      await db.batch([entitlementLock, eventInsert, quotaInsert, historyInsert]);
    } catch (error) {
      if (isQuotaConflict(error)) {
        throw new HttpError(
          403,
          `The Solo plan includes ${SOLO_LIMITS.eventsPerYear} events in ${values.startsAt.getUTCFullYear()}. Upgrade to create another.`,
        );
      }
      throw error;
    }
    const created = await events.get(ctx, id);
    if (!created) throw new HttpError(500, "Event was created but could not be read back.");
    return created;
  },

  async update(ctx: RequestContext, id: string, body: Body): Promise<Event> {
    const before = await events.get(ctx, id);
    if (!before) throw new HttpError(404, "That event no longer exists.");
    const patch = patchFrom<Record<string, unknown>>(body, {
      title: (b) => str(b, "title"),
      description: (b) => optStr(b, "description"),
      capacity: (b) => optInt(b, "capacity"),
      status: (b) => optStr(b, "status") ?? "draft",
      category: (b) => str(b, "category", "Other"),
      imageUrl: (b) => optStr(b, "imageUrl"),
      registrationPage: (b) => normalizeRegistrationPage(b.registrationPage),
      navigation: (b) => normalizeEventNavigation(b.navigation),
      hubspotSyncEnabled: (b) => b.hubspotSyncEnabled === true,
      locationId: (b) => optStr(b, "locationId"),
      timeZone: (b) => optStr(b, "timeZone"),
    });
    if ("experience" in body && ctx.canSwitchExperience && !ctx.eventScopeId) {
      patch.experience = requestedExperience(ctx, body.experience);
    }
    if ("timeZone" in body && patch.timeZone && !isValidTimeZone(String(patch.timeZone))) {
      throw new HttpError(400, "Choose a valid event time zone.");
    }
    if ("date" in body) patch.startsAt = parseDate(body.date, "date");
    if ("endDate" in body) patch.endsAt = parseOptionalDate(body.endDate, "endDate");
    if ("location" in body) patch.venue = optStr(body, "location");

    const after: Event = { ...before };
    if ("experience" in patch) after.experience = patch.experience as AccountExperience;
    if ("title" in body) after.title = patch.title as string;
    if ("description" in body) after.description = patch.description as string | null;
    if ("capacity" in body) after.capacity = patch.capacity as number | null;
    if ("status" in body) after.status = patch.status as Event["status"];
    if ("category" in body) after.category = patch.category as string;
    if ("imageUrl" in body) after.imageUrl = patch.imageUrl as string | null;
    if ("registrationPage" in body) after.registrationPage = normalizeRegistrationPage(patch.registrationPage);
    if ("navigation" in body) after.navigation = normalizeEventNavigation(patch.navigation);
    if ("hubspotSyncEnabled" in body) after.hubspotSyncEnabled = patch.hubspotSyncEnabled as boolean;
    if ("date" in body) after.date = (patch.startsAt as Date).toISOString();
    if ("endDate" in body) after.endDate = (patch.endsAt as Date | null)?.toISOString() ?? null;
    if ("timeZone" in body) after.timeZone = patch.timeZone as string | null;
    if ("location" in body) after.location = patch.venue as string | null;
    if ("locationId" in body) {
      const locationId = patch.locationId as string | null;
      const location = locationId ? await locations.get(ctx, locationId) : null;
      if (locationId && !location) throw new HttpError(400, "That venue is not available in this workspace.");
      after.locationId = locationId;
      after.locationRecord = location;
      if (location && after.location === null) after.location = [location.name, location.city].filter(Boolean).join(", ");
    }

    const updatedAt = new Date();
    after.updatedAt = updatedAt.toISOString();
    if ("registrationPage" in patch) {
      patch.registrationPage = sql`coalesce(${s.events.registrationPage}, '{}'::jsonb) || ${JSON.stringify(patch.registrationPage)}::jsonb`;
    }
    if (patch.status === "draft") {
      patch.status = sql`case when ${s.events.shareToken} is null then 'draft'::event_status else 'published'::event_status end`;
      if (before.shareToken) after.status = "published";
    }
    const eventUpdate = db
      .update(s.events)
      .set({ ...patch, updatedAt })
      .where(and(eq(s.events.id, id), eq(s.events.workspaceId, ctx.workspaceId)))
      .returning({ id: s.events.id });
    const historyInsert = db.insert(s.eventHistory).values(
      historyValues(ctx, {
        eventId: id,
        resource: "event",
        resourceId: id,
        action: "updated",
        before: before as unknown as Record<string, unknown>,
        after: after as unknown as Record<string, unknown>,
      }),
    );
    const entitlementLock = db.select({
      locked: sql<number>`pg_advisory_xact_lock(hashtext(${ctx.workspaceId}))`,
    }).from(s.workspaces).where(eq(s.workspaces.id, ctx.workspaceId)).limit(1);
    const quotaInsert = db.insert(s.eventQuotaSlots).select(
      db
        .select({
          workspaceId: s.workspaces.id,
          calendarYear: sql<number>`${new Date(after.date).getUTCFullYear()}::integer`.as("calendar_year"),
          slot: nextEventQuotaSlot(ctx.workspaceId, new Date(after.date).getUTCFullYear()).as("slot"),
          eventId: sql<string>`${id}::text`.as("event_id"),
        })
        .from(s.workspaces)
        .where(
          and(
            eq(s.workspaces.id, ctx.workspaceId),
            eq(s.workspaces.eventQuotaExempt, false),
            or(
              and(
                eq(s.workspaces.subscriptionStatus, "active"),
                eq(s.workspaces.subscriptionPlan, "solo"),
              ),
              isNotNull(s.workspaces.stripeCheckoutSessionId),
            ),
          ),
        ),
    );
    let updated: { id: string }[];
    try {
      [, updated] = await db.batch([
        entitlementLock,
        eventUpdate,
        db.delete(s.eventQuotaSlots).where(eq(s.eventQuotaSlots.eventId, id)),
        quotaInsert,
        historyInsert,
      ]);
    } catch (error) {
      if (isQuotaConflict(error)) {
        throw new HttpError(
          403,
          `The Solo plan already has ${SOLO_LIMITS.eventsPerYear} events in ${new Date(after.date).getUTCFullYear()}.`,
        );
      }
      throw error;
    }
    if (updated.length === 0) throw new HttpError(404, "That event no longer exists.");

    const result = await events.get(ctx, id);
    if (!result) throw new HttpError(404, "That event no longer exists.");
    return result;
  },

  async updateRegistrationPage(ctx: RequestContext, id: string, body: Body): Promise<Event> {
    const before = await events.get(ctx, id);
    if (!before) throw new HttpError(404, "That event no longer exists.");
    const patch = normalizeRegistrationPagePatch(body, before.registrationPage);
    if (Object.keys(patch).length === 0) return before;
    const updatedAt = new Date();
    await db.update(s.events).set({
      registrationPage: sql`coalesce(${s.events.registrationPage}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
      updatedAt,
    }).where(and(eq(s.events.id, id), eq(s.events.workspaceId, ctx.workspaceId)));
    const after = await events.get(ctx, id);
    if (!after) throw new HttpError(404, "That event no longer exists.");
    await db.insert(s.eventHistory).values(historyValues(ctx, {
      eventId: id,
      resource: "event",
      resourceId: id,
      action: "updated",
      before: { registrationPage: before.registrationPage },
      after: { registrationPage: after.registrationPage },
    }));
    return after;
  },

  async remove(ctx: RequestContext, id: string): Promise<void> {
    requireWorkspaceAccess(ctx);
    requireRole(ctx, ["owner", "admin"]);
    const before = await events.get(ctx, id);
    if (!before) throw new HttpError(404, "That event no longer exists.");
    // No manual cascade: the foreign keys do it, which is eleven hand-written subcollection
    // deletes the document model needed and this does not.
    const [deleted] = await db.batch([
      db
        .delete(s.events)
        .where(and(eq(s.events.id, id), eq(s.events.workspaceId, ctx.workspaceId)))
        .returning({ id: s.events.id }),
      db.insert(s.eventHistory).values(
        historyValues(ctx, {
          eventId: id,
          resource: "event",
          resourceId: id,
          action: "deleted",
          before: before as unknown as Record<string, unknown>,
          after: null,
        }),
      ),
    ]);
    if (deleted.length === 0) throw new HttpError(404, "That event no longer exists.");
  },

  async share(ctx: RequestContext, id: string): Promise<{ shareToken: string }> {
    requireEventAccess(ctx, id);
    // A retry or concurrent publish must keep every previously issued guest URL valid.
    const [published] = await db.update(s.events).set({
      shareToken: sql`coalesce(${s.events.shareToken}, ${crypto.randomUUID().replaceAll("-", "")})`,
      status: sql`case when ${s.events.status} = 'draft' then 'published'::event_status else ${s.events.status} end`,
      updatedAt: new Date(),
    }).where(and(eq(s.events.id, id), eq(s.events.workspaceId, ctx.workspaceId)))
      .returning({ shareToken: s.events.shareToken });
    if (!published?.shareToken) throw new HttpError(404, "That event no longer exists.");
    return { shareToken: published.shareToken };
  },

  async createFromTemplate(ctx: RequestContext, templateId: string, body: Body): Promise<Event> {
    requireWorkspaceAccess(ctx);
    const [template] = await db
      .select()
      .from(s.templates)
      .where(and(eq(s.templates.id, templateId), eq(s.templates.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!template) throw new HttpError(404, "That template no longer exists.");

    const created = await events.create(ctx, body);
    const contents = map.toTemplateContents(template);
    const base = { workspaceId: ctx.workspaceId, eventId: created.id };

    if (contents.checklistItems.length > 0) {
      await db.insert(s.checklistItems).values(
        contents.checklistItems.map((item, index) => ({
          ...base,
          id: newId("cl"),
          title: item.title,
          description: item.description ?? null,
          category: item.category ?? "General",
          completed: false,
          sortOrder: index + 1,
        })),
      );
    }
    if (contents.runOfShowItems.length > 0) {
      const rows = contents.runOfShowItems.map((item, index) => ({
          ...base,
          id: newId("ros"),
          dayNumber: item.dayNumber ?? 1,
          startTime: item.startTime,
          durationMinutes: item.duration ?? null,
          title: item.title,
          description: item.description ?? null,
          responsible: item.responsible ?? null,
          sortOrder: index + 1,
        }));
      await db.batch([
        db.insert(s.runOfShowItems).values(rows),
        db.insert(s.eventHistory).values(
          rows.map((row) =>
            historyValues(ctx, {
              eventId: created.id,
              resource: "run-of-show",
              resourceId: row.id,
              action: "created",
              before: null,
              after: {
                id: row.id,
                eventId: created.id,
                dayNumber: row.dayNumber,
                startTime: row.startTime,
                duration: row.durationMinutes,
                title: row.title,
                description: row.description,
                responsible: row.responsible,
                sortOrder: row.sortOrder,
                sourceTemplateId: templateId,
              },
            }),
          ),
        ),
      ]);
    }
    if (contents.budgetItems.length > 0) {
      const rows = contents.budgetItems.map((item, index) => ({
          ...base,
          id: newId("bud"),
          name: item.name,
          category: item.category ?? "General",
          type: item.type,
          estimatedCents: item.estimatedCents,
          actualCents: null,
          notes: item.notes ?? null,
          sortOrder: index + 1,
        }));
      await db.batch([
        db.insert(s.budgetItems).values(rows),
        db.insert(s.eventHistory).values(
          rows.map((row) =>
            historyValues(ctx, {
              eventId: created.id,
              resource: "budget",
              resourceId: row.id,
              action: "created",
              before: null,
              after: {
                id: row.id,
                eventId: created.id,
                name: row.name,
                category: row.category,
                type: row.type,
                estimatedCents: row.estimatedCents,
                actualCents: null,
                notes: row.notes,
                sortOrder: row.sortOrder,
                sourceTemplateId: templateId,
              },
            }),
          ),
        ),
      ]);
    }
    return created;
  },

  async saveAsTemplate(ctx: RequestContext, eventId: string, body: Body) {
    requireWorkspaceAccess(ctx);
    const event = await events.get(ctx, eventId);
    if (!event) throw new HttpError(404, "That event no longer exists.");

    const [checklist, runOfShow, budget] = await Promise.all([
      db.select().from(s.checklistItems).where(eq(s.checklistItems.eventId, eventId)).orderBy(asc(s.checklistItems.sortOrder)),
      db
        .select()
        .from(s.runOfShowItems)
        .where(eq(s.runOfShowItems.eventId, eventId))
        .orderBy(...runOfShowOrderColumns()),
      db.select().from(s.budgetItems).where(eq(s.budgetItems.eventId, eventId)).orderBy(asc(s.budgetItems.sortOrder)),
    ]);

    // Progress is not part of a template: completion and actuals are stripped.
    const contents: TemplateContents = {
      checklistItems: checklist.map((row) => ({ ...map.toChecklistItem(row), completed: false, dueDate: null, eventId: undefined as never })),
      runOfShowItems: runOfShow.map((row) => ({ ...map.toRunOfShowItem(row), assignedEmail: null, completed: false, eventId: undefined as never })),
      budgetItems: budget.map((row) => ({ ...map.toBudgetItem(row), actualCents: null, eventId: undefined as never })),
    };

    const id = newId("tpl");
    await db.insert(s.templates).values({
      id,
      workspaceId: ctx.workspaceId,
      name: str(body, "name"),
      description: optStr(body, "description"),
      category: event.category,
      defaultCapacity: event.capacity,
      contents,
    });
    const [row] = await db.select().from(s.templates).where(eq(s.templates.id, id)).limit(1);
    return map.toTemplate(row!);
  },

  async sendAssignmentSummaries(ctx: RequestContext, eventId: string): Promise<AssignmentSummaryResult> {
    const event = await events.get(ctx, eventId);
    if (!event) throw new HttpError(404, "That event no longer exists.");

    const [taskRows, cueRows, shiftRows] = await Promise.all([
      db.select({
        id: s.checklistItems.id,
        title: s.checklistItems.title,
        assigneeName: s.checklistItems.assignedTo,
        email: s.checklistItems.assignedEmail,
        dueDate: s.checklistItems.dueDate,
      }).from(s.checklistItems).where(and(
        eq(s.checklistItems.workspaceId, ctx.workspaceId),
        eq(s.checklistItems.eventId, eventId),
        eq(s.checklistItems.completed, false),
        or(isNotNull(s.checklistItems.assignedTo), isNotNull(s.checklistItems.assignedEmail)),
      )).orderBy(asc(s.checklistItems.dueDate), asc(s.checklistItems.sortOrder)),
      db.select({
        id: s.runOfShowItems.id,
        title: s.runOfShowItems.title,
        assigneeName: s.runOfShowItems.responsible,
        email: s.runOfShowItems.assignedEmail,
        dayNumber: s.runOfShowItems.dayNumber,
        startTime: s.runOfShowItems.startTime,
      }).from(s.runOfShowItems).where(and(
        eq(s.runOfShowItems.workspaceId, ctx.workspaceId),
        eq(s.runOfShowItems.eventId, eventId),
        eq(s.runOfShowItems.completed, false),
        or(isNotNull(s.runOfShowItems.responsible), isNotNull(s.runOfShowItems.assignedEmail)),
      )).orderBy(...runOfShowOrderColumns()),
      db.select({
        id: s.volunteerShifts.id,
        title: s.volunteerShifts.role,
        assigneeName: s.volunteerShifts.name,
        email: s.volunteerShifts.email,
        dayNumber: s.volunteerShifts.dayNumber,
        startTime: s.volunteerShifts.startTime,
        endTime: s.volunteerShifts.endTime,
      }).from(s.volunteerShifts).where(and(
        eq(s.volunteerShifts.workspaceId, ctx.workspaceId),
        eq(s.volunteerShifts.eventId, eventId),
        sql`${s.volunteerShifts.status} not in ('completed', 'cancelled')`,
      )).orderBy(asc(s.volunteerShifts.dayNumber), asc(s.volunteerShifts.startTime), asc(s.volunteerShifts.sortOrder)),
    ]);

    type SummaryDraft = {
      kind: "checklist" | "run-of-show" | "volunteer";
      id: string;
      email: string | null;
      assigneeName: string | null;
      title: string;
      label: "Checklist" | "Run of show" | "Volunteer shift";
      timing: string;
    };
    const drafts: SummaryDraft[] = [
      ...taskRows.map((row): SummaryDraft => ({
        kind: "checklist",
        id: row.id,
        email: row.email,
        assigneeName: row.assigneeName,
        title: row.title,
        label: "Checklist",
        timing: row.dueDate
          ? `Due ${row.dueDate.toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}`
          : "No due date",
      })),
      ...cueRows.map((row): SummaryDraft => ({
        kind: "run-of-show",
        id: row.id,
        email: row.email,
        assigneeName: row.assigneeName,
        title: row.title,
        label: "Run of show",
        timing: `Day ${row.dayNumber} at ${row.startTime}`,
      })),
      ...shiftRows.map((row): SummaryDraft => ({
        kind: "volunteer",
        id: row.id,
        email: row.email,
        assigneeName: row.assigneeName,
        title: row.title,
        label: "Volunteer shift",
        timing: `Day ${row.dayNumber}, ${row.startTime}-${row.endTime}`,
      })),
    ];
    const counts = assignmentSummaryCounts(drafts);
    const deliverable = drafts.flatMap((draft) => {
      const email = assignmentDeliveryEmail(draft.email);
      return email ? [{ ...draft, email }] : [];
    });
    const groups = new Map<string, typeof deliverable>();
    for (const draft of deliverable) {
      groups.set(draft.email, [...(groups.get(draft.email) ?? []), draft]);
    }

    const outcomes = await Promise.all(Array.from(groups.entries()).map(async ([email, items]) => {
      const linkedItems = await Promise.all(items.map(async (item) => ({
        kind: item.label,
        title: item.title,
        timing: item.timing,
        url: await createAssignmentAccess(ctx, eventId, { kind: item.kind, id: item.id, email }),
      })));
      return notifyAssignmentSummary({
        to: email,
        assigneeName: items.find((item) => item.assigneeName)?.assigneeName ?? email,
        eventTitle: event.title,
        items: linkedItems,
      });
    }));
    const sent = outcomes.filter((outcome) => outcome.status === "sent").length;
    return {
      recipients: groups.size,
      assignments: deliverable.length,
      missingEmail: counts.missingEmail,
      sent,
      failed: outcomes.length - sent,
    };
  },
};

/**
 * Public: resolves a share token with no session at all.
 *
 * The workspace joins to provide a legacy fallback for events created before event-owned
 * time zones. The guest has no settings of their own, so the event arrives with its zone.
 */
export async function eventByShareToken(
  token: string,
): Promise<{ event: Event; timeZone: string; conferencePublished?: boolean; conferenceLogo?: string } | null> {
  const [row] = await db
    .select({
      event: s.events,
      attendeeCount: sql<number>`(select coalesce(sum(r.quantity), 0) from registrations r where r.event_id = events.id and r.status <> 'cancelled')`,
      location: s.locations,
      workspaceTimeZone: s.workspaces.timeZone,
      conferenceLogo: sql<string | null>`(select c.published_document->>'logoUrl' from conference_content c where c.event_id=events.id and c.published_revision is not null)`,
      conferencePublished: sql<boolean>`${s.events.status} = 'published' and exists (
        select 1 from conference_content c where c.event_id = events.id
        and c.published_revision is not null and c.published_document is not null
      )`,
    })
    .from(s.events)
    .leftJoin(s.locations, eq(s.events.locationId, s.locations.id))
    .innerJoin(s.workspaces, eq(s.events.workspaceId, s.workspaces.id))
    .where(eq(s.events.shareToken, token))
    .limit(1);
  if (!row) return null;
  return {
    event: map.toEvent(row.event, {
      location: row.location,
      registrationCount: Number(row.attendeeCount),
    }),
    conferencePublished: row.conferencePublished,
    conferenceLogo: row.conferencePublished ? row.conferenceLogo ?? undefined : undefined,
    timeZone: row.event.timeZone ?? row.workspaceTimeZone,
  };
}

/**
 * Public reads for a shared event. Deliberately narrow: the agenda and the ticket types
 * on sale, nothing else. The guest payload is built from these rather than filtered from
 * a fuller object, so budgets and guest lists cannot leak by omission.
 */
export async function publicAgenda(eventId: string) {
  const rows = await db
    .select({
      id: s.runOfShowItems.id,
      eventId: s.runOfShowItems.eventId,
      dayNumber: s.runOfShowItems.dayNumber,
      startTime: s.runOfShowItems.startTime,
      duration: s.runOfShowItems.durationMinutes,
      title: s.runOfShowItems.title,
      description: s.runOfShowItems.description,
      responsible: s.runOfShowItems.responsible,
      sortOrder: s.runOfShowItems.sortOrder,
      createdAt: s.runOfShowItems.createdAt,
    })
    .from(s.runOfShowItems)
    .where(eq(s.runOfShowItems.eventId, eventId))
    .orderBy(...runOfShowOrderColumns());
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export async function publicTickets(eventId: string) {
  const rows = await db
    .select()
    .from(s.ticketTypes)
    .where(and(eq(s.ticketTypes.eventId, eventId), eq(s.ticketTypes.isActive, true)))
    .orderBy(asc(s.ticketTypes.sortOrder));
  return rows.map(map.toTicketType);
}

/** Public-safe sponsor recognition. Contact details and contribution amounts stay private. */
export async function publicSponsors(eventId: string) {
  return db
    .select({
      companyName: s.sponsorships.companyName,
      tier: s.sponsorships.tier,
      logoUrl: s.sponsorships.logoUrl,
    })
    .from(s.sponsorships)
    .where(and(eq(s.sponsorships.eventId, eventId), eq(s.sponsorships.status, "confirmed")))
    .orderBy(asc(s.sponsorships.companyName));
}

/** Read-only floorplans for an event already authorized by its public share token. */
/** Public-safe volunteer openings. Names and contact details stay server-side. */
export async function publicVolunteerNeeds(eventId: string) {
  const [needs, shifts] = await Promise.all([
    db.select().from(s.volunteerNeeds)
      .where(eq(s.volunteerNeeds.eventId, eventId))
      .orderBy(asc(s.volunteerNeeds.dayNumber), asc(s.volunteerNeeds.startTime), asc(s.volunteerNeeds.sortOrder)),
    db.select().from(s.volunteerShifts).where(eq(s.volunteerShifts.eventId, eventId)),
  ]);
  return volunteerCoverage(needs.map(map.toVolunteerNeed), shifts.map(map.toVolunteerShift));
}

async function sharedEventForWrite(token: string) {
  const [row] = await db.select().from(s.events).where(eq(s.events.shareToken, token)).limit(1);
  if (!row || row.status === "cancelled" || row.status === "completed") {
    throw new HttpError(404, "This event link is no longer active.");
  }
  return row;
}

/** Registers a guest from one segment-specific public link. */
export async function publicRegistration(token: string, body: Body): Promise<PublicRegistrationResult> {
  const event = await sharedEventForWrite(token);
  const { readEventOperations } = await import("./eventOperations.ts");
  const { pageAtApparelCutoff } = await import("../data/eventOperations.ts");
  const operations = await readEventOperations(event.id);
  const page = pageAtApparelCutoff(normalizeRegistrationPage(event.registrationPage), operations.document.apparel);
  let people: ReturnType<typeof preparePublicRsvpParty>;
  try { people = preparePublicRsvpParty(page, body); }
  catch (error) { throw new HttpError(400, error instanceof Error ? error.message : "Check your registration details."); }
  const draft: PublicRegistrationDraft = {
    name: people[0]!.name, email: people[0]!.email!,
    segment: labelFrom(body, "segment") ?? "General",
    organization: page.collectOrganization ? labelFrom(body, "organization", 120) : null,
    invitationToken: labelFrom(body, "invitationToken", 160),
  };
  if (!page.registrationTypes.includes(draft.segment)) throw new HttpError(400, "That guest type is not available for this event.");
  const party = people.map(person => ({ ...person, guestId: newId("att"), registrationId: newId("reg") }));
  const queries = publicRsvpPartyQueries({ eventId: event.id, workspaceId: event.workspaceId, segment: draft.segment, organization: draft.organization ?? null, partyId: crypto.randomUUID(), people: party });
  try {
    await db.batch([db.execute(queries[0]!), ...queries.slice(1).map(query => db.execute(query))]);
  } catch (error) {
    if (isConstraintViolation(error, "registrations_event_guest_idx")) throw new HttpError(409, "One of these email addresses is already registered for the event. No additional registrations were saved.");
    if (isConstraintViolation(error, "registrations_event_capacity_check")) throw new HttpError(409, `There aren't enough places left for all ${people.length} people. No registrations were saved. Remove a guest or contact the organizer.`);
    const cause = error as { code?: string; cause?: { code?: string } };
    if (cause.code === "21000" || cause.cause?.code === "21000") throw new HttpError(409, "An email matches more than one existing person. Please contact the organizer. No registrations were saved.");
    throw error;
  }
  const [row] = await db.select().from(s.registrations).where(eq(s.registrations.id, party[0]!.registrationId)).limit(1);
  const registration = map.toRegistration(row!, event.title);
  const confirmed: PublicRegistrationResult = {
    ...registration,
    confirmationEmailStatus: "failed",
    ...(party.length > 1 ? { additionalGuests: party.slice(1).map(person => ({ id: person.registrationId, name: person.name })) } : {}),
  };
  try {
    if (draft.invitationToken) {
      await db.update(s.ticketInvitations).set({
        status: "registered",
        registeredAt: new Date(),
        updatedAt: new Date(),
      }).where(and(
        eq(s.ticketInvitations.publicToken, draft.invitationToken),
        eq(s.ticketInvitations.eventId, event.id),
        eq(s.ticketInvitations.recipientEmail, draft.email),
      ));
    }
    let bidderAccessUrl: string | null = null;
    let bidderPaddle: number | null = null;
    if (event.auctionPublicToken) {
      const [existingBidder] = await db.select({ paddleNumber: s.auctionBidders.paddleNumber, publicToken: s.auctionBidders.publicToken }).from(s.auctionBidders).where(and(
        eq(s.auctionBidders.eventId, event.id), eq(s.auctionBidders.email, draft.email),
      )).limit(1);
      const bidder = existingBidder ?? await allocateAuctionBidder({
        workspaceId: event.workspaceId,
        eventId: event.id,
        name: draft.name,
        email: draft.email,
        phone: null,
        householdId: null,
        attendeeId: registration.guestId,
        paymentMethodId: null,
        stripeCustomerId: null,
        autoChargeOptIn: false,
        checkedInAt: null,
        participantType: "gala",
        publicToken: crypto.randomUUID(),
        updateExisting: false,
      });
      bidderPaddle = bidder.paddleNumber;
      bidderAccessUrl = `${appOrigin()}/auction/${encodeURIComponent(event.auctionPublicToken)}?bidder=${encodeURIComponent(bidder.publicToken)}`;
    }
    const shared = await eventByShareToken(token);
    const publicEvent = shared?.event;
    const location = publicEvent?.locationRecord
      ? [
          publicEvent.locationRecord.name,
          publicEvent.locationRecord.address,
          publicEvent.locationRecord.city,
          publicEvent.locationRecord.state,
        ].filter(Boolean).join(", ")
      : publicEvent?.location ?? null;
    let agendaPath: string | undefined;
    const [conference]=await db.select({published:s.conferenceContent.publishedRevision}).from(s.conferenceContent).where(eq(s.conferenceContent.eventId,event.id)).limit(1);
    if(conference?.published) {
      try { const {createAgendaAccess}=await import("./agendaStore.ts");const grant=await createAgendaAccess(registration.id);agendaPath=`/agenda/${grant.id}#access=${grant.access}`; }
      catch { console.warn("REGISTRATION_AGENDA_LINK_DEFERRED",registration.id); }
    }
    const email = await notifyRegistrationConfirmation({
      registrationId: registration.id,
      to: draft.email,
      guestName: draft.name,
      additionalGuestNames: people.slice(1).map(person => person.name),
      eventTitle: event.title,
      segment: draft.segment,
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt?.toISOString() ?? null,
      timeZone: shared?.timeZone ?? "UTC",
      location,
      eventUrl: `${appOrigin()}/e/${encodeURIComponent(token)}`,
      auctionAccessUrl: bidderAccessUrl,
      paddleNumber: bidderPaddle,
      agendaUrl: agendaPath?`${appOrigin()}${agendaPath}`:null,
    });
    return { ...confirmed, ...(agendaPath ? {agendaPath} : {}), confirmationEmailStatus: email.status };
  } catch {
    console.warn("PUBLIC_RSVP_FOLLOWUP_FAILED", registration.id);
    return confirmed;
  }
}

/** Claims an available volunteer opening without exposing the workspace or its roster. */
export async function publicVolunteerSignup(token: string, body: Body): Promise<VolunteerShift> {
  const event = await sharedEventForWrite(token);
  if (!normalizeRegistrationPage(event.registrationPage).showVolunteerSignup) {
    throw new HttpError(404, "Volunteer signup is not available for this event.");
  }
  const draft: PublicVolunteerSignupDraft = {
    needId: str(body, "needId"),
    name: str(body, "name").trim(),
    email: str(body, "email").trim().toLowerCase(),
    phone: labelFrom(body, "phone", 60),
  };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email)) throw new HttpError(400, "Enter a valid email address.");
  const [need] = await db.select().from(s.volunteerNeeds).where(and(
    eq(s.volunteerNeeds.id, draft.needId),
    eq(s.volunteerNeeds.eventId, event.id),
    eq(s.volunteerNeeds.workspaceId, event.workspaceId),
    eq(s.volunteerNeeds.signupOpen, true),
  )).limit(1);
  if (!need) throw new HttpError(404, "That volunteer shift is no longer available.");
  const existing = await db.select({ id: s.volunteerShifts.id }).from(s.volunteerShifts).where(and(
    eq(s.volunteerShifts.eventId, event.id),
    eq(s.volunteerShifts.email, draft.email),
    eq(s.volunteerShifts.needId, need.id),
    sql`${s.volunteerShifts.status} <> 'cancelled'`,
  )).limit(1);
  if (existing.length > 0) throw new HttpError(409, "This email is already signed up for that shift.");
  const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(s.volunteerShifts).where(and(
    eq(s.volunteerShifts.eventId, event.id),
    eq(s.volunteerShifts.needId, need.id),
    sql`${s.volunteerShifts.status} <> 'cancelled'`,
  ));
  if (Number(total) >= need.requiredCount) throw new HttpError(409, "That volunteer shift is already full.");
  const id = newId("vol");
  try {
    await db.insert(s.volunteerShifts).values({
      id,
      workspaceId: event.workspaceId,
      eventId: event.id,
      needId: need.id,
      dayNumber: need.dayNumber,
      name: draft.name,
      email: draft.email,
      phone: draft.phone,
      role: need.role,
      startTime: need.startTime,
      endTime: need.endTime,
      status: "confirmed",
      notes: need.notes,
    });
  } catch (error) {
    if (isConstraintViolation(error, "volunteer_need_capacity_check")) {
      throw new HttpError(409, "That volunteer shift is already full.");
    }
    throw error;
  }
  const [row] = await db.select().from(s.volunteerShifts).where(eq(s.volunteerShifts.id, id)).limit(1);
  const shift = map.toVolunteerShift(row!);
  try {
    const publicContext: RequestContext = {
      userId: `public:${draft.email}`,
      email: draft.email,
      workspaceId: event.workspaceId,
      role: "member",
    };
    const url = await createAssignmentAccess(publicContext, event.id, {
      kind: "volunteer",
      id: shift.id,
      email: draft.email,
    });
    await notifyVolunteerAssignment({
      to: draft.email,
      volunteerName: shift.name,
      role: shift.role,
      eventTitle: event.title,
      dayNumber: shift.dayNumber,
      startTime: shift.startTime,
      endTime: shift.endTime,
      url,
    });
  } catch (error) {
    console.warn("VOLUNTEER_ASSIGNMENT_NOTIFICATION_FAILED", error instanceof Error ? error.message : String(error));
  }
  return shift;
}

/** Public, token-scoped read that exposes one current assignment and no surrounding workspace data. */
export async function publicAssignment(token: string): Promise<PublicAssignmentPayload | null> {
  const [link] = await db.select().from(s.eventHistory)
    .where(and(eq(s.eventHistory.resource, "assignment-link"), eq(s.eventHistory.resourceId, token)))
    .limit(1);
  if (!link || !link.after) return null;
  const kind = link.after.kind;
  const assignmentId = link.after.assignmentId;
  const email = link.after.email;
  if ((kind !== "checklist" && kind !== "run-of-show" && kind !== "volunteer") || typeof assignmentId !== "string" || typeof email !== "string") return null;

  const [eventRow] = await db.select({ event: s.events, location: s.locations, workspaceTimeZone: s.workspaces.timeZone }).from(s.events)
    .leftJoin(s.locations, eq(s.events.locationId, s.locations.id))
    .innerJoin(s.workspaces, eq(s.events.workspaceId, s.workspaces.id))
    .where(and(eq(s.events.id, link.eventId), eq(s.events.workspaceId, link.workspaceId))).limit(1);
  if (!eventRow) return null;
  const eventFields = {
    eventTitle: eventRow.event.title,
    eventDate: eventRow.event.startsAt.toISOString(),
    eventEndDate: eventRow.event.endsAt?.toISOString() ?? null,
    timeZone: eventRow.event.timeZone ?? eventRow.workspaceTimeZone,
    location: eventRow.location
      ? [eventRow.location.name, eventRow.location.city].filter(Boolean).join(", ")
      : eventRow.event.venue,
  };

  if (kind === "checklist") {
    const [item] = await db.select().from(s.checklistItems).where(and(
      eq(s.checklistItems.id, assignmentId),
      eq(s.checklistItems.eventId, link.eventId),
      eq(s.checklistItems.workspaceId, link.workspaceId),
      eq(s.checklistItems.assignedEmail, email),
    )).limit(1);
    if (!item) return null;
    return {
      kind,
      ...eventFields,
      assignee: item.assignedTo ?? email,
      title: item.title,
      description: item.description,
      dueDate: item.dueDate?.toISOString() ?? null,
      dueDateCivil: item.dueDate?.toISOString().slice(0, 10) ?? null,
      completed: item.completed,
      appPath: `/app/events/${encodeURIComponent(link.eventId)}/checklist?task=${encodeURIComponent(item.id)}`,
      dayNumber: null,
      startTime: null,
      endTime: null,
      endDayOffset: 0,
    };
  }

  if (kind === "run-of-show") {
    const [cue] = await db.select().from(s.runOfShowItems).where(and(
      eq(s.runOfShowItems.id, assignmentId),
      eq(s.runOfShowItems.eventId, link.eventId),
      eq(s.runOfShowItems.workspaceId, link.workspaceId),
      eq(s.runOfShowItems.assignedEmail, email),
    )).limit(1);
    if (!cue) return null;
    const cueEnd = cue.durationMinutes !== null && cue.durationMinutes > 0
      ? timeAfterMinutes(cue.startTime, cue.durationMinutes)
      : null;
    return {
      kind,
      ...eventFields,
      assignee: cue.responsible ?? email,
      title: cue.title,
      description: cue.description,
      dueDate: null,
      dueDateCivil: null,
      completed: cue.completed,
      appPath: `/app/events/${encodeURIComponent(link.eventId)}/run-of-show?day=${cue.dayNumber}&cue=${encodeURIComponent(cue.id)}`,
      dayNumber: cue.dayNumber,
      startTime: cue.startTime,
      endTime: cueEnd?.time ?? null,
      endDayOffset: cueEnd?.dayOffset ?? 0,
    };
  }

  const [shift] = await db.select().from(s.volunteerShifts).where(and(
    eq(s.volunteerShifts.id, assignmentId),
    eq(s.volunteerShifts.eventId, link.eventId),
    eq(s.volunteerShifts.workspaceId, link.workspaceId),
    eq(s.volunteerShifts.email, email),
  )).limit(1);
  if (!shift || shift.status === "cancelled") return null;
  const [station] = await db.select({ name: s.checkInStations.name, lane: s.checkInStations.lane })
    .from(s.checkInStations)
    .where(and(
      eq(s.checkInStations.eventId, link.eventId),
      eq(s.checkInStations.workspaceId, link.workspaceId),
      eq(s.checkInStations.leadVolunteerId, shift.id),
    ))
    .limit(1);
  const hasPrivateCheckIn = Boolean(station && parseAlphabeticalLane(station.lane));
  return {
    kind,
    ...eventFields,
    assignee: shift.name,
    title: shift.role,
    description: shift.notes,
    dueDate: null,
    dueDateCivil: null,
    completed: shift.status === "completed",
    appPath: `/app/events/${encodeURIComponent(link.eventId)}/volunteers?shift=${encodeURIComponent(shift.id)}`,
    dayNumber: shift.dayNumber,
    startTime: shift.startTime,
    endTime: shift.endTime,
    endDayOffset: shift.endTime <= shift.startTime ? 1 : 0,
    checkInPath: hasPrivateCheckIn ? `/check-in/${encodeURIComponent(token)}` : null,
    checkInStation: hasPrivateCheckIn && station ? station : null,
  };
}

interface PublicVolunteerCheckInAccess {
  link: typeof s.eventHistory.$inferSelect;
  shift: typeof s.volunteerShifts.$inferSelect;
  station: typeof s.checkInStations.$inferSelect;
}

/** Resolves a private volunteer link to its currently assigned counter, failing closed. */
async function publicVolunteerCheckInAccess(token: string): Promise<PublicVolunteerCheckInAccess | null> {
  const [link] = await db.select().from(s.eventHistory)
    .where(and(eq(s.eventHistory.resource, "assignment-link"), eq(s.eventHistory.resourceId, token)))
    .limit(1);
  const details = link?.after;
  const assignmentId = details?.assignmentId;
  const email = details?.email;
  if (!link || details?.kind !== "volunteer" || typeof assignmentId !== "string" || typeof email !== "string") return null;

  const [shift] = await db.select().from(s.volunteerShifts).where(and(
    eq(s.volunteerShifts.id, assignmentId),
    eq(s.volunteerShifts.eventId, link.eventId),
    eq(s.volunteerShifts.workspaceId, link.workspaceId),
    eq(s.volunteerShifts.email, email),
  )).limit(1);
  if (!shift || shift.status === "cancelled") return null;

  const [station] = await db.select().from(s.checkInStations).where(and(
    eq(s.checkInStations.eventId, link.eventId),
    eq(s.checkInStations.workspaceId, link.workspaceId),
    eq(s.checkInStations.leadVolunteerId, shift.id),
  )).limit(1);
  if (!station || !parseAlphabeticalLane(station.lane)) return null;
  return { link, shift, station };
}

function toPublicCheckInGuest(
  registration: typeof s.registrations.$inferSelect,
  guest: typeof s.guests.$inferSelect,
): PublicCheckInGuest {
  return {
    registrationId: registration.id,
    name: guest.name,
    organization: registration.organization,
    segment: registration.segment,
    status: registration.status,
    checkedInAt: registration.checkedInAt?.toISOString() ?? null,
    checkInStation: registration.checkInStation,
    removable: registration.segment === "Walk-in" && guest.notes === "Registered at event check-in.",
  };
}

/** Returns the complete A-Z guest list through any active event-day volunteer link. */
export async function publicCheckInStation(token: string): Promise<PublicCheckInStationPayload | null> {
  const access = await publicVolunteerCheckInAccess(token);
  if (!access) return null;
  const { link, shift, station } = access;
  const [eventRow] = await db.select({ event: s.events, location: s.locations, workspaceTimeZone: s.workspaces.timeZone }).from(s.events)
    .leftJoin(s.locations, eq(s.events.locationId, s.locations.id))
    .innerJoin(s.workspaces, eq(s.events.workspaceId, s.workspaces.id))
    .where(and(eq(s.events.id, link.eventId), eq(s.events.workspaceId, link.workspaceId))).limit(1);
  if (!eventRow) return null;

  const registrationRows = await db.select({ registration: s.registrations, guest: s.guests })
    .from(s.registrations)
    .innerJoin(s.guests, eq(s.registrations.guestId, s.guests.id))
    .where(and(
      eq(s.registrations.eventId, link.eventId),
      eq(s.registrations.workspaceId, link.workspaceId),
      sql`${s.registrations.status} <> 'cancelled'`,
    ));
  const guests = registrationRows
    .sort((a, b) => lastNameSearchValue(a.guest.name).localeCompare(lastNameSearchValue(b.guest.name)))
    .map((row) => toPublicCheckInGuest(row.registration, row.guest));

  return {
    eventTitle: eventRow.event.title,
    eventDate: eventRow.event.startsAt.toISOString(),
    timeZone: eventRow.event.timeZone ?? eventRow.workspaceTimeZone,
    location: eventRow.location
      ? [eventRow.location.name, eventRow.location.city].filter(Boolean).join(", ")
      : eventRow.event.venue,
    volunteer: { name: shift.name },
    station: { id: station.id, name: station.name, lane: station.lane },
    guests,
  };
}

/**
 * Aggregate-only post-event attendance, shared by one unguessable dashboard link.
 *
 * The server reads names to consolidate repeated walk-ins, but the public contract never
 * returns names, emails, guest ids, registration ids, notes or check-in timestamps.
 */
export async function publicAttendanceDashboard(token: string): Promise<PublicAttendanceDashboardPayload | null> {
  const [link] = await db.select().from(s.eventHistory)
    .where(and(
      eq(s.eventHistory.resource, "attendance-dashboard-link"),
      eq(s.eventHistory.resourceId, token),
      eq(s.eventHistory.action, "created"),
    ))
    .limit(1);
  if (!link) return null;

  const [eventRow] = await db.select({ event: s.events, workspaceTimeZone: s.workspaces.timeZone })
    .from(s.events)
    .innerJoin(s.workspaces, eq(s.events.workspaceId, s.workspaces.id))
    .where(and(eq(s.events.id, link.eventId), eq(s.events.workspaceId, link.workspaceId)))
    .limit(1);
  if (!eventRow) return null;

  const rows = await db.select({ registration: s.registrations, guest: s.guests })
    .from(s.registrations)
    .innerJoin(s.guests, eq(s.registrations.guestId, s.guests.id))
    .where(and(
      eq(s.registrations.eventId, link.eventId),
      eq(s.registrations.workspaceId, link.workspaceId),
    ));
  const registrations: RegistrationWithGuest[] = rows.map(({ registration, guest }) => ({
    ...map.toRegistration(registration, eventRow.event.title),
    guest: map.toGuest(guest),
  }));
  const report = buildUniqueAttendanceReport(registrations);
  const counts = (read: (row: UniqueAttendeeRecord) => string | null) =>
    [...report.attendees.reduce((groups, attendee) => {
      const label = read(attendee)?.trim() || "Not specified";
      groups.set(label, (groups.get(label) ?? 0) + 1);
      return groups;
    }, new Map<string, number>())]
      .map(([label, total]) => ({ label, count: total }))
      .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
  const displayTitle = typeof link.after?.displayTitle === "string" && link.after.displayTitle.trim()
    ? link.after.displayTitle.trim()
    : eventRow.event.title;

  return {
    eventTitle: displayTitle,
    eventDate: eventRow.event.startsAt.toISOString(),
    timeZone: eventRow.event.timeZone ?? eventRow.workspaceTimeZone,
    generatedAt: new Date().toISOString(),
    summary: {
      registrationRows: report.summary.registrationRows,
      uniqueRegistered: report.summary.uniqueRegistered,
      checkedInRows: report.summary.checkedInRows,
      uniqueCheckedIn: report.summary.uniqueCheckedIn,
      duplicateCheckedInRows: report.summary.duplicateCheckedInRows,
      noShows: Math.max(0, report.summary.uniqueRegistered - report.summary.uniqueCheckedIn),
      attendanceRate: report.summary.attendanceRate,
    },
    guestTypes: counts((row) => row.guestType),
    registrationSources: counts((row) => row.registrationSource),
  };
}

/** Checks in or undoes one in-range guest and records the volunteer identity in history. */
export async function setPublicCheckIn(
  token: string,
  registrationId: string,
  checkedIn: boolean,
): Promise<PublicCheckInGuest | null> {
  const access = await publicVolunteerCheckInAccess(token);
  if (!access) return null;
  const { link, shift, station } = access;
  const [current] = await db.select({ registration: s.registrations, guest: s.guests })
    .from(s.registrations)
    .innerJoin(s.guests, eq(s.registrations.guestId, s.guests.id))
    .where(and(
      eq(s.registrations.id, registrationId),
      eq(s.registrations.eventId, link.eventId),
      eq(s.registrations.workspaceId, link.workspaceId),
      sql`${s.registrations.status} <> 'cancelled'`,
    ))
    .limit(1);
  if (!current) return null;

  const checkedInAt = checkedIn ? new Date() : null;
  const before = toPublicCheckInGuest(current.registration, current.guest);
  if (Boolean(current.registration.checkedInAt) === checkedIn) return before;
  const update = db.update(s.registrations)
    .set({
      checkedInAt,
      status: checkedIn ? "confirmed" : current.registration.status,
      checkInStation: station.name,
      updatedAt: new Date(),
    })
    .where(and(
      eq(s.registrations.id, registrationId),
      eq(s.registrations.eventId, link.eventId),
      eq(s.registrations.workspaceId, link.workspaceId),
    ))
    .returning();
  const after: PublicCheckInGuest = {
    ...before,
    status: checkedIn ? "confirmed" : current.registration.status,
    checkedInAt: checkedInAt?.toISOString() ?? null,
    checkInStation: station.name,
  };
  const [updated] = await db.batch([
    update,
    db.insert(s.eventHistory).values({
      id: newId("hist"),
      workspaceId: link.workspaceId,
      eventId: link.eventId,
      actorId: `public:${shift.email}`,
      resource: "registration",
      resourceId: registrationId,
      action: "updated",
      summary: `${checkedIn ? "Checked in" : "Undid check-in for"} ${current.guest.name} at ${station.name} through the shared event-day desk`,
      before: before as unknown as Record<string, unknown>,
      after: after as unknown as Record<string, unknown>,
    }),
  ]);
  if (updated.length === 0) return null;
  return after;
}

/** Creates a name-only walk-in, records arrival and returns the printable guest row. */
export async function createPublicWalkIn(
  token: string,
  rawName: string,
): Promise<PublicCheckInGuest | null> {
  const access = await publicVolunteerCheckInAccess(token);
  if (!access) return null;
  const name = rawName.trim().replace(/\s+/g, " ");
  if (!name) throw new HttpError(400, "Enter the guest's full name.");
  if (name.length > 120) throw new HttpError(400, "The guest name must be 120 characters or fewer.");

  const { link, shift, station } = access;
  const normalizedName = normalizeAttendeeName(name);
  const [existingName] = await db.select({ name: s.guests.name })
    .from(s.registrations)
    .innerJoin(s.guests, eq(s.registrations.guestId, s.guests.id))
    .where(and(
      eq(s.registrations.eventId, link.eventId),
      eq(s.registrations.workspaceId, link.workspaceId),
      sql`${s.registrations.status} <> 'cancelled'`,
      sql`lower(regexp_replace(trim(${s.guests.name}), '\\s+', ' ', 'g')) = ${normalizedName}`,
    ))
    .limit(1);
  if (existingName) {
    throw new HttpError(409, `${existingName.name} is already on the guest list. Search for the existing guest and check them in instead.`);
  }
  const [eventRow] = await db.select({ capacity: s.events.capacity }).from(s.events).where(and(
    eq(s.events.id, link.eventId),
    eq(s.events.workspaceId, link.workspaceId),
  )).limit(1);
  if (!eventRow) return null;
  if (eventRow.capacity !== null) {
    const [registered] = await db.select({ total: sql<number>`coalesce(sum(${s.registrations.quantity}), 0)` })
      .from(s.registrations)
      .where(and(
        eq(s.registrations.eventId, link.eventId),
        eq(s.registrations.workspaceId, link.workspaceId),
        sql`${s.registrations.status} <> 'cancelled'`,
      ));
    if (Number(registered?.total ?? 0) >= eventRow.capacity) {
      throw new HttpError(409, "This event is at capacity. Ask an organizer before adding a walk-in.");
    }
  }

  const guestId = newId("att");
  const registrationId = newId("reg");
  const checkedInAt = new Date();
  const result: PublicCheckInGuest = {
    registrationId,
    name,
    organization: null,
    segment: "Walk-in",
    status: "confirmed",
    checkedInAt: checkedInAt.toISOString(),
    checkInStation: station.name,
    removable: true,
  };
  try {
    await db.batch([
      db.insert(s.guests).values({
        id: guestId,
        workspaceId: link.workspaceId,
        name,
        contact: null,
        notes: "Registered at event check-in.",
      }),
      db.insert(s.registrations).values({
        id: registrationId,
        workspaceId: link.workspaceId,
        eventId: link.eventId,
        guestId,
        status: "confirmed",
        segment: "Walk-in",
        checkedInAt,
        checkInStation: station.name,
        checkInNotes: "Registered on site.",
      }),
      db.insert(s.eventHistory).values({
        id: newId("hist"),
        workspaceId: link.workspaceId,
        eventId: link.eventId,
        actorId: `public:${shift.email}`,
        resource: "registration",
        resourceId: registrationId,
        action: "created",
        summary: `Registered and checked in walk-in ${name} at ${station.name} through the shared event-day desk`,
        before: null,
        after: result as unknown as Record<string, unknown>,
      }),
    ]);
  } catch (error) {
    if (isConstraintViolation(error, "registrations_event_capacity_check")) {
      throw new HttpError(409, "This event is at capacity. Ask an organizer before adding a walk-in.");
    }
    throw error;
  }
  return result;
}

/** Removes only an on-site walk-in from this event; imported and registered guests fail closed. */
export async function removePublicWalkIn(token: string, registrationId: string): Promise<boolean> {
  const access = await publicVolunteerCheckInAccess(token);
  if (!access) return false;
  const { link, shift } = access;
  const [current] = await db.select({ registration: s.registrations, guest: s.guests })
    .from(s.registrations)
    .innerJoin(s.guests, eq(s.registrations.guestId, s.guests.id))
    .where(and(
      eq(s.registrations.id, registrationId),
      eq(s.registrations.eventId, link.eventId),
      eq(s.registrations.workspaceId, link.workspaceId),
    ))
    .limit(1);
  if (!current || current.registration.segment !== "Walk-in" || current.guest.notes !== "Registered at event check-in.") {
    return false;
  }

  const [usage] = await db.select({ total: count() }).from(s.registrations)
    .where(and(
      eq(s.registrations.guestId, current.guest.id),
      eq(s.registrations.workspaceId, link.workspaceId),
    ));
  const remove = Number(usage?.total ?? 0) === 1
    ? db.delete(s.guests).where(and(eq(s.guests.id, current.guest.id), eq(s.guests.workspaceId, link.workspaceId)))
    : db.delete(s.registrations).where(and(
      eq(s.registrations.id, registrationId),
      eq(s.registrations.eventId, link.eventId),
      eq(s.registrations.workspaceId, link.workspaceId),
    ));
  await db.batch([
    remove,
    db.insert(s.eventHistory).values({
      id: newId("hist"),
      workspaceId: link.workspaceId,
      eventId: link.eventId,
      actorId: `public:${shift.email}`,
      resource: "registration",
      resourceId: registrationId,
      action: "deleted",
      summary: `Removed walk-in ${current.guest.name} through the shared event-day desk`,
      before: toPublicCheckInGuest(current.registration, current.guest) as unknown as Record<string, unknown>,
      after: null,
    }),
  ]);
  return true;
}

/** A private assignment link can change only the task, cue or shift it was issued for. */
async function setPublicAssignmentCompletion(token: string, action: AssignmentCompletionAction): Promise<PublicAssignmentPayload | null> {
  const [link] = await db.select().from(s.eventHistory)
    .where(and(eq(s.eventHistory.resource, "assignment-link"), eq(s.eventHistory.resourceId, token)))
    .limit(1);
  const linkDetails = link?.after;
  const assignmentId = linkDetails?.assignmentId;
  const email = linkDetails?.email;
  const kind = linkDetails?.kind;
  if (!link || !linkDetails || typeof assignmentId !== "string" || typeof email !== "string") return null;
  const completed = action === "complete";

  if (kind === "checklist") {
    await db.update(s.checklistItems)
      .set({ completed, updatedAt: new Date() })
      .where(and(
        eq(s.checklistItems.id, assignmentId),
        eq(s.checklistItems.eventId, link.eventId),
        eq(s.checklistItems.workspaceId, link.workspaceId),
        eq(s.checklistItems.assignedEmail, email),
        eq(s.checklistItems.completed, !completed),
      ));
  } else if (kind === "run-of-show") {
    await db.update(s.runOfShowItems)
      .set({ completed, updatedAt: new Date() })
      .where(and(
        eq(s.runOfShowItems.id, assignmentId),
        eq(s.runOfShowItems.eventId, link.eventId),
        eq(s.runOfShowItems.workspaceId, link.workspaceId),
        eq(s.runOfShowItems.assignedEmail, email),
        eq(s.runOfShowItems.completed, !completed),
      ));
  } else if (kind === "volunteer") {
    const [shift] = await db.select({
      status: s.volunteerShifts.status,
      statusBeforeCompletion: s.volunteerShifts.statusBeforeCompletion,
    }).from(s.volunteerShifts).where(and(
      eq(s.volunteerShifts.id, assignmentId),
      eq(s.volunteerShifts.eventId, link.eventId),
      eq(s.volunteerShifts.workspaceId, link.workspaceId),
      eq(s.volunteerShifts.email, email),
    )).limit(1);
    if (!shift) return null;
    const transition = volunteerCompletionTransition(action, shift.status, shift.statusBeforeCompletion);
    if (!transition) return publicAssignment(token);
    await db.update(s.volunteerShifts)
      .set({
        status: transition.status,
        statusBeforeCompletion: transition.previousStatus,
        updatedAt: new Date(),
      })
      .where(and(
        eq(s.volunteerShifts.id, assignmentId),
        eq(s.volunteerShifts.eventId, link.eventId),
        eq(s.volunteerShifts.workspaceId, link.workspaceId),
        eq(s.volunteerShifts.email, email),
        eq(s.volunteerShifts.status, shift.status),
      ));
  } else {
    return null;
  }
  return publicAssignment(token);
}

export async function completePublicAssignment(token: string): Promise<PublicAssignmentPayload | null> {
  return setPublicAssignmentCompletion(token, "complete");
}

/** Reopens an accidentally completed assignment without exposing the surrounding event. */
export async function reopenPublicAssignment(token: string): Promise<PublicAssignmentPayload | null> {
  return setPublicAssignmentCompletion(token, "reopen");
}

/* ------------------------------------------------------------- locations */

export const locations = {
  async list(ctx: RequestContext): Promise<Location[]> {
    const conditions = [eq(s.locations.workspaceId, ctx.workspaceId)];
    if (ctx.eventScopeId) {
      const [assignedEvent] = await db
        .select({ locationId: s.events.locationId })
        .from(s.events)
        .where(and(eq(s.events.workspaceId, ctx.workspaceId), eq(s.events.id, ctx.eventScopeId)))
        .limit(1);
      if (!assignedEvent?.locationId) return [];
      conditions.push(eq(s.locations.id, assignedEvent.locationId));
    }
    // eventCount computed, never stored: a counter column is a thing that drifts.
    const rows = await db
      .select({
        location: s.locations,
        eventCount: sql<number>`(select count(*) from ${s.events} where ${s.events.locationId} = ${s.locations.id})`,
      })
      .from(s.locations)
      .where(and(...conditions))
      .orderBy(asc(s.locations.name));
    return rows.map((row) => ({ ...map.toLocation(row.location), eventCount: Number(row.eventCount) }));
  },

  async get(ctx: RequestContext, id: string): Promise<Location | null> {
    const all = await locations.list(ctx);
    return all.find((row) => row.id === id) ?? null;
  },

  async create(ctx: RequestContext, body: Body): Promise<Location> {
    requireWorkspaceAccess(ctx);
    const id = newId("loc");
    await db.insert(s.locations).values({
      id,
      workspaceId: ctx.workspaceId,
      name: str(body, "name"),
      corporationName: str(body, "corporationName", ""),
      address: optStr(body, "address"),
      city: optStr(body, "city"),
      state: optStr(body, "state"),
      country: str(body, "country", "USA"),
      phone: optStr(body, "phone"),
    });
    const created = await locations.get(ctx, id);
    return created!;
  },

  async update(ctx: RequestContext, id: string, body: Body): Promise<Location> {
    requireWorkspaceAccess(ctx);
    const patch = patchFrom<Record<string, unknown>>(body, {
      name: (b) => str(b, "name"),
      corporationName: (b) => str(b, "corporationName", ""),
      address: (b) => optStr(b, "address"),
      city: (b) => optStr(b, "city"),
      state: (b) => optStr(b, "state"),
      country: (b) => str(b, "country", "USA"),
      phone: (b) => optStr(b, "phone"),
    });
    const updated = await db
      .update(s.locations)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(s.locations.id, id), eq(s.locations.workspaceId, ctx.workspaceId)))
      .returning({ id: s.locations.id });
    if (updated.length === 0) throw new HttpError(404, "That venue no longer exists.");
    return (await locations.get(ctx, id))!;
  },

  async remove(ctx: RequestContext, id: string): Promise<void> {
    requireRole(ctx, ["owner", "admin"]);
    requireWorkspaceAccess(ctx);
    const [{ total } = { total: 0 }] = await db
      .select({ total: count() })
      .from(s.events)
      .where(and(eq(s.events.locationId, id), eq(s.events.workspaceId, ctx.workspaceId)));
    if (Number(total) > 0) {
      throw new HttpError(409, "This venue still has events. Move or delete them first.");
    }
    await db.delete(s.locations).where(and(eq(s.locations.id, id), eq(s.locations.workspaceId, ctx.workspaceId)));
  },
};

/* -------------------------------------------------------------- guests */

function scopedGuestCondition(ctx: RequestContext) {
  if (!ctx.eventScopeId) return null;
  return inArray(
    s.guests.id,
    db
      .select({ guestId: s.registrations.guestId })
      .from(s.registrations)
      .where(eq(s.registrations.eventId, ctx.eventScopeId)),
  );
}

export const guests = {
  async list(ctx: RequestContext) {
    const conditions = [eq(s.guests.workspaceId, ctx.workspaceId)];
    const eventScope = scopedGuestCondition(ctx);
    if (eventScope) conditions.push(eventScope);
    const rows = await db
      .select()
      .from(s.guests)
      .where(and(...conditions))
      .orderBy(asc(s.guests.name));
    return rows.map(map.toGuest);
  },
  async create(ctx: RequestContext, body: Body) {
    const id = newId("att");
    const contact = optStr(body, "contact")?.trim() || null;
    try {
      await db.insert(s.guests).values({
        id,
        workspaceId: ctx.workspaceId,
        name: str(body, "name"),
        contact,
        notes: optStr(body, "notes"),
      });
    } catch (error) {
      // The unique index on (workspace, contact) is what makes this a real rule.
      if (isConstraintViolation(error, "guests_workspace_contact_idx")) {
        throw new HttpError(409, `Someone with the email ${contact} is already in your people list.`);
      }
      throw error;
    }
    const [row] = await db.select().from(s.guests).where(eq(s.guests.id, id)).limit(1);
    return map.toGuest(row!);
  },
  async update(ctx: RequestContext, id: string, body: Body) {
    const patch = patchFrom<Record<string, unknown>>(body, {
      name: (b) => str(b, "name"),
      contact: (b) => optStr(b, "contact")?.trim() || null,
      notes: (b) => optStr(b, "notes"),
    });
    const conditions = [eq(s.guests.id, id), eq(s.guests.workspaceId, ctx.workspaceId)];
    const eventScope = scopedGuestCondition(ctx);
    if (eventScope) conditions.push(eventScope);
    const updated = await db
      .update(s.guests)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(...conditions))
      .returning();
    if (updated.length === 0) throw new HttpError(404, "That person no longer exists.");
    return map.toGuest(updated[0]!);
  },
  async remove(ctx: RequestContext, id: string): Promise<void> {
    requireRole(ctx, ["owner", "admin"]);
    requireWorkspaceAccess(ctx);
    await db.delete(s.guests).where(and(eq(s.guests.id, id), eq(s.guests.workspaceId, ctx.workspaceId)));
  },
};

/* ---------------------------------------------------------- registrations */

async function joinRegistrations(where: ReturnType<typeof and>): Promise<RegistrationWithGuest[]> {
  const rows = await db
    .select({ registration: s.registrations, guest: s.guests, eventTitle: s.events.title, paddleNumber: s.auctionBidders.paddleNumber, bidderToken: s.auctionBidders.publicToken })
    .from(s.registrations)
    .innerJoin(s.events, eq(s.registrations.eventId, s.events.id))
    .leftJoin(s.guests, eq(s.registrations.guestId, s.guests.id))
    .leftJoin(s.auctionBidders, and(
      eq(s.auctionBidders.eventId, s.registrations.eventId),
      or(
        eq(s.auctionBidders.attendeeId, s.guests.id),
        and(isNotNull(s.guests.contact), eq(s.auctionBidders.email, s.guests.contact)),
      ),
    ))
    .where(where)
    .orderBy(desc(s.registrations.registeredAt));
  return rows.map((row) => ({
    ...map.toRegistration(row.registration, row.eventTitle),
    guest: row.guest ? map.toGuest(row.guest) : null,
    bidderAccess: row.paddleNumber && row.bidderToken ? { paddleNumber: row.paddleNumber, publicToken: row.bidderToken } : null,
  }));
}

/**
 * A guest-list category, normalised. Free text, so it is trimmed and bounded here rather
 * than trusted: the picker offers existing values back to the user, and an untrimmed
 * "VIP " would sit alongside "VIP" as a second, identical-looking category.
 */
function labelFrom(body: Body, key: string, limit = 60): string | null {
  const value = optStr(body, key);
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (trimmed.length > limit) throw new HttpError(400, `${key} must be ${limit} characters or fewer.`);
  return trimmed;
}

function importedFieldsFrom(body: Body, key = "importedFields"): ImportedSpreadsheetField[] {
  const value = body[key];
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) {
    throw new HttpError(400, `${key} must contain at most 100 spreadsheet columns.`);
  }
  return value.map((field, index) => {
    if (!field || typeof field !== "object" || Array.isArray(field)) {
      throw new HttpError(400, `${key}.${index} must be a spreadsheet field.`);
    }
    const record = field as Body;
    const label = str(record, "label").trim();
    const cell = optStr(record, "value") ?? "";
    if (label.length > 200) throw new HttpError(400, `${key}.${index}.label must be 200 characters or fewer.`);
    if (cell.length > 10_000) throw new HttpError(400, `${key}.${index}.value must be 10,000 characters or fewer.`);
    const questionId = optStr(record, "questionId");
    if (questionId && questionId.length > 200) throw new HttpError(400, "Question ID must be 200 characters or fewer.");
    return { label, value: cell, ...(questionId ? { questionId } : {}) };
  });
}

export const registrations = {
  list: (ctx: RequestContext) =>
    joinRegistrations(
      and(
        eq(s.registrations.workspaceId, ctx.workspaceId),
        ...(ctx.eventScopeId ? [eq(s.registrations.eventId, ctx.eventScopeId)] : []),
      ),
    ),
  async listForEvent(ctx: RequestContext, eventId: string) {
    await requireOwnedEvent(ctx, eventId);
    return joinRegistrations(and(eq(s.registrations.workspaceId, ctx.workspaceId), eq(s.registrations.eventId, eventId)));
  },

  async importGuests(ctx: RequestContext, body: Body): Promise<RegistrationWithGuest[]> {
    const rawRows = body.rows;
    if (!Array.isArray(rawRows) || rawRows.length === 0) {
      throw new HttpError(400, "rows must contain at least one guest.");
    }
    if (rawRows.length > 2_000) {
      throw new HttpError(400, "A single import can contain at most 2,000 rows.");
    }
    const rows = rawRows.map((row, index) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new HttpError(400, `rows.${index} must be a guest record.`);
      }
      return row as Body;
    });
    const eventId = str(rows[0]!, "eventId");
    if (rows.some((row) => str(row, "eventId") !== eventId)) {
      throw new HttpError(400, "Every imported guest must belong to the same event.");
    }
    const event = await events.get(ctx, eventId);
    if (!event) throw new HttpError(404, "That event no longer exists.");

    const parsed = rows.map((row, index) => {
      const name = str(row, "name").trim();
      if (!name) throw new HttpError(400, `rows.${index}.name is required.`);
      const contact = optStr(row, "contact")?.trim().toLowerCase() || null;
      if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
        throw new HttpError(400, `rows.${index}.contact must be a valid email address.`);
      }
      const status = optStr(row, "status") ?? "pending";
      if (!(REGISTRATION_STATUSES as readonly string[]).includes(status)) {
        throw new HttpError(400, `rows.${index}.status must be one of ${REGISTRATION_STATUSES.join(", ")}.`);
      }
      const quantity = positiveInt(row, "quantity");
      if (quantity > 10_000) throw new HttpError(400, `rows.${index}.quantity must be between 1 and 10,000.`);
      return {
        guestId: newId("att"),
        registrationId: newId("reg"),
        name,
        contact,
        notes: optStr(row, "notes"),
        status: status as Registration["status"],
        segment: labelFrom(row, "segment"),
        organization: labelFrom(row, "organization", 120),
        quantity,
        importedFields: importedFieldsFrom(row),
      };
    });

    const guestInsert = db.insert(s.guests).values(parsed.map((row) => ({
      id: row.guestId,
      workspaceId: ctx.workspaceId,
      name: row.name,
      contact: row.contact,
      notes: row.notes,
    }))).returning();
    const registrationInsert = db.insert(s.registrations).values(parsed.map((row) => ({
      id: row.registrationId,
      workspaceId: ctx.workspaceId,
      eventId,
      guestId: row.guestId,
      status: row.status,
      segment: row.segment,
      organization: row.organization,
      quantity: row.quantity,
      importedFields: row.importedFields,
    }))).returning();

    try {
      const [guestRows, registrationRows] = await db.batch([guestInsert, registrationInsert]);
      const guestsById = new Map(guestRows.map((row) => [row.id, row]));
      const registrationsById = new Map(registrationRows.map((row) => [row.id, row]));
      return parsed.map((row) => ({
        ...map.toRegistration(registrationsById.get(row.registrationId)!, event.title),
        guest: map.toGuest(guestsById.get(row.guestId)!),
      }));
    } catch (error) {
      if (isConstraintViolation(error, "guests_workspace_contact_idx")) {
        throw new HttpError(409, "One or more email addresses are already in your people list.");
      }
      if (isConstraintViolation(error, "registrations_event_capacity_check")) {
        throw new HttpError(409, `${event.title} is at capacity (${event.capacity}).`);
      }
      if (isConstraintViolation(error, "registrations_quantity_range")) {
        throw new HttpError(400, "quantity must be between 1 and 10,000.");
      }
      throw error;
    }
  },

  async create(ctx: RequestContext, body: Body): Promise<Registration> {
    const eventId = str(body, "eventId");
    const guestId = str(body, "guestId");

    const event = await events.get(ctx, eventId);
    if (!event) throw new HttpError(404, "That event no longer exists.");

    // Duplicate before capacity: telling someone already on the list that the event is
    // full is both wrong and unactionable. The unique index below still backs this up
    // against two concurrent requests.
    const [duplicate] = await db
      .select({ id: s.registrations.id })
      .from(s.registrations)
      .where(and(eq(s.registrations.eventId, eventId), eq(s.registrations.guestId, guestId)))
      .limit(1);
    if (duplicate) throw new HttpError(409, "That guest is already registered for this event.");

    const quantity = positiveInt(body, "quantity");
    if (quantity > 10_000) throw new HttpError(400, "quantity must be between 1 and 10,000.");
    if (event.capacity !== null && event.registrationCount + quantity > event.capacity) {
      throw new HttpError(409, `${event.title} is at capacity (${event.capacity}).`);
    }

    const id = newId("reg");
    try {
      await db.insert(s.registrations).values({
        id,
        workspaceId: ctx.workspaceId,
        eventId,
        guestId,
        status: (optStr(body, "status") ?? "pending") as "pending",
        segment: labelFrom(body, "segment"),
        organization: labelFrom(body, "organization", 120),
        quantity,
      });
    } catch (error) {
      if (isConstraintViolation(error, "registrations_event_guest_idx")) {
        throw new HttpError(409, "That guest is already registered for this event.");
      }
      if (isConstraintViolation(error, "registrations_event_capacity_check")) {
        throw new HttpError(409, `${event.title} is at capacity (${event.capacity}).`);
      }
      throw error;
    }
    const [row] = await db.select().from(s.registrations).where(eq(s.registrations.id, id)).limit(1);
    return map.toRegistration(row!, event.title);
  },

  async createWalkIn(ctx: RequestContext, eventId: string, body: Body): Promise<RegistrationWithGuest> {
    const event = await events.get(ctx, eventId);
    if (!event) throw new HttpError(404, "That event no longer exists.");
    if (event.capacity !== null && event.registrationCount >= event.capacity) {
      throw new HttpError(409, `${event.title} is at capacity (${event.capacity}).`);
    }

    const draft: WalkInRegistrationDraft = {
      name: str(body, "name").trim(),
      contact: str(body, "contact").trim(),
      segment: labelFrom(body, "segment"),
      organization: labelFrom(body, "organization", 120),
      checkInStation: labelFrom(body, "checkInStation", 80),
      checkInNotes: labelFrom(body, "checkInNotes", 500),
    };
    const [existingGuest] = await db
      .select({ id: s.guests.id })
      .from(s.guests)
      .where(and(eq(s.guests.workspaceId, ctx.workspaceId), eq(s.guests.contact, draft.contact)))
      .limit(1);
    if (existingGuest) {
      throw new HttpError(409, "That email is already in the people list. Search for the guest and check them in instead.");
    }
    const normalizedName = normalizeAttendeeName(draft.name);
    const [existingName] = await db.select({ name: s.guests.name })
      .from(s.registrations)
      .innerJoin(s.guests, eq(s.registrations.guestId, s.guests.id))
      .where(and(
        eq(s.registrations.eventId, eventId),
        eq(s.registrations.workspaceId, ctx.workspaceId),
        sql`${s.registrations.status} <> 'cancelled'`,
        sql`lower(regexp_replace(trim(${s.guests.name}), '\\s+', ' ', 'g')) = ${normalizedName}`,
      ))
      .limit(1);
    if (existingName) {
      throw new HttpError(409, `${existingName.name} is already on this guest list. Search for the existing guest and check them in instead.`);
    }

    const guestId = newId("att");
    const registrationId = newId("reg");
    const checkedInAt = new Date();
    const guestInsert = db
      .insert(s.guests)
      .values({
        id: guestId,
        workspaceId: ctx.workspaceId,
        name: draft.name,
        contact: draft.contact,
        notes: "Registered at event check-in.",
      })
      .returning();
    const registrationInsert = db
      .insert(s.registrations)
      .values({
        id: registrationId,
        workspaceId: ctx.workspaceId,
        eventId,
        guestId,
        status: "confirmed",
        segment: draft.segment?.trim() || "Walk-in",
        organization: draft.organization?.trim() || null,
        checkedInAt,
        checkInStation: draft.checkInStation?.trim() || null,
        checkInNotes: draft.checkInNotes?.trim() || "Registered on site.",
      })
      .returning();

    try {
      const [guestRows, registrationRows] = await db.batch([guestInsert, registrationInsert]);
      const guest = map.toGuest(guestRows[0]!);
      let bidderAccess: RegistrationWithGuest["bidderAccess"] = null;
      if (event.auctionPublicToken) {
        try {
          const allocation = await allocateAuctionBidder({
            workspaceId: ctx.workspaceId,
            eventId,
            name: draft.name,
            email: draft.contact.toLowerCase(),
            phone: null,
            householdId: null,
            attendeeId: guest.id,
            paymentMethodId: null,
            stripeCustomerId: null,
            autoChargeOptIn: false,
            checkedInAt,
            participantType: "gala",
            publicToken: crypto.randomUUID(),
            updateExisting: false,
          });
          bidderAccess = { paddleNumber: allocation.paddleNumber, publicToken: allocation.publicToken };
        } catch (allocationError) {
          await db.batch([
            db.delete(s.registrations).where(eq(s.registrations.id, registrationId)),
            db.delete(s.guests).where(eq(s.guests.id, guestId)),
          ]);
          throw allocationError;
        }
      }
      return { ...map.toRegistration(registrationRows[0]!, event.title), guest, bidderAccess };
    } catch (error) {
      if (isConstraintViolation(error, "guests_workspace_contact_idx")) {
        throw new HttpError(409, "That email is already in the people list. Search for the guest and check them in instead.");
      }
      if (isConstraintViolation(error, "registrations_event_capacity_check")) {
        throw new HttpError(409, `${event.title} is at capacity (${event.capacity}).`);
      }
      throw error;
    }
  },

  /**
   * Applies whichever of status and segment the client sent. One method rather than two
   * endpoints because they are edited from the same row and often in the same breath, and
   * because a patch that only assigns what it was given cannot blank the other field.
   */
  async update(ctx: RequestContext, id: string, body: Body): Promise<RegistrationWithGuest> {
    const patch: {
      status?: Registration["status"];
      segment?: string | null;
      organization?: string | null;
      quantity?: number;
      importedFields?: ImportedSpreadsheetField[];
      checkedInAt?: Date | null;
      checkInStation?: string | null;
      checkInNotes?: string | null;
      updatedAt: Date;
    } = { updatedAt: new Date() };
    if ("status" in body) {
      const status = str(body, "status");
      if (!(REGISTRATION_STATUSES as readonly string[]).includes(status)) {
        throw new HttpError(400, `status must be one of ${REGISTRATION_STATUSES.join(", ")}.`);
      }
      patch.status = status as Registration["status"];
    }
    if ("segment" in body) patch.segment = labelFrom(body, "segment");
    if ("organization" in body) patch.organization = labelFrom(body, "organization", 120);
    if ("quantity" in body) {
      patch.quantity = positiveInt(body, "quantity");
      if (patch.quantity > 10_000) throw new HttpError(400, "quantity must be between 1 and 10,000.");
    }
    if ("importedFields" in body) patch.importedFields = importedFieldsFrom(body);
    if ("checkedInAt" in body) {
      patch.checkedInAt = parseOptionalDate(body.checkedInAt, "checkedInAt");
      // Someone who arrives has accepted the invitation in the most concrete way.
      if (patch.checkedInAt) patch.status = "confirmed";
    }
    if ("checkInStation" in body) patch.checkInStation = labelFrom(body, "checkInStation", 80);
    if ("checkInNotes" in body) patch.checkInNotes = labelFrom(body, "checkInNotes", 500);

    const conditions = [eq(s.registrations.id, id), eq(s.registrations.workspaceId, ctx.workspaceId)];
    if (ctx.eventScopeId) conditions.push(eq(s.registrations.eventId, ctx.eventScopeId));
    const [existing] = await db
      .select({ guestId: s.registrations.guestId })
      .from(s.registrations)
      .where(and(...conditions))
      .limit(1);
    if (!existing) throw new HttpError(404, "That registration no longer exists.");

    const guestPatch: { name?: string; contact?: string | null; notes?: string | null; updatedAt: Date } = {
      updatedAt: patch.updatedAt,
    };
    if ("name" in body) {
      const name = str(body, "name").trim();
      if (!name) throw new HttpError(400, "name is required.");
      guestPatch.name = name;
    }
    if ("contact" in body) {
      const contact = optStr(body, "contact")?.trim().toLowerCase() || null;
      if (contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
        throw new HttpError(400, "contact must be a valid email address.");
      }
      guestPatch.contact = contact;
    }
    if ("notes" in body) guestPatch.notes = optStr(body, "notes")?.trim() || null;

    const registrationUpdate = db
      .update(s.registrations)
      .set(patch)
      .where(and(...conditions))
      .returning();
    const hasGuestPatch = "name" in body || "contact" in body || "notes" in body;
    try {
      if (hasGuestPatch) {
        const guestUpdate = db
          .update(s.guests)
          .set(guestPatch)
          .where(and(eq(s.guests.id, existing.guestId), eq(s.guests.workspaceId, ctx.workspaceId)))
          .returning();
        const [updatedRegistrations, updatedGuests] = await db.batch([registrationUpdate, guestUpdate]);
        if (updatedRegistrations.length === 0 || updatedGuests.length === 0) {
          throw new HttpError(404, "That registration no longer exists.");
        }
      } else {
        const updatedRegistrations = await registrationUpdate;
        if (updatedRegistrations.length === 0) throw new HttpError(404, "That registration no longer exists.");
      }
    } catch (error) {
      if (isConstraintViolation(error, "registrations_event_capacity_check")) {
        throw new HttpError(409, "This change would exceed the event capacity.");
      }
      if (isConstraintViolation(error, "registrations_quantity_range")) {
        throw new HttpError(400, "quantity must be between 1 and 10,000.");
      }
      if (isConstraintViolation(error, "guests_workspace_contact_idx")) {
        throw new HttpError(409, "That email address is already in your people list.");
      }
      throw error;
    }
    const [updated] = await joinRegistrations(
      and(eq(s.registrations.id, id), eq(s.registrations.workspaceId, ctx.workspaceId)),
    );
    if (!updated) throw new HttpError(404, "That registration no longer exists.");
    return updated;
  },

  async remove(ctx: RequestContext, id: string): Promise<void> {
    const conditions = [eq(s.registrations.id, id), eq(s.registrations.workspaceId, ctx.workspaceId)];
    if (ctx.eventScopeId) conditions.push(eq(s.registrations.eventId, ctx.eventScopeId));
    await db.delete(s.registrations).where(and(...conditions));
  },
};

/* ----------------------------------------------------------------- vendors */

/** Thread summaries for every vendor in one query, rather than one per vendor. */
async function vendorThreads(workspaceId: string) {
  const rows = await db
    .select({
      vendorId: s.vendorMessages.vendorId,
      lastMessage: sql<string | null>`(array_agg(${s.vendorMessages.body} order by ${s.vendorMessages.createdAt} desc))[1]`,
      lastMessageAt: sql<Date | null>`max(${s.vendorMessages.createdAt})`,
      lastDirection: sql<"inbound" | "outbound" | null>`(array_agg(${s.vendorMessages.direction}::text order by ${s.vendorMessages.createdAt} desc))[1]`,
      unreadCount: sql<number>`count(*) filter (where ${s.vendorMessages.direction} = 'inbound' and ${s.vendorMessages.isRead} = false)`,
    })
    .from(s.vendorMessages)
    .where(eq(s.vendorMessages.workspaceId, workspaceId))
    .groupBy(s.vendorMessages.vendorId);

  return new Map(
    rows.map((row) => [
      row.vendorId,
      {
        lastMessage: row.lastMessage,
        lastMessageAt: row.lastMessageAt ? new Date(row.lastMessageAt) : null,
        lastDirection: row.lastDirection,
        unreadCount: Number(row.unreadCount),
      },
    ]),
  );
}

export const vendors = {
  async list(ctx: RequestContext): Promise<Vendor[]> {
    const conditions = [eq(s.vendors.workspaceId, ctx.workspaceId)];
    if (ctx.eventScopeId) {
      conditions.push(
        inArray(
          s.vendors.id,
          db
            .select({ vendorId: s.eventVendors.vendorId })
            .from(s.eventVendors)
            .where(
              and(
                eq(s.eventVendors.workspaceId, ctx.workspaceId),
                eq(s.eventVendors.eventId, ctx.eventScopeId),
              ),
            ),
        ),
      );
    }
    const [rows, threads] = await Promise.all([
      db.select().from(s.vendors).where(and(...conditions)).orderBy(asc(s.vendors.name)),
      vendorThreads(ctx.workspaceId),
    ]);
    return rows.map((row) => map.toVendor(row, threads.get(row.id)));
  },
  async get(ctx: RequestContext, id: string): Promise<Vendor | null> {
    const all = await vendors.list(ctx);
    return all.find((row) => row.id === id) ?? null;
  },
  async create(ctx: RequestContext, body: Body): Promise<Vendor> {
    requireWorkspaceAccess(ctx);
    const eventId = optStr(body, "eventId");
    if (eventId) await requireOwnedEvent(ctx, eventId);
    if (body.clientChargeCents != null && !canManageClientPricing(ctx)) throw new HttpError(403, "Client pricing is restricted.");
    const requestId=optStr(body,"requestId");
    if(requestId&&!/^[a-f0-9-]{36}$/.test(requestId))throw new HttpError(400,"Invalid vendor submission. Reopen the form.");
    const id = requestId?`ven_${requestId.replaceAll("-","")}`:newId("ven");
    const prior=requestId?await vendors.get(ctx,id):null;
    if(prior){
      const matches = prior.name===str(body,"name") && prior.category===str(body,"category","Other") && (["description","contactEmail","contactPhone","website","logoUrl","city","state","country"] as const).every(key=>(prior[key]??null)===optStr(body,key));
      if(!matches)throw new HttpError(409,"This vendor submission was already saved. Open the existing vendor before changing it.");
      if(eventId){const existing=await eventVendors.list(ctx,eventId);const booking=existing.find(row=>row.vendorId===id);if(!booking)throw new HttpError(409,"This vendor was saved for a different event. Book the existing vendor on this event instead.");if(booking.feeCents!==optNonnegativeInt(body,"feeCents"))throw new HttpError(409,"This vendor booking was already saved with a different cost. Edit the existing booking.");}
      return prior;
    }
    const rating = body.rating;
    const insertVendor = db.insert(s.vendors).values({
      id,
      workspaceId: ctx.workspaceId,
      name: str(body, "name"),
      category: str(body, "category", "Other"),
      description: optStr(body, "description"),
      contactEmail: optStr(body, "contactEmail"),
      contactPhone: optStr(body, "contactPhone"),
      website: optStr(body, "website"),
      logoUrl: optStr(body, "logoUrl"),
      ratingTenths: typeof rating === "number" ? Math.round(rating * 10) : null,
      city: optStr(body, "city"),
      state: optStr(body, "state"),
      country: optStr(body, "country"),
    });
    if (eventId) {
      await db.batch([insertVendor, db.insert(s.eventVendors).values({
        id: newId("ev"), workspaceId: ctx.workspaceId, eventId, vendorId: id,
        feeCents: optNonnegativeInt(body,"feeCents"),
        clientChargeCents: optNonnegativeInt(body,"clientChargeCents"),
        notes: optStr(body,"description"),
        sortOrder: sql`(select coalesce(max(sort_order),0)+1 from event_vendors where event_id=${eventId} and workspace_id=${ctx.workspaceId})`,
      })]);
    } else await insertVendor;
    return (await vendors.get(ctx, id))!;
  },
  async update(ctx: RequestContext, id: string, body: Body): Promise<Vendor> {
    requireWorkspaceAccess(ctx);
    const patch = patchFrom<Record<string, unknown>>(body, {
      name: (b) => str(b, "name"),
      category: (b) => str(b, "category", "Other"),
      description: (b) => optStr(b, "description"),
      contactEmail: (b) => optStr(b, "contactEmail"),
      contactPhone: (b) => optStr(b, "contactPhone"),
      website: (b) => optStr(b, "website"),
      logoUrl: (b) => optStr(b, "logoUrl"),
      city: (b) => optStr(b, "city"),
      state: (b) => optStr(b, "state"),
      country: (b) => optStr(b, "country"),
    });
    if ("rating" in body) {
      patch.ratingTenths = typeof body.rating === "number" ? Math.round(body.rating * 10) : null;
    }
    if ("contactEmail" in body) {
      patch.portalToken = sql`case when ${s.vendors.contactEmail} is distinct from ${patch.contactEmail ?? null} then null else ${s.vendors.portalToken} end`;
    }
    const updated = await db
      .update(s.vendors)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(s.vendors.id, id), eq(s.vendors.workspaceId, ctx.workspaceId)))
      .returning({ id: s.vendors.id });
    if (updated.length === 0) throw new HttpError(404, "That vendor no longer exists.");
    return (await vendors.get(ctx, id))!;
  },
  async remove(ctx: RequestContext, id: string): Promise<void> {
    requireRole(ctx, ["owner", "admin"]);
    requireWorkspaceAccess(ctx);
    await db.delete(s.vendors).where(and(eq(s.vendors.id, id), eq(s.vendors.workspaceId, ctx.workspaceId)));
  },
};

export const vendorMessages = {
  async list(ctx: RequestContext, vendorId: string) {
    if (!(await vendors.get(ctx, vendorId))) throw new HttpError(404, "That vendor no longer exists.");
    const rows = await db
      .select()
      .from(s.vendorMessages)
      .where(and(eq(s.vendorMessages.workspaceId, ctx.workspaceId), eq(s.vendorMessages.vendorId, vendorId)))
      .orderBy(asc(s.vendorMessages.createdAt));
    return rows.map(map.toVendorMessage);
  },
  async create(ctx: RequestContext, vendorId: string, body: Body) {
    const vendor = await vendors.get(ctx, vendorId);
    if (!vendor) throw new HttpError(404, "That vendor no longer exists.");
    if (!vendor.contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendor.contactEmail)) throw new HttpError(409, "Add a valid contact email before messaging this vendor.");

    const id = newId("vm");
    const senderName = str(body, "senderName", "Beebizy");
    const subject = optStr(body, "subject");
    const content = str(body, "content");
    if (content.length > 10_000 || senderName.length > 120 || (subject?.length ?? 0) > 200) throw new HttpError(400, "This message is too long.");
    const eventId = optStr(body, "eventId");
    if (eventId) await requireOwnedEvent(ctx, eventId);
    const [portal] = await db.update(s.vendors).set({
      portalToken: sql`coalesce(${s.vendors.portalToken}, ${crypto.randomUUID()})`,
    }).where(and(eq(s.vendors.id, vendorId), eq(s.vendors.workspaceId, ctx.workspaceId)))
      .returning({ token: s.vendors.portalToken });
    await db.insert(s.vendorMessages).values({
      id,
      workspaceId: ctx.workspaceId,
      vendorId,
      eventId,
      direction: "outbound",
      senderName,
      subject,
      body: content,
      isRead: true,
    });

    const outcome = await notifyVendorMessage({
      to: vendor.contactEmail,
      vendorName: vendor.name,
      senderName,
      subject,
      message: content,
      url: `${appOrigin()}/vendor-conversation/${portal!.token}`,
    });
    await vendorMessages.markDelivered(id, outcome.status === "sent" ? null : outcome.reason);
    const [row] = await db.select().from(s.vendorMessages).where(eq(s.vendorMessages.id, id)).limit(1);
    return map.toVendorMessage(row!);
  },
  async markThreadRead(ctx: RequestContext, vendorId: string): Promise<void> {
    if (!(await vendors.get(ctx, vendorId))) throw new HttpError(404, "That vendor no longer exists.");
    await db
      .update(s.vendorMessages)
      .set({ isRead: true })
      .where(and(eq(s.vendorMessages.workspaceId, ctx.workspaceId), eq(s.vendorMessages.vendorId, vendorId)));
  },
  async markDelivered(id: string, error: string | null): Promise<void> {
    await db
      .update(s.vendorMessages)
      .set({ deliveredAt: error ? null : new Date(), deliveryError: error })
      .where(eq(s.vendorMessages.id, id));
  },
};

export async function publicVendorConversation(token: string): Promise<PublicVendorConversation | null> {
  const [vendor] = await db.select().from(s.vendors).where(eq(s.vendors.portalToken, token)).limit(1);
  if (!vendor) return null;
  const rows = await db.select({
    id: s.vendorMessages.id, direction: s.vendorMessages.direction, senderName: s.vendorMessages.senderName,
    subject: s.vendorMessages.subject, content: s.vendorMessages.body, createdAt: s.vendorMessages.createdAt,
  }).from(s.vendorMessages).where(and(eq(s.vendorMessages.vendorId, vendor.id), eq(s.vendorMessages.workspaceId, vendor.workspaceId)))
    .orderBy(desc(s.vendorMessages.createdAt)).limit(500);
  return { vendorName: vendor.name, messages: rows.reverse().map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })) };
}

export async function publicVendorReply(token: string, body: Body): Promise<void> {
  const [vendor] = await db.select().from(s.vendors).where(eq(s.vendors.portalToken, token)).limit(1);
  if (!vendor) throw new HttpError(404, "This conversation link is no longer active.");
  const content = str(body, "content").trim();
  if (content.length > 10_000) throw new HttpError(400, "Keep your message under 10,000 characters.");
  await db.insert(s.vendorMessages).values({
    id: newId("vm"), workspaceId: vendor.workspaceId, vendorId: vendor.id,
    direction: "inbound", senderName: vendor.name, body: content, isRead: false,
  });
}

/* ---------------------------------------------------------- requests for proposal */

function readRfpStatus(body: Body): Rfp["status"] {
  const value = str(body, "status", "draft");
  if (!(RFP_STATUSES as readonly string[]).includes(value)) throw new HttpError(400, "Choose a valid RFP status.");
  return value as Rfp["status"];
}

function readRfpTargetType(body: Body): Rfp["targetType"] {
  const value = str(body, "targetType", "vendor");
  if (!(RFP_TARGET_TYPES as readonly string[]).includes(value)) throw new HttpError(400, "Choose venue or vendor.");
  return value as Rfp["targetType"];
}

function readRfpEventType(body: Body): Rfp["eventType"] {
  const value = optStr(body, "eventType");
  if (value !== null && !(RFP_EVENT_TYPES as readonly string[]).includes(value)) {
    throw new HttpError(400, "Choose a valid event type.");
  }
  return value;
}

function requireValidRfpDraft(body: Body): void {
  const parsed = rfpDraftSchema.safeParse(body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Check the RFP details.");
}

const RFP_CONTENT_KEYS = new Set([
  "title", "targetType", "vendorCategory", "description", "eventType", "eventDate", "startTime", "endTime",
  "headcount", "roomBlockRequired", "roomsRequired", "checkInDate", "checkOutDate", "spaceRequirements",
  "foodBeverageSpendCents", "ancillarySpendCents", "ancillarySpendNotes", "city", "location", "budgetMinCents",
  "budgetMaxCents", "deadline", "requirements",
]);

async function requireRfp(ctx: RequestContext, eventId: string, rfpId: string) {
  const [row] = await db.select().from(s.rfps).where(and(
    eq(s.rfps.id, rfpId),
    eq(s.rfps.eventId, eventId),
    eq(s.rfps.workspaceId, ctx.workspaceId),
  )).limit(1);
  if (!row) throw new HttpError(404, "That RFP no longer exists.");
  return row;
}

export const rfps = {
  async list(ctx: RequestContext, eventId: string): Promise<RfpWithResponses[]> {
    await requireOwnedEvent(ctx, eventId);
    const rows = await db.select().from(s.rfps).where(and(
      eq(s.rfps.workspaceId, ctx.workspaceId),
      eq(s.rfps.eventId, eventId),
    )).orderBy(desc(s.rfps.createdAt));
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [responses, invitations] = await Promise.all([
      db.select().from(s.rfpResponses).where(and(
        eq(s.rfpResponses.workspaceId, ctx.workspaceId),
        inArray(s.rfpResponses.rfpId, ids),
      )).orderBy(asc(s.rfpResponses.createdAt)),
      db.select({ invitation: s.rfpInvitations, vendor: s.vendors })
        .from(s.rfpInvitations)
        .innerJoin(s.vendors, eq(s.rfpInvitations.vendorId, s.vendors.id))
        .where(and(
          eq(s.rfpInvitations.workspaceId, ctx.workspaceId),
          inArray(s.rfpInvitations.rfpId, ids),
        ))
        .orderBy(asc(s.rfpInvitations.sentAt)),
    ]);
    return rows.map((row) => ({
      ...map.toRfp(row),
      responses: responses.filter((response) => response.rfpId === row.id).map(map.toRfpResponse),
      invitations: invitations
        .filter(({ invitation }) => invitation.rfpId === row.id)
        .map(({ invitation, vendor }) => map.toRfpInvitation(invitation, vendor)),
    }));
  },

  async create(ctx: RequestContext, eventId: string, body: Body): Promise<Rfp> {
    await requireOwnedEvent(ctx, eventId);
    requireValidRfpDraft(body);
    if (!validRfpBudget(body)) throw new HttpError(400, "The maximum budget must be at least the minimum.");
    if (!validHotelRfp(body)) throw new HttpError(400, "Room blocks require a room count and check-out after check-in.");
    const id = newId("rfp");
    await db.insert(s.rfps).values({
      id,
      workspaceId: ctx.workspaceId,
      eventId,
      title: str(body, "title"),
      targetType: readRfpTargetType(body),
      vendorCategory: str(body, "vendorCategory", "Other"),
      description: optStr(body, "description"),
      eventType: readRfpEventType(body),
      eventDate: parseOptionalDate(body.eventDate, "eventDate"),
      startTime: optLocalTime(body, "startTime"),
      endTime: optLocalTime(body, "endTime"),
      headcount: optInt(body, "headcount"),
      roomBlockRequired: optBool(body, "roomBlockRequired") ?? false,
      roomsRequired: optInt(body, "roomsRequired"),
      checkInDate: parseOptionalDate(body.checkInDate, "checkInDate"),
      checkOutDate: parseOptionalDate(body.checkOutDate, "checkOutDate"),
      spaceRequirements: rfpSpaces(body),
      foodBeverageSpendCents: optInt(body, "foodBeverageSpendCents"),
      ancillarySpendCents: optInt(body, "ancillarySpendCents"),
      ancillarySpendNotes: optStr(body, "ancillarySpendNotes"),
      city: optStr(body, "city"),
      location: optStr(body, "location"),
      budgetMinCents: optInt(body, "budgetMinCents"),
      budgetMaxCents: optInt(body, "budgetMaxCents"),
      deadline: parseOptionalDate(body.deadline, "deadline"),
      requirements: optStr(body, "requirements"),
      status: readRfpStatus(body),
    });
    const [row] = await db.select().from(s.rfps).where(eq(s.rfps.id, id)).limit(1);
    return map.toRfp(row!);
  },

  async update(ctx: RequestContext, eventId: string, id: string, body: Body): Promise<Rfp> {
    const current = await requireRfp(ctx, eventId, id);
    if (Object.keys(body).some((key) => RFP_CONTENT_KEYS.has(key))) requireValidRfpDraft({ ...map.toRfp(current), ...body });
    if (!validRfpBudget({ ...current, ...body })) throw new HttpError(400, "The maximum budget must be at least the minimum.");
    if (!validHotelRfp({ ...current, ...body })) throw new HttpError(400, "Room blocks require a room count and check-out after check-in.");
    const patch = patchFrom<Record<string, unknown>>(body, {
      title: (b) => str(b, "title"),
      targetType: readRfpTargetType,
      vendorCategory: (b) => str(b, "vendorCategory", "Other"),
      description: (b) => optStr(b, "description"),
      eventType: readRfpEventType,
      eventDate: (b) => parseOptionalDate(b.eventDate, "eventDate"),
      startTime: (b) => optLocalTime(b, "startTime"),
      endTime: (b) => optLocalTime(b, "endTime"),
      headcount: (b) => optInt(b, "headcount"),
      roomBlockRequired: (b) => optBool(b, "roomBlockRequired") ?? false,
      roomsRequired: (b) => optInt(b, "roomsRequired"),
      checkInDate: (b) => parseOptionalDate(b.checkInDate, "checkInDate"),
      checkOutDate: (b) => parseOptionalDate(b.checkOutDate, "checkOutDate"),
      spaceRequirements: rfpSpaces,
      foodBeverageSpendCents: (b) => optInt(b, "foodBeverageSpendCents"),
      ancillarySpendCents: (b) => optInt(b, "ancillarySpendCents"),
      ancillarySpendNotes: (b) => optStr(b, "ancillarySpendNotes"),
      city: (b) => optStr(b, "city"),
      location: (b) => optStr(b, "location"),
      budgetMinCents: (b) => optInt(b, "budgetMinCents"),
      budgetMaxCents: (b) => optInt(b, "budgetMaxCents"),
      deadline: (b) => parseOptionalDate(b.deadline, "deadline"),
      requirements: (b) => optStr(b, "requirements"),
      status: readRfpStatus,
    });
    const [row] = await db.update(s.rfps).set({ ...patch, updatedAt: new Date() })
      .where(and(eq(s.rfps.id, id), eq(s.rfps.workspaceId, ctx.workspaceId)))
      .returning();
    return map.toRfp(row!);
  },

  async remove(ctx: RequestContext, eventId: string, id: string): Promise<void> {
    await requireRfp(ctx, eventId, id);
    await db.delete(s.rfps).where(and(eq(s.rfps.id, id), eq(s.rfps.workspaceId, ctx.workspaceId)));
  },

  async addResponse(ctx: RequestContext, eventId: string, rfpId: string, body: Body) {
    await requireRfp(ctx, eventId, rfpId);
    const id = newId("rfpres");
    await db.insert(s.rfpResponses).values({
      id,
      workspaceId: ctx.workspaceId,
      rfpId,
      vendorName: str(body, "vendorName"),
      contactName: optStr(body, "contactName"),
      contactEmail: optStr(body, "contactEmail"),
      contactPhone: optStr(body, "contactPhone"),
      quotedAmountCents: optInt(body, "quotedAmountCents"),
      notes: optStr(body, "notes"),
      status: str(body, "status", "received"),
    });
    const [row] = await db.select().from(s.rfpResponses).where(eq(s.rfpResponses.id, id)).limit(1);
    return map.toRfpResponse(row!);
  },

  async setResponseStatus(ctx: RequestContext, eventId: string, rfpId: string, responseId: string, status: string) {
    await requireRfp(ctx, eventId, rfpId);
    if (!(RFP_RESPONSE_STATUSES as readonly string[]).includes(status)) throw new HttpError(400, "Choose a valid response status.");
    const [row] = await db.update(s.rfpResponses).set({ status, updatedAt: new Date() }).where(and(
      eq(s.rfpResponses.id, responseId),
      eq(s.rfpResponses.rfpId, rfpId),
      eq(s.rfpResponses.workspaceId, ctx.workspaceId),
    )).returning();
    if (!row) throw new HttpError(404, "That proposal no longer exists.");
    return map.toRfpResponse(row);
  },

  async removeResponse(ctx: RequestContext, eventId: string, rfpId: string, responseId: string): Promise<void> {
    await requireRfp(ctx, eventId, rfpId);
    await db.delete(s.rfpResponses).where(and(
      eq(s.rfpResponses.id, responseId),
      eq(s.rfpResponses.rfpId, rfpId),
      eq(s.rfpResponses.workspaceId, ctx.workspaceId),
    ));
  },

  async inviteVendor(ctx: RequestContext, eventId: string, rfpId: string, vendorId: string) {
    const rfp = await requireRfp(ctx, eventId, rfpId);
    if (rfp.status === "closed") throw new HttpError(409, "Reopen this RFP before inviting vendors.");
    const [vendor, event] = await Promise.all([
      db.select().from(s.vendors).where(and(eq(s.vendors.id, vendorId), eq(s.vendors.workspaceId, ctx.workspaceId))).limit(1).then((rows) => rows[0]),
      events.get(ctx, eventId),
    ]);
    if (!vendor) throw new HttpError(404, "That vendor no longer exists.");
    if (!vendor.contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vendor.contactEmail)) throw new HttpError(409, "Add a valid contact email before sending this RFP.");
    if (!event) throw new HttpError(404, "That event no longer exists.");

    await db.insert(s.rfpInvitations).values({
      id: newId("rfpinv"), workspaceId: ctx.workspaceId, rfpId, vendorId,
      recipientEmail: vendor.contactEmail, publicToken: crypto.randomUUID(),
    }).onConflictDoUpdate({
      target: [s.rfpInvitations.rfpId, s.rfpInvitations.vendorId],
      set: {
        publicToken: sql`case when ${s.rfpInvitations.recipientEmail} is distinct from ${vendor.contactEmail} then ${crypto.randomUUID()} else ${s.rfpInvitations.publicToken} end`,
        recipientEmail: vendor.contactEmail,
      },
    });
    const [existing] = await db.select().from(s.rfpInvitations).where(and(
      eq(s.rfpInvitations.rfpId, rfpId),
      eq(s.rfpInvitations.vendorId, vendorId),
    )).limit(1);
    const invitationId = existing!.id;
    const publicToken = existing!.publicToken;

    const outcome = await notifyRfpInvitation({
      // Each explicit send is a new attempt; any provider retry of this attempt reuses its key.
      invitationId: `${invitationId}-${crypto.randomUUID()}`,
      to: vendor.contactEmail,
      vendorName: vendor.name,
      eventTitle: event.title,
      rfpTitle: rfp.title,
      deadline: rfp.deadline?.toISOString() ?? null,
      url: `${appOrigin()}/rfp/${publicToken}`,
    });
    const deliveryError = outcome.status === "sent" ? null : outcome.reason;
    const [invitation] = await db.update(s.rfpInvitations).set({
      recipientEmail: vendor.contactEmail,
      deliveredAt: deliveryError ? null : new Date(),
      deliveryError,
    }).where(eq(s.rfpInvitations.id, invitationId)).returning();
    if (rfp.status === "draft" && !deliveryError) await db.update(s.rfps).set({ status: "sent", updatedAt: new Date() }).where(eq(s.rfps.id, rfpId));
    return map.toRfpInvitation(invitation!, vendor);
  },
};

export async function publicRfp(token: string): Promise<PublicRfpPayload | null> {
  const [row] = await db.select({ invitation: s.rfpInvitations, rfp: s.rfps, event: s.events, vendor: s.vendors })
    .from(s.rfpInvitations)
    .innerJoin(s.rfps, eq(s.rfpInvitations.rfpId, s.rfps.id))
    .innerJoin(s.events, eq(s.rfps.eventId, s.events.id))
    .innerJoin(s.vendors, eq(s.rfpInvitations.vendorId, s.vendors.id))
    .where(eq(s.rfpInvitations.publicToken, token)).limit(1);
  if (!row || row.invitation.recipientEmail !== row.vendor.contactEmail || row.rfp.status === "closed" || row.event.status === "cancelled" || row.event.status === "completed") return null;
  const [response] = await db.select().from(s.rfpResponses).where(eq(s.rfpResponses.invitationId, row.invitation.id)).limit(1);
  return {
    rfp: map.toRfp(row.rfp),
    eventTitle: row.event.title,
    vendorName: row.vendor.name,
    response: response ? map.toRfpResponse(response) : null,
  };
}

export async function publicRfpResponse(token: string, body: Body) {
  const payload = await publicRfp(token);
  if (!payload) throw new HttpError(404, "This proposal link is no longer active.");
  const [invitation] = await db.select().from(s.rfpInvitations).where(eq(s.rfpInvitations.publicToken, token)).limit(1);
  if (!invitation) throw new HttpError(404, "This proposal link is no longer active.");
  const email = optStr(body, "contactEmail")?.trim().toLowerCase() ?? invitation.recipientEmail;
  const values = {
    vendorName: payload.vendorName,
    contactName: optStr(body, "contactName"),
    contactEmail: email,
    contactPhone: optStr(body, "contactPhone"),
    quotedAmountCents: optInt(body, "quotedAmountCents"),
    notes: optStr(body, "notes"),
    status: "received",
    updatedAt: new Date(),
  } as const;
  const [existing] = await db.select().from(s.rfpResponses).where(eq(s.rfpResponses.invitationId, invitation.id)).limit(1);
  if (existing) {
    return map.toRfpResponse(existing);
  }
  const id = newId("rfpres");
  await db.insert(s.rfpResponses).values({
    id,
    workspaceId: invitation.workspaceId,
    rfpId: invitation.rfpId,
    invitationId: invitation.id,
    ...values,
  }).onConflictDoNothing({ target: s.rfpResponses.invitationId });
  const [created] = await db.select().from(s.rfpResponses).where(eq(s.rfpResponses.invitationId, invitation.id)).limit(1);
  return map.toRfpResponse(created!);
}

/* -------------------------------------------------- event-scoped resources */

/**
 * One implementation for every event subcollection. They differ only in their table, their
 * mapper, and how a body becomes a row — so that is all each entry supplies.
 */
function eventScoped<Entity>(config: {
  table: never;
  mapper: (row: never) => Entity;
  insert: (ctx: RequestContext, eventId: string, body: Body, sortOrder: number) => Record<string, unknown>;
  patch: Record<string, (body: Body) => unknown>;
  idPrefix: string;
  order?: "sortOrder" | "runOfShow" | "lotNumber" | "createdAt";
  historyResource?: HistoryResource;
  /**
   * Runs after a successful write, for side effects that must not be able to fail it —
   * notifying an assignee, for instance. Awaited so the request does not return before it
   * settles, but its own errors are swallowed by the implementer, not thrown here.
   */
  afterWrite?: (ctx: RequestContext, eventId: string, after: Entity, before: Entity | null) => Promise<void>;
  /** Validates related records and tenant ownership before create or patch. */
  beforeWrite?: (ctx: RequestContext, eventId: string, body: Body, current: Entity | null) => Promise<void>;
}) {
  const table = config.table as unknown as typeof s.checklistItems;
  const orderColumns = () => {
    switch (config.order) {
      case "runOfShow":
        return runOfShowOrderColumns();
      case "lotNumber":
        return [asc(s.auctionItems.lotNumber)];
      case "createdAt":
        return [asc(table.createdAt)];
      default:
        return [asc(table.sortOrder)];
    }
  };

  return {
    async list(ctx: RequestContext, eventId: string): Promise<Entity[]> {
      await requireOwnedEvent(ctx, eventId);
      const rows = await db
        .select()
        .from(table)
        .where(and(eq(table.workspaceId, ctx.workspaceId), eq(table.eventId, eventId)))
        .orderBy(...orderColumns());
      return rows.map((row) => config.mapper(row as never));
    },

    async create(ctx: RequestContext, eventId: string, body: Body): Promise<Entity> {
      await requireOwnedEvent(ctx, eventId);
      await config.beforeWrite?.(ctx, eventId, body, null);
      const [{ maxOrder } = { maxOrder: 0 }] = await db
        .select({ maxOrder: sql<number>`coalesce(max(${table.sortOrder}), 0)` })
        .from(table)
        .where(eq(table.eventId, eventId));

      const id = newId(config.idPrefix);
      const values: Record<string, unknown> = {
        ...config.insert(ctx, eventId, body, Number(maxOrder) + 1),
        id,
        createdAt: new Date(),
      };
      const insert = db.insert(table).values(values as never);
      if (config.historyResource) {
        await db.batch([
          insert,
          db.insert(s.eventHistory).values(
            historyValues(ctx, {
              eventId,
              resource: config.historyResource,
              resourceId: id,
              action: "created",
              before: null,
              after: config.mapper(values as never) as Record<string, unknown>,
            }),
          ),
        ]);
      } else {
        await insert;
      }
      const [row] = await db.select().from(table).where(eq(table.id, id)).limit(1);
      const created = config.mapper(row as never);
      await config.afterWrite?.(ctx, eventId, created, null);
      return created;
    },

    async update(ctx: RequestContext, eventId: string, id: string, body: Body): Promise<Entity> {
      await requireOwnedEvent(ctx, eventId);
      let currentRow: typeof table.$inferSelect | null = null;
      let previous: Entity | null = null;
      if (config.beforeWrite || config.historyResource || config.afterWrite) {
        const [current] = await db
          .select()
          .from(table)
          .where(and(eq(table.id, id), eq(table.workspaceId, ctx.workspaceId), eq(table.eventId, eventId)))
          .limit(1);
        if (!current) throw new HttpError(404, "That record no longer exists.");
        currentRow = current;
        previous = config.mapper(current as never);
      }
      await config.beforeWrite?.(ctx, eventId, body, previous);
      const patch = patchFrom<Record<string, unknown>>(body, config.patch);
      const updatedAt = new Date();
      const buildUpdate = () =>
        db
          .update(table)
          .set({ ...patch, updatedAt } as never)
          .where(and(eq(table.id, id), eq(table.workspaceId, ctx.workspaceId), eq(table.eventId, eventId)))
          .returning();
      let updated;
      // The prior row is read when history needs it, and also when a post-write hook does
      // — notifying on assignment requires knowing whether the assignee actually changed.
      if (config.historyResource || config.afterWrite) {
        const current = currentRow!;
        const before = previous as Record<string, unknown>;
        [updated] = config.historyResource
          ? await db.batch([
          buildUpdate(),
          db.insert(s.eventHistory).values(
            historyValues(ctx, {
              eventId,
              resource: config.historyResource,
              resourceId: id,
              action: "updated",
              before,
              after: config.mapper({ ...current, ...patch, updatedAt } as never) as Record<string, unknown>,
            }),
          ),
        ])
          : [await buildUpdate()];
      } else {
        updated = await buildUpdate();
      }
      if (updated.length === 0) throw new HttpError(404, "That record no longer exists.");
      const after = config.mapper(updated[0] as never);
      await config.afterWrite?.(ctx, eventId, after, previous);
      return after;
    },

    async remove(ctx: RequestContext, eventId: string, id: string): Promise<void> {
      await requireOwnedEvent(ctx, eventId);
      const remove = db
        .delete(table)
        .where(and(eq(table.id, id), eq(table.workspaceId, ctx.workspaceId), eq(table.eventId, eventId)))
        .returning({ id: table.id });
      let deleted;
      if (config.historyResource) {
        const [current] = await db
          .select()
          .from(table)
          .where(and(eq(table.id, id), eq(table.workspaceId, ctx.workspaceId), eq(table.eventId, eventId)))
          .limit(1);
        if (!current) throw new HttpError(404, "That record no longer exists.");
        [deleted] = await db.batch([
          remove,
          db.insert(s.eventHistory).values(
            historyValues(ctx, {
              eventId,
              resource: config.historyResource,
              resourceId: id,
              action: "deleted",
              before: config.mapper(current as never) as Record<string, unknown>,
              after: null,
            }),
          ),
        ]);
      } else {
        deleted = await remove;
      }
      if (deleted.length === 0) throw new HttpError(404, "That record no longer exists.");
    },
  };
}

const scope = (ctx: RequestContext, eventId: string) => ({ workspaceId: ctx.workspaceId, eventId });

const optionalEmail = (body: Body, key: string): string | null => {
  const email = labelFrom(body, key, 320)?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, `${key} must be a valid email address.`);
  }
  return email;
};

async function createAssignmentAccess(
  ctx: RequestContext,
  eventId: string,
  assignment: { kind: "checklist" | "run-of-show" | "volunteer"; id: string; email: string },
): Promise<string> {
  const token = `assignment_${crypto.randomUUID().replaceAll("-", "")}`;
  await db.insert(s.eventHistory).values({
    id: newId("hist"),
    workspaceId: ctx.workspaceId,
    eventId,
    actorId: ctx.userId,
    resource: "assignment-link",
    resourceId: token,
    action: "created",
    summary: "Created a secure assignment link",
    before: null,
    after: { kind: assignment.kind, assignmentId: assignment.id, email: assignment.email },
  });
  return `${appOrigin()}/assignment/${token}`;
}

async function notifyChecklistAssignment(
  ctx: RequestContext,
  eventId: string,
  after: ChecklistItem,
  before: ChecklistItem | null,
): Promise<void> {
  if (!after.assignedEmail || after.assignedEmail === before?.assignedEmail) return;
  try {
    const event = await events.get(ctx, eventId);
    if (!event) return;
    const url = await createAssignmentAccess(ctx, eventId, {
      kind: "checklist",
      id: after.id,
      email: after.assignedEmail,
    });
    await notifyWorkAssignment({
      assignmentId: after.id,
      kind: "Checklist",
      to: after.assignedEmail,
      assigneeName: after.assignedTo ?? after.assignedEmail,
      eventTitle: event.title,
      title: after.title,
      timing: after.dueDate
        ? `Due ${new Date(after.dueDate).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })}`
        : "No due date",
      url,
    });
  } catch (error) {
    console.warn("CHECKLIST_ASSIGNMENT_NOTIFICATION_FAILED", after.id, error instanceof Error ? error.message : String(error));
  }
}

async function notifyRunOfShowAssignment(
  ctx: RequestContext,
  eventId: string,
  after: RunOfShowItem,
  before: RunOfShowItem | null,
): Promise<void> {
  if (!after.assignedEmail || after.assignedEmail === before?.assignedEmail) return;
  try {
    const event = await events.get(ctx, eventId);
    if (!event) return;
    const url = await createAssignmentAccess(ctx, eventId, {
      kind: "run-of-show",
      id: after.id,
      email: after.assignedEmail,
    });
    await notifyWorkAssignment({
      assignmentId: after.id,
      kind: "Run of show",
      to: after.assignedEmail,
      assigneeName: after.responsible ?? after.assignedEmail,
      eventTitle: event.title,
      title: after.title,
      timing: `Day ${after.dayNumber} at ${after.startTime}`,
      url,
    });
  } catch (error) {
    console.warn("RUN_OF_SHOW_ASSIGNMENT_NOTIFICATION_FAILED", after.id, error instanceof Error ? error.message : String(error));
  }
}

async function notifyInternalVolunteerAssignment(
  ctx: RequestContext,
  eventId: string,
  after: VolunteerShift,
  before: VolunteerShift | null,
): Promise<void> {
  if (!after.email || after.email === before?.email) return;
  try {
    const event = await events.get(ctx, eventId);
    if (!event) return;
    const url = await createAssignmentAccess(ctx, eventId, {
      kind: "volunteer",
      id: after.id,
      email: after.email,
    });
    await notifyVolunteerAssignment({
      to: after.email,
      volunteerName: after.name,
      role: after.role,
      eventTitle: event.title,
      dayNumber: after.dayNumber,
      startTime: after.startTime,
      endTime: after.endTime,
      url,
    });
  } catch (error) {
    console.warn("VOLUNTEER_ASSIGNMENT_NOTIFICATION_FAILED", after.id, error instanceof Error ? error.message : String(error));
  }
}

async function notifyCheckInStationAssignment(
  ctx: RequestContext,
  eventId: string,
  after: CheckInStation,
  before: CheckInStation | null,
): Promise<void> {
  if (!after.leadVolunteerId || after.leadVolunteerId === before?.leadVolunteerId) return;
  try {
    const [volunteer] = await db.select().from(s.volunteerShifts).where(and(
      eq(s.volunteerShifts.id, after.leadVolunteerId),
      eq(s.volunteerShifts.eventId, eventId),
      eq(s.volunteerShifts.workspaceId, ctx.workspaceId),
      sql`${s.volunteerShifts.status} <> 'cancelled'`,
    )).limit(1);
    if (!volunteer?.email) return;
    const event = await events.get(ctx, eventId);
    if (!event) return;
    const url = await createAssignmentAccess(ctx, eventId, {
      kind: "volunteer",
      id: volunteer.id,
      email: volunteer.email,
    });
    await notifyVolunteerAssignment({
      to: volunteer.email,
      volunteerName: volunteer.name,
      role: `${after.name}: ${after.lane}`,
      eventTitle: event.title,
      dayNumber: volunteer.dayNumber,
      startTime: volunteer.startTime,
      endTime: volunteer.endTime,
      url,
    });
  } catch (error) {
    console.warn("CHECK_IN_STATION_NOTIFICATION_FAILED", after.id, error instanceof Error ? error.message : String(error));
  }
}

export const checklist = eventScoped({
  table: s.checklistItems as never,
  mapper: map.toChecklistItem as never,
  idPrefix: "cl",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    title: str(body, "title"),
    description: optStr(body, "description"),
    completed: Boolean(body.completed),
    dueDate: parseOptionalDate(body.dueDate, "dueDate"),
    assignedTo: optStr(body, "assignedTo"),
    assignedEmail: optionalEmail(body, "assignedEmail"),
    vendorId: optStr(body, "vendorId"),
    category: str(body, "category", "General"),
    sortOrder,
  }),
  patch: {
    title: (b) => str(b, "title"),
    description: (b) => optStr(b, "description"),
    completed: (b) => Boolean(b.completed),
    dueDate: (b) => parseOptionalDate(b.dueDate, "dueDate"),
    assignedTo: (b) => optStr(b, "assignedTo"),
    assignedEmail: (b) => optionalEmail(b, "assignedEmail"),
    vendorId: (b) => optStr(b, "vendorId"),
    category: (b) => str(b, "category", "General"),
    sortOrder: (b) => optInt(b, "sortOrder") ?? 0,
  },
  beforeWrite: async (ctx, _eventId, body) => {
    if (!("vendorId" in body) || body.vendorId === null || body.vendorId === "") return;
    const vendorId = str(body, "vendorId");
    const [vendor] = await db.select({ id: s.vendors.id }).from(s.vendors).where(and(
      eq(s.vendors.id, vendorId),
      eq(s.vendors.workspaceId, ctx.workspaceId),
    )).limit(1);
    if (!vendor) throw new HttpError(400, "That vendor is not available in this workspace.");
  },
  afterWrite: notifyChecklistAssignment,
});

export const checkInStations = eventScoped({
  table: s.checkInStations as never,
  mapper: map.toCheckInStation as never,
  idPrefix: "station",
  historyResource: "check-in-station",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    name: labelFrom(body, "name", 80) ?? str(body, "name"),
    lane: labelFrom(body, "lane", 120) ?? str(body, "lane"),
    leadVolunteerId: optStr(body, "leadVolunteerId"),
    lead: labelFrom(body, "lead", 120),
    deviceCount: Math.max(0, optInt(body, "deviceCount") ?? 1),
    notes: labelFrom(body, "notes", 500),
    sortOrder,
  }),
  patch: {
    name: (b) => labelFrom(b, "name", 80) ?? str(b, "name"),
    lane: (b) => labelFrom(b, "lane", 120) ?? str(b, "lane"),
    leadVolunteerId: (b) => optStr(b, "leadVolunteerId"),
    lead: (b) => labelFrom(b, "lead", 120),
    deviceCount: (b) => Math.max(0, optInt(b, "deviceCount") ?? 0),
    notes: (b) => labelFrom(b, "notes", 500),
    sortOrder: (b) => optInt(b, "sortOrder") ?? 0,
  },
  beforeWrite: async (ctx, eventId, body, current) => {
    const station = current as CheckInStation | null;
    const volunteerId = "leadVolunteerId" in body ? optStr(body, "leadVolunteerId") : station?.leadVolunteerId;
    if (!volunteerId) {
      if ("leadVolunteerId" in body) body.lead = null;
      return;
    }
    const [volunteer] = await db.select({ id: s.volunteerShifts.id, name: s.volunteerShifts.name }).from(s.volunteerShifts).where(and(
      eq(s.volunteerShifts.id, volunteerId),
      eq(s.volunteerShifts.eventId, eventId),
      eq(s.volunteerShifts.workspaceId, ctx.workspaceId),
      sql`${s.volunteerShifts.status} <> 'cancelled'`,
    )).limit(1);
    if (!volunteer) throw new HttpError(400, "That volunteer is not available for this event.");
    const duplicateConditions = [
      eq(s.checkInStations.eventId, eventId),
      eq(s.checkInStations.workspaceId, ctx.workspaceId),
      eq(s.checkInStations.leadVolunteerId, volunteer.id),
    ];
    if (station) duplicateConditions.push(ne(s.checkInStations.id, station.id));
    const [alreadyAssigned] = await db.select({ name: s.checkInStations.name })
      .from(s.checkInStations)
      .where(and(...duplicateConditions))
      .limit(1);
    if (alreadyAssigned) throw new HttpError(409, `${volunteer.name} is already assigned to ${alreadyAssigned.name}.`);
    body.leadVolunteerId = volunteer.id;
    body.lead = volunteer.name;
  },
  afterWrite: notifyCheckInStationAssignment,
});

const runOfShowBase = eventScoped({
  table: s.runOfShowItems as never,
  mapper: map.toRunOfShowItem as never,
  idPrefix: "ros",
  historyResource: "run-of-show",
  order: "runOfShow",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    dayNumber: positiveInt(body, "dayNumber"),
    startTime: str(body, "startTime"),
    durationMinutes: optInt(body, "duration"),
    title: str(body, "title"),
    description: optStr(body, "description"),
    responsible: optStr(body, "responsible"),
    assignedEmail: optionalEmail(body, "assignedEmail"),
    completed: Boolean(body.completed),
    sortOrder,
  }),
  patch: {
    dayNumber: (b) => positiveInt(b, "dayNumber"),
    startTime: (b) => str(b, "startTime"),
    durationMinutes: (b) => optInt(b, "duration"),
    title: (b) => str(b, "title"),
    description: (b) => optStr(b, "description"),
    responsible: (b) => optStr(b, "responsible"),
    assignedEmail: (b) => optionalEmail(b, "assignedEmail"),
    completed: (b) => Boolean(b.completed),
  },
  afterWrite: notifyRunOfShowAssignment,
});

export const runOfShow = {
  ...runOfShowBase,
  async reorder(ctx: RequestContext, eventId: string, dayNumber: number, orderedIds: string[]): Promise<RunOfShowItem[]> {
    await requireOwnedEvent(ctx, eventId);
    if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 365) {
      throw new HttpError(400, "Choose a valid event day before reordering cues.");
    }
    if (orderedIds.length > 2_000) throw new HttpError(400, "A Run of Show day cannot contain more than 2,000 cues.");
    const rows = await db.select().from(s.runOfShowItems).where(and(
      eq(s.runOfShowItems.workspaceId, ctx.workspaceId),
      eq(s.runOfShowItems.eventId, eventId),
      eq(s.runOfShowItems.dayNumber, dayNumber),
    )).orderBy(...runOfShowOrderColumns());
    if (!validRunOfShowOrder(rows.map((cue) => cue.id), orderedIds)) {
      throw new HttpError(409, "The Run of Show changed while it was being reordered. Refresh and try again.");
    }
    if (rows.length === 0) return [];
    const now = new Date();
    const rowById = new Map(rows.map((row) => [row.id, row]));
    const patches = orderedIds.map((id, index) => ({ id, sortOrder: index + 1 }));
    const values = sql.join(patches.map((patch) => sql`(${patch.id}::text, ${patch.sortOrder}::integer)`), sql`, `);
    const reorder = db.execute(sql`
      update run_of_show_items cue
      set sort_order = ordered.sort_order, updated_at = ${now}
      from (values ${values}) as ordered(id, sort_order)
      where cue.id = ordered.id
        and cue.workspace_id = ${ctx.workspaceId}
        and cue.event_id = ${eventId}
        and cue.day_number = ${dayNumber}
    `);
    const historyRows = patches.flatMap((patch) => {
      const before = rowById.get(patch.id);
      if (!before || before.sortOrder === patch.sortOrder) return [];
      return [historyValues(ctx, {
        eventId,
        resource: "run-of-show",
        resourceId: patch.id,
        action: "updated",
        before: map.toRunOfShowItem(before) as unknown as Record<string, unknown>,
        after: map.toRunOfShowItem({ ...before, sortOrder: patch.sortOrder, updatedAt: now }) as unknown as Record<string, unknown>,
      })];
    });
    if (historyRows.length > 0) {
      await db.batch([reorder, db.insert(s.eventHistory).values(historyRows)]);
    } else {
      await reorder;
    }
    return (await runOfShowBase.list(ctx, eventId)).filter((cue) => cue.dayNumber === dayNumber);
  },
};

const localTime = (body: Body, key: string): string => {
  const value = str(body, key).trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new HttpError(400, `${key} must use HH:mm.`);
  return value;
};

const volunteerStatus = (body: Body): VolunteerShift["status"] => {
  const value = str(body, "status", "scheduled");
  if (!(VOLUNTEER_STATUSES as readonly string[]).includes(value)) {
    throw new HttpError(400, `status must be one of ${VOLUNTEER_STATUSES.join(", ")}.`);
  }
  return value as VolunteerShift["status"];
};

const volunteerDayNumber = (body: Body): number => {
  const value = body.dayNumber;
  if (value === null || value === undefined || value === "") return 1;
  const text = String(value).trim();
  if (!/^\d{1,3}$/.test(text)) throw new HttpError(400, "dayNumber must be a whole number from 1 to 365.");
  const parsed = Number(text);
  if (parsed < 1 || parsed > 365) throw new HttpError(400, "dayNumber must be a whole number from 1 to 365.");
  return parsed;
};

export const volunteerNeeds = eventScoped({
  table: s.volunteerNeeds as never,
  mapper: map.toVolunteerNeed as never,
  idPrefix: "vneed",
  order: "sortOrder",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    dayNumber: volunteerDayNumber(body),
    role: labelFrom(body, "role", 120) ?? str(body, "role"),
    startTime: localTime(body, "startTime"),
    endTime: localTime(body, "endTime"),
    requiredCount: Math.min(500, positiveInt(body, "requiredCount")),
    notes: labelFrom(body, "notes", 1_000),
    signupOpen: body.signupOpen === undefined ? true : Boolean(body.signupOpen),
    sortOrder,
  }),
  patch: {
    dayNumber: (b) => volunteerDayNumber(b),
    role: (b) => labelFrom(b, "role", 120) ?? str(b, "role"),
    startTime: (b) => localTime(b, "startTime"),
    endTime: (b) => localTime(b, "endTime"),
    requiredCount: (b) => Math.min(500, positiveInt(b, "requiredCount")),
    notes: (b) => labelFrom(b, "notes", 1_000),
    signupOpen: (b) => Boolean(b.signupOpen),
    sortOrder: (b) => optInt(b, "sortOrder") ?? 0,
  },
});

export const volunteers = eventScoped({
  table: s.volunteerShifts as never,
  mapper: map.toVolunteerShift as never,
  idPrefix: "vol",
  historyResource: "volunteer",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    needId: optStr(body, "needId"),
    dayNumber: volunteerDayNumber(body),
    name: labelFrom(body, "name", 120) ?? str(body, "name"),
    email: optionalEmail(body, "email"),
    phone: labelFrom(body, "phone", 60),
    role: labelFrom(body, "role", 120) ?? str(body, "role"),
    startTime: localTime(body, "startTime"),
    endTime: localTime(body, "endTime"),
    status: volunteerStatus(body),
    notes: labelFrom(body, "notes", 1_000),
    sortOrder,
  }),
  patch: {
    needId: (b) => optStr(b, "needId"),
    dayNumber: (b) => volunteerDayNumber(b),
    name: (b) => labelFrom(b, "name", 120) ?? str(b, "name"),
    email: (b) => optionalEmail(b, "email"),
    phone: (b) => labelFrom(b, "phone", 60),
    role: (b) => labelFrom(b, "role", 120) ?? str(b, "role"),
    startTime: (b) => localTime(b, "startTime"),
    endTime: (b) => localTime(b, "endTime"),
    status: (b) => volunteerStatus(b),
    notes: (b) => labelFrom(b, "notes", 1_000),
    sortOrder: (b) => optInt(b, "sortOrder") ?? 0,
  },
  beforeWrite: async (ctx, eventId, body, current) => {
    const currentShift = current as VolunteerShift | null;
    const effectiveNeedId = "needId" in body ? optStr(body, "needId") : currentShift?.needId;
    if (!effectiveNeedId) return;
    const [need] = await db.select().from(s.volunteerNeeds).where(and(
      eq(s.volunteerNeeds.id, effectiveNeedId),
      eq(s.volunteerNeeds.eventId, eventId),
      eq(s.volunteerNeeds.workspaceId, ctx.workspaceId),
    )).limit(1);
    if (!need) throw new HttpError(400, "That staffing requirement is not available for this event.");
    body.needId = need.id;
    body.dayNumber = need.dayNumber;
    body.role = need.role;
    body.startTime = need.startTime;
    body.endTime = need.endTime;
  },
  afterWrite: notifyInternalVolunteerAssignment,
});

export const budget = eventScoped({
  table: s.budgetItems as never,
  mapper: map.toBudgetItem as never,
  idPrefix: "bud",
  historyResource: "budget",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    name: str(body, "name"),
    category: str(body, "category", "General"),
    type: str(body, "type"),
    estimatedCents: optInt(body, "estimatedCents") ?? 0,
    actualCents: optInt(body, "actualCents"),
    notes: optStr(body, "notes"),
    sortOrder,
  }),
  patch: {
    name: (b) => str(b, "name"),
    category: (b) => str(b, "category", "General"),
    type: (b) => str(b, "type"),
    estimatedCents: (b) => optInt(b, "estimatedCents") ?? 0,
    actualCents: (b) => optInt(b, "actualCents"),
    notes: (b) => optStr(b, "notes"),
  },
});

const depositStatus = (body: Body): Deposit["status"] => {
  const value = str(body, "status", "pending");
  if (!(DEPOSIT_STATUSES as readonly string[]).includes(value)) {
    throw new HttpError(400, `status must be one of ${DEPOSIT_STATUSES.join(", ")}.`);
  }
  return value as Deposit["status"];
};

const depositAmount = (body: Body): number => {
  const value = optInt(body, "amountCents") ?? 0;
  if (value < 0) throw new HttpError(400, "amountCents cannot be negative.");
  return value;
};

const optionalDepositAmount = (body: Body, key: string): number | null => {
  const value = optInt(body, key);
  if (value !== null && value < 0) throw new HttpError(400, `${key} cannot be negative.`);
  return value;
};

const depositAmounts = (body: Body) => {
  const amountCents = depositAmount(body);
  const totalAmountCents = optionalDepositAmount(body, "totalAmountCents");
  if (totalAmountCents !== null && amountCents > totalAmountCents) {
    throw new HttpError(400, "The deposit cannot be greater than the total vendor cost.");
  }
  return { amountCents, totalAmountCents };
};

const paymentPlanTotal = (body: Body): number => {
  const value = optInt(body, "totalAmountCents") ?? 0;
  if (value < 0) throw new HttpError(400, "totalAmountCents cannot be negative.");
  return value;
};

const normalizedVendorKey = (value: string) => value.trim().toLocaleLowerCase();
const vendorFinalStatus = (body: Body): VendorPaymentPlan["finalStatus"] => {
  const value = str(body, "finalStatus", "unpaid");
  if (value !== "unpaid" && value !== "paid") throw new HttpError(400, "finalStatus must be unpaid or paid.");
  return value;
};

async function paidDepositsForPlan(
  ctx: RequestContext,
  eventId: string,
  paymentPlanId: string,
  excludeId?: string,
): Promise<number> {
  const conditions = [
    eq(s.deposits.workspaceId, ctx.workspaceId),
    eq(s.deposits.eventId, eventId),
    eq(s.deposits.status, "paid"),
    eq(s.deposits.paymentPlanId, paymentPlanId),
  ];
  if (excludeId) conditions.push(ne(s.deposits.id, excludeId));
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${s.deposits.amountCents}), 0)::bigint` })
    .from(s.deposits)
    .where(and(...conditions));
  return Number(row?.total ?? 0);
}

export const vendorPaymentPlans = eventScoped({
  table: s.vendorPaymentPlans as never,
  mapper: map.toVendorPaymentPlan as never,
  idPrefix: "vpp",
  order: "createdAt",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    vendorName: str(body, "vendorName"),
    vendorKey: normalizedVendorKey(str(body, "vendorName")),
    totalAmountCents: paymentPlanTotal(body),
    balanceDueDate: parseOptionalDate(body.balanceDueDate, "balanceDueDate"),
    lastPaidBy: optStr(body, "lastPaidBy"),
    finalStatus: vendorFinalStatus(body),
    finalPaidAt: parseOptionalDate(body.finalPaidAt, "finalPaidAt"),
    notes: optStr(body, "notes"),
    sortOrder,
  }),
  patch: {
    totalAmountCents: (b) => paymentPlanTotal(b),
    balanceDueDate: (b) => parseOptionalDate(b.balanceDueDate, "balanceDueDate"),
    lastPaidBy: (b) => optStr(b, "lastPaidBy"),
    finalStatus: (b) => vendorFinalStatus(b),
    finalPaidAt: (b) => parseOptionalDate(b.finalPaidAt, "finalPaidAt"),
    notes: (b) => optStr(b, "notes"),
  },
  beforeWrite: async (ctx, eventId, body, current) => {
    if (body.finalStatus === "paid" && !body.finalPaidAt) body.finalPaidAt = new Date().toISOString();
    if (body.finalStatus === "unpaid") body.finalPaidAt = null;
    const previous = current as VendorPaymentPlan | null;
    const vendorName = previous?.vendorName ?? ("vendorName" in body ? str(body, "vendorName") : undefined);
    const totalAmountCents = "totalAmountCents" in body ? paymentPlanTotal(body) : previous?.totalAmountCents;
    const finalStatus = "finalStatus" in body ? vendorFinalStatus(body) : previous?.finalStatus ?? "unpaid";
    const lastPaidBy = "lastPaidBy" in body ? optStr(body, "lastPaidBy") : previous?.lastPaidBy;
    if (finalStatus === "paid" && !lastPaidBy?.trim()) {
      throw new HttpError(400, "Add who made the final payment before marking it paid.");
    }
    if (!vendorName || totalAmountCents == null) return;

    const [duplicate] = await db
      .select({ id: s.vendorPaymentPlans.id })
      .from(s.vendorPaymentPlans)
      .where(and(
        eq(s.vendorPaymentPlans.workspaceId, ctx.workspaceId),
        eq(s.vendorPaymentPlans.eventId, eventId),
        sql`lower(trim(${s.vendorPaymentPlans.vendorName})) = lower(trim(${vendorName}))`,
      ))
      .limit(1);
    if (duplicate && duplicate.id !== previous?.id) {
      throw new HttpError(409, `A payment plan already exists for ${vendorName}.`);
    }

    const paidCents = previous ? await paidDepositsForPlan(ctx, eventId, previous.id) : 0;
    if (totalAmountCents < paidCents) {
      throw new HttpError(400, "The total vendor cost cannot be less than deposits already paid.");
    }
  },
});

export const deposits = eventScoped({
  table: s.deposits as never,
  mapper: map.toDeposit as never,
  idPrefix: "dep",
  order: "createdAt",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    paymentPlanId: optStr(body, "paymentPlanId"),
    vendorName: str(body, "vendorName"),
    ...depositAmounts(body),
    dueDate: parseOptionalDate(body.dueDate, "dueDate"),
    paidDate: parseOptionalDate(body.paidDate, "paidDate"),
    balanceDueDate: parseOptionalDate(body.balanceDueDate, "balanceDueDate"),
    paidBy: optStr(body, "paidBy"),
    paymentMethod: optStr(body, "paymentMethod"),
    status: depositStatus(body),
    notes: optStr(body, "notes"),
    sortOrder,
  }),
  patch: {
    paymentPlanId: (b) => optStr(b, "paymentPlanId"),
    vendorName: (b) => str(b, "vendorName"),
    totalAmountCents: (b) => optionalDepositAmount(b, "totalAmountCents"),
    amountCents: (b) => depositAmount(b),
    dueDate: (b) => parseOptionalDate(b.dueDate, "dueDate"),
    paidDate: (b) => parseOptionalDate(b.paidDate, "paidDate"),
    balanceDueDate: (b) => parseOptionalDate(b.balanceDueDate, "balanceDueDate"),
    paidBy: (b) => optStr(b, "paidBy"),
    paymentMethod: (b) => optStr(b, "paymentMethod"),
    status: (b) => depositStatus(b),
    notes: (b) => optStr(b, "notes"),
  },
  beforeWrite: async (ctx, eventId, body, current) => {
    const previous = current as Deposit | null;
    const paymentPlanId = "paymentPlanId" in body ? optStr(body, "paymentPlanId") : previous?.paymentPlanId;
    const vendorName = "vendorName" in body ? str(body, "vendorName") : previous?.vendorName;
    const amountCents = "amountCents" in body ? depositAmount(body) : previous?.amountCents;
    const status = "status" in body ? depositStatus(body) : previous?.status;
    if (!vendorName || amountCents == null || status == null) return;

    const planConditions = paymentPlanId
      ? [eq(s.vendorPaymentPlans.id, paymentPlanId)]
      : [sql`lower(trim(${s.vendorPaymentPlans.vendorName})) = lower(trim(${vendorName}))`];
    const [plan] = await db
      .select({ id: s.vendorPaymentPlans.id, totalAmountCents: s.vendorPaymentPlans.totalAmountCents })
      .from(s.vendorPaymentPlans)
      .where(and(
        eq(s.vendorPaymentPlans.workspaceId, ctx.workspaceId),
        eq(s.vendorPaymentPlans.eventId, eventId),
        ...planConditions,
      ))
      .limit(1);
    if (!plan) {
      if (paymentPlanId) throw new HttpError(400, "That vendor payment plan does not belong to this event.");
      return;
    }
    if (!paymentPlanId && !previous?.paymentPlanId) body.paymentPlanId = plan.id;

    const resolvedPlanId = paymentPlanId ?? plan.id;
    const otherPaidCents = await paidDepositsForPlan(ctx, eventId, resolvedPlanId, previous?.id);
    const nextPaidCents = otherPaidCents + (status === "paid" ? amountCents : 0);
    if (nextPaidCents > plan.totalAmountCents) {
      throw new HttpError(400, "Paid deposits cannot be greater than the total vendor cost.");
    }
  },
});

export const menu = eventScoped({
  table: s.menuItems as never,
  mapper: map.toMenuItem as never,
  idPrefix: "menu",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    name: str(body, "name"),
    description: optStr(body, "description"),
    course: str(body, "course", "Main"),
    dietaryTags: Array.isArray(body.dietaryTags) ? body.dietaryTags : [],
    priceCents: optInt(body, "priceCents"),
    serves: optInt(body, "serves"),
    notes: optStr(body, "notes"),
    sortOrder,
  }),
  patch: {
    name: (b) => str(b, "name"),
    description: (b) => optStr(b, "description"),
    course: (b) => str(b, "course", "Main"),
    dietaryTags: (b) => (Array.isArray(b.dietaryTags) ? b.dietaryTags : []),
    priceCents: (b) => optInt(b, "priceCents"),
    serves: (b) => optInt(b, "serves"),
    notes: (b) => optStr(b, "notes"),
  },
});

export const moodBoard = eventScoped({
  table: s.moodBoardImages as never,
  mapper: map.toMoodBoardImage as never,
  idPrefix: "insp",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    url: str(body, "url"),
    caption: optStr(body, "caption"),
    sortOrder,
  }),
  patch: { caption: (b) => optStr(b, "caption"), sortOrder: (b) => optInt(b, "sortOrder") ?? 0 },
});

export const auction = eventScoped({
  table: s.auctionItems as never,
  mapper: map.toAuctionItem as never,
  idPrefix: "auc",
  order: "lotNumber",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    title: str(body, "title"),
    description: optStr(body, "description"),
    imageUrl: optStr(body, "imageUrl"),
    photoUrls: Array.isArray(body.photoUrls) ? body.photoUrls.filter((value): value is string => typeof value === "string").slice(0, 5) : [],
    estimatedValueCents: optInt(body, "estimatedValueCents"),
    startingBidCents: optInt(body, "startingBidCents"),
    currentBidCents: optInt(body, "currentBidCents"),
    fairMarketValueCents: optInt(body, "fairMarketValueCents"),
    winnerName: optStr(body, "winnerName"),
    donorName: optStr(body, "donorName"),
    donorId: optStr(body, "donorId"),
    itemSubmissionId: optStr(body, "itemSubmissionId"),
    itemType: str(body, "itemType", str(body, "auctionType", "silent")),
    category: optStr(body, "category"),
    restrictions: optStr(body, "restrictions"),
    expiresAt: parseOptionalDate(body.expiresAt, "expiresAt"),
    deliveryDetails: optStr(body, "deliveryDetails"),
    deliveryMethod: optStr(body, "deliveryMethod"),
    creditText: optStr(body, "creditText"),
    showFairMarketValue: optBool(body, "showFairMarketValue") ?? true,
    buyNowCents: optInt(body, "buyNowCents"),
    reserveCents: optInt(body, "reserveCents"),
    incrementRule: str(body, "incrementRule", "tiered"),
    closingWave: optStr(body, "closingWave"),
    notesToSchool: optStr(body, "notesToSchool"),
    isServiceOrUse: optBool(body, "isServiceOrUse") ?? false,
    overFiveThousandFlag: (optInt(body, "fairMarketValueCents") ?? 0) > 500_000,
    bidIncrementCents: optInt(body, "bidIncrementCents"),
    readinessStatus: str(body, "readinessStatus", "draft"),
    isPublished: optBool(body, "isPublished") ?? false,
    opensAt: parseOptionalDate(body.opensAt, "opensAt"),
    closesAt: parseOptionalDate(body.closesAt, "closesAt"),
    extensionMinutes: optInt(body, "extensionMinutes") ?? 0,
    quantityAvailable: optInt(body, "quantityAvailable") ?? 1,
    fulfillmentStatus: str(body, "fulfillmentStatus", "pending"),
    paymentMethod: optStr(body, "paymentMethod"),
    paymentLink: optStr(body, "paymentLink"),
    status: str(body, "status", "open"),
    auctionType: str(body, "auctionType", "silent"),
    lotNumber: optInt(body, "lotNumber"),
    sortOrder,
  }),
  patch: {
    title: (b) => str(b, "title"),
    description: (b) => optStr(b, "description"),
    imageUrl: (b) => optStr(b, "imageUrl"),
    photoUrls: (b) => Array.isArray(b.photoUrls) ? b.photoUrls.filter((value): value is string => typeof value === "string").slice(0, 5) : [],
    estimatedValueCents: (b) => optInt(b, "estimatedValueCents"),
    startingBidCents: (b) => optInt(b, "startingBidCents"),
    currentBidCents: (b) => optInt(b, "currentBidCents"),
    fairMarketValueCents: (b) => optInt(b, "fairMarketValueCents"),
    winnerName: (b) => optStr(b, "winnerName"),
    donorName: (b) => optStr(b, "donorName"),
    donorId: (b) => optStr(b, "donorId"),
    itemSubmissionId: (b) => optStr(b, "itemSubmissionId"),
    itemType: (b) => str(b, "itemType", "silent"),
    category: (b) => optStr(b, "category"),
    restrictions: (b) => optStr(b, "restrictions"),
    expiresAt: (b) => parseOptionalDate(b.expiresAt, "expiresAt"),
    deliveryDetails: (b) => optStr(b, "deliveryDetails"),
    deliveryMethod: (b) => optStr(b, "deliveryMethod"),
    creditText: (b) => optStr(b, "creditText"),
    showFairMarketValue: (b) => b.showFairMarketValue !== false,
    buyNowCents: (b) => optInt(b, "buyNowCents"),
    reserveCents: (b) => optInt(b, "reserveCents"),
    incrementRule: (b) => str(b, "incrementRule", "tiered"),
    closingWave: (b) => optStr(b, "closingWave"),
    notesToSchool: (b) => optStr(b, "notesToSchool"),
    isServiceOrUse: (b) => Boolean(b.isServiceOrUse),
    overFiveThousandFlag: (b) => Boolean(b.overFiveThousandFlag),
    bidIncrementCents: (b) => optInt(b, "bidIncrementCents"),
    readinessStatus: (b) => str(b, "readinessStatus", "draft"),
    isPublished: (b) => Boolean(b.isPublished),
    opensAt: (b) => parseOptionalDate(b.opensAt, "opensAt"),
    closesAt: (b) => parseOptionalDate(b.closesAt, "closesAt"),
    extensionMinutes: (b) => optInt(b, "extensionMinutes") ?? 0,
    quantityAvailable: (b) => optInt(b, "quantityAvailable") ?? 1,
    winningBidderId: (b) => optStr(b, "winningBidderId"),
    fulfillmentStatus: (b) => str(b, "fulfillmentStatus", "pending"),
    fulfilledAt: (b) => parseOptionalDate(b.fulfilledAt, "fulfilledAt"),
    paymentMethod: (b) => optStr(b, "paymentMethod"),
    paymentLink: (b) => optStr(b, "paymentLink"),
    status: (b) => str(b, "status", "open"),
    auctionType: (b) => str(b, "auctionType", "silent"),
    lotNumber: (b) => optInt(b, "lotNumber"),
  },
});

function toAuctionDonor(row: typeof s.auctionDonors.$inferSelect): AuctionDonor {
  return {
    id: row.id,
    ownerId: row.workspaceId,
    eventId: row.eventId,
    businessName: row.businessName,
    contactName: row.contactName,
    email: row.email,
    phone: row.phone,
    donorKind: row.donorKind === "business" ? "business" : "family",
    website: row.website,
    logoUrl: row.logoUrl,
    gradeTags: row.gradeTags,
    publicToken: row.publicToken,
    solicitedBy: row.solicitedBy,
    solicitationStatus: row.solicitationStatus,
    previousDonations: row.previousDonations,
    notes: row.notes,
    recognitionPreference: row.recognitionPreference,
    thankYouStatus: row.thankYouStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt?.toISOString(),
  };
}

export const auctionDonors = {
  async list(ctx: RequestContext, eventId: string): Promise<AuctionDonor[]> {
    await requireOwnedEvent(ctx, eventId);
    const rows = await db.select().from(s.auctionDonors).where(and(
      eq(s.auctionDonors.workspaceId, ctx.workspaceId),
      eq(s.auctionDonors.eventId, eventId),
    )).orderBy(asc(s.auctionDonors.sortOrder), asc(s.auctionDonors.createdAt));
    return rows.map(toAuctionDonor);
  },
  async create(ctx: RequestContext, eventId: string, body: Body): Promise<AuctionDonor> {
    await requireOwnedEvent(ctx, eventId);
    const [{ maxOrder } = { maxOrder: 0 }] = await db.select({
      maxOrder: sql<number>`coalesce(max(${s.auctionDonors.sortOrder}), 0)`,
    }).from(s.auctionDonors).where(eq(s.auctionDonors.eventId, eventId));
    const id = newId("adon");
    await db.insert(s.auctionDonors).values({
      id,
      workspaceId: ctx.workspaceId,
      eventId,
      businessName: str(body, "businessName"),
      contactName: optStr(body, "contactName"),
      email: optStr(body, "email")?.toLowerCase() ?? null,
      phone: optStr(body, "phone"),
      donorKind: str(body, "donorKind", "family"),
      website: optStr(body, "website"),
      logoUrl: optStr(body, "logoUrl"),
      gradeTags: Array.isArray(body.gradeTags) ? body.gradeTags.filter((value): value is string => typeof value === "string") : [],
      publicToken: crypto.randomUUID(),
      solicitedBy: optStr(body, "solicitedBy"),
      solicitationStatus: str(body, "solicitationStatus", "prospect") as "prospect",
      previousDonations: optStr(body, "previousDonations"),
      notes: optStr(body, "notes"),
      recognitionPreference: optStr(body, "recognitionPreference"),
      thankYouStatus: str(body, "thankYouStatus", "pending") as "pending",
      sortOrder: Number(maxOrder) + 1,
    });
    const [row] = await db.select().from(s.auctionDonors).where(eq(s.auctionDonors.id, id)).limit(1);
    return toAuctionDonor(row!);
  },
  async update(ctx: RequestContext, eventId: string, id: string, body: Body): Promise<AuctionDonor> {
    const patch = patchFrom<Record<string, unknown>>(body, {
      businessName: (b) => str(b, "businessName"),
      contactName: (b) => optStr(b, "contactName"),
      email: (b) => optStr(b, "email")?.toLowerCase() ?? null,
      phone: (b) => optStr(b, "phone"),
      donorKind: (b) => str(b, "donorKind", "family"),
      website: (b) => optStr(b, "website"),
      logoUrl: (b) => optStr(b, "logoUrl"),
      gradeTags: (b) => Array.isArray(b.gradeTags) ? b.gradeTags.filter((value): value is string => typeof value === "string") : [],
      solicitedBy: (b) => optStr(b, "solicitedBy"),
      solicitationStatus: (b) => str(b, "solicitationStatus", "prospect"),
      previousDonations: (b) => optStr(b, "previousDonations"),
      notes: (b) => optStr(b, "notes"),
      recognitionPreference: (b) => optStr(b, "recognitionPreference"),
      thankYouStatus: (b) => str(b, "thankYouStatus", "pending"),
    });
    const rows = await db.update(s.auctionDonors).set({ ...patch, updatedAt: new Date() }).where(and(
      eq(s.auctionDonors.id, id),
      eq(s.auctionDonors.eventId, eventId),
      eq(s.auctionDonors.workspaceId, ctx.workspaceId),
    )).returning();
    if (!rows[0]) throw new HttpError(404, "That donor no longer exists.");
    return toAuctionDonor(rows[0]);
  },
  async remove(ctx: RequestContext, eventId: string, id: string): Promise<void> {
    await db.delete(s.auctionDonors).where(and(
      eq(s.auctionDonors.id, id),
      eq(s.auctionDonors.eventId, eventId),
      eq(s.auctionDonors.workspaceId, ctx.workspaceId),
    ));
  },
};

export async function publicAuctionDonor(token: string): Promise<PublicAuctionDonorPayload | null> {
  const [row] = await db.select({ donor: s.auctionDonors, event: s.events }).from(s.auctionDonors)
    .innerJoin(s.events, eq(s.auctionDonors.eventId, s.events.id))
    .where(eq(s.auctionDonors.publicToken, token)).limit(1);
  if (!row || row.event.status === "cancelled") return null;
  const items = await db.select().from(s.auctionItems).where(eq(s.auctionItems.donorId, row.donor.id))
    .orderBy(asc(s.auctionItems.createdAt));
  return {
    eventTitle: row.event.title,
    donor: {
      businessName: row.donor.businessName,
      contactName: row.donor.contactName,
      email: row.donor.email,
      phone: row.donor.phone,
      recognitionPreference: row.donor.recognitionPreference,
    },
    items: items.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description,
      imageUrl: item.imageUrl,
      category: item.category,
      restrictions: item.restrictions,
      expiresAt: item.expiresAt?.toISOString() ?? null,
      fairMarketValueCents: item.fairMarketValueCents,
      deliveryDetails: item.deliveryDetails,
      readinessStatus: item.readinessStatus,
    })),
  };
}

export async function submitPublicAuctionDonation(token: string, body: Body): Promise<PublicAuctionDonorPayload> {
  const [donor] = await db.select().from(s.auctionDonors).where(eq(s.auctionDonors.publicToken, token)).limit(1);
  if (!donor) throw new HttpError(404, "This donation link is no longer active.");
  const [{ maxOrder } = { maxOrder: 0 }] = await db.select({
    maxOrder: sql<number>`coalesce(max(${s.auctionItems.sortOrder}), 0)`,
  }).from(s.auctionItems).where(eq(s.auctionItems.eventId, donor.eventId));
  const id = newId("auc");
  await db.batch([
    db.insert(s.auctionItems).values({
      id,
      workspaceId: donor.workspaceId,
      eventId: donor.eventId,
      donorId: donor.id,
      donorName: donor.businessName,
      title: str(body, "title"),
      description: str(body, "description"),
      imageUrl: str(body, "imageUrl"),
      category: str(body, "category"),
      restrictions: optStr(body, "restrictions"),
      expiresAt: parseOptionalDate(body.expiresAt, "expiresAt"),
      fairMarketValueCents: optInt(body, "fairMarketValueCents"),
      deliveryDetails: str(body, "deliveryDetails"),
      readinessStatus: "incomplete",
      isPublished: false,
      status: "open",
      auctionType: "silent",
      sortOrder: Number(maxOrder) + 1,
    }),
    db.update(s.auctionDonors).set({
      solicitationStatus: "received",
      recognitionPreference: optStr(body, "recognitionPreference") ?? donor.recognitionPreference,
      updatedAt: new Date(),
    }).where(eq(s.auctionDonors.id, donor.id)),
  ]);
  return (await publicAuctionDonor(token))!;
}

function toAuctionBidder(row: typeof s.auctionBidders.$inferSelect): AuctionBidder {
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    email: row.email,
    phone: row.phone,
    householdId: row.householdId,
    attendeeId: row.attendeeId,
    paddleNumber: row.paddleNumber,
    hasPaymentMethod: Boolean(row.paymentMethodId),
    autoChargeOptIn: row.autoChargeOptIn,
    checkedInAt: row.checkedInAt?.toISOString() ?? null,
    phoneVerifiedAt: row.phoneVerifiedAt?.toISOString() ?? null,
    participantType: row.participantType,
    publicToken: row.publicToken,
    status: row.status === "blocked" ? "blocked" : "active",
    createdAt: row.createdAt.toISOString(),
  };
}

export const auctionManagement = {
  async share(ctx: RequestContext, eventId: string): Promise<{ auctionPublicToken: string }> {
    await requireOwnedEvent(ctx, eventId);
    const token = crypto.randomUUID();
    const [row] = await db.update(s.events).set({
      auctionPublicToken: sql`coalesce(${s.events.auctionPublicToken}, ${token})`,
      auctionPage: sql`coalesce(${s.events.auctionPage}, ${JSON.stringify(normalizeAuctionPageSettings(null))}::jsonb)`,
      updatedAt: new Date(),
    }).where(and(eq(s.events.id, eventId), eq(s.events.workspaceId, ctx.workspaceId))).returning({
      token: s.events.auctionPublicToken,
    });
    if (!row?.token) throw new HttpError(404, "That event no longer exists.");
    return { auctionPublicToken: row.token };
  },
  async updateSettings(ctx: RequestContext, eventId: string, settings: AuctionPageSettings): Promise<AuctionPageSettings> {
    await requireOwnedEvent(ctx, eventId);
    const normalized = normalizeAuctionPageSettings(settings);
    const [row] = await db.update(s.events).set({ auctionPage: normalized, updatedAt: new Date() }).where(and(
      eq(s.events.id, eventId),
      eq(s.events.workspaceId, ctx.workspaceId),
    )).returning({ settings: s.events.auctionPage });
    if (!row) throw new HttpError(404, "That event no longer exists.");
    if (normalized.closesAt) {
      const baseClose = new Date(normalized.closesAt);
      const intervalMinutes = normalized.staggeredClosingEnabled ? 5 : 0;
      await db.execute(sql`
        with ranked as (
          select id, row_number() over (order by lot_number nulls last, sort_order, id) - 1 as position
          from ${s.auctionItems}
          where event_id = ${eventId} and workspace_id = ${ctx.workspaceId}
        )
        update ${s.auctionItems} as item
        set closes_at = ${baseClose} + make_interval(mins => (ranked.position * ${intervalMinutes})::integer),
            updated_at = now()
        from ranked
        where item.id = ranked.id
      `);
    }
    return normalizeAuctionPageSettings(row.settings);
  },
  async publishItem(ctx: RequestContext, eventId: string, itemId: string, published: boolean) {
    const [item] = await db.select().from(s.auctionItems).where(and(
      eq(s.auctionItems.id, itemId),
      eq(s.auctionItems.eventId, eventId),
      eq(s.auctionItems.workspaceId, ctx.workspaceId),
    )).limit(1);
    if (!item) throw new HttpError(404, "That auction item no longer exists.");
    if (published) {
      const missing = auctionCatalogReadiness({
        title: item.title,
        description: item.description,
        imageUrl: item.imageUrl,
        category: item.category,
        restrictions: item.restrictions,
        fairMarketValueCents: item.fairMarketValueCents,
        startingBidCents: item.startingBidCents,
        bidIncrementCents: item.bidIncrementCents,
        closesAt: item.closesAt?.toISOString() ?? null,
      });
      if (missing.length > 0) throw new HttpError(409, `Complete ${missing.join(", ")} before publishing.`);
    }
    const [updated] = await db.update(s.auctionItems).set({
      isPublished: published,
      readinessStatus: published ? "published" : "ready",
      updatedAt: new Date(),
    }).where(eq(s.auctionItems.id, itemId)).returning();
    return map.toAuctionItem(updated!);
  },
  async listBidders(ctx: RequestContext, eventId: string): Promise<AuctionBidder[]> {
    await requireOwnedEvent(ctx, eventId);
    const rows = await db.select().from(s.auctionBidders).where(and(
      eq(s.auctionBidders.eventId, eventId),
      eq(s.auctionBidders.workspaceId, ctx.workspaceId),
    )).orderBy(asc(s.auctionBidders.createdAt));
    return rows.map(toAuctionBidder);
  },
  async listBids(ctx: RequestContext, eventId: string): Promise<AuctionBid[]> {
    await requireOwnedEvent(ctx, eventId);
    const rows = await db.select({ bid: s.auctionBids, bidder: s.auctionBidders }).from(s.auctionBids)
      .innerJoin(s.auctionBidders, eq(s.auctionBids.bidderId, s.auctionBidders.id))
      .where(and(eq(s.auctionBids.eventId, eventId), eq(s.auctionBids.workspaceId, ctx.workspaceId)))
      .orderBy(desc(s.auctionBids.createdAt));
    return rows.map(({ bid, bidder }) => ({
      id: bid.id,
      eventId: bid.eventId,
      itemId: bid.itemId,
      bidderId: bid.bidderId,
      bidderName: bidder.name,
      amountCents: bid.amountCents,
      maximumAmountCents: bid.maximumAmountCents,
      isAutomatic: bid.isAutomatic,
      channel: bid.channel === "in_room" ? "in_room" : "remote",
      createdAt: bid.createdAt.toISOString(),
    }));
  },
  async sendDonorThankYou(ctx: RequestContext, eventId: string, donorId: string): Promise<AuctionDonor> {
    const [row] = await db.select({ donor: s.auctionDonors, event: s.events }).from(s.auctionDonors)
      .innerJoin(s.events, eq(s.auctionDonors.eventId, s.events.id))
      .where(and(
        eq(s.auctionDonors.id, donorId),
        eq(s.auctionDonors.eventId, eventId),
        eq(s.auctionDonors.workspaceId, ctx.workspaceId),
      )).limit(1);
    if (!row) throw new HttpError(404, "That donor no longer exists.");
    if (!row.donor.email) throw new HttpError(409, "Add the donor's email before sending a thank-you.");
    const items = await db.select({ title: s.auctionItems.title, createdAt: s.auctionItems.createdAt }).from(s.auctionItems)
      .where(eq(s.auctionItems.donorId, donorId)).orderBy(asc(s.auctionItems.title));
    const outcome = await notifyAuctionDonorThankYou({
      donorId,
      to: row.donor.email,
      contactName: row.donor.contactName || row.donor.businessName,
      donorName: row.donor.businessName,
      eventTitle: row.event.title,
      itemTitles: items.map((item) => item.title),
      receivedDate: (items[0]?.createdAt ?? row.donor.updatedAt ?? row.donor.createdAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      }),
    });
    if (outcome.status !== "sent") throw new HttpError(502, "The thank-you email could not be delivered.");
    const [updated] = await db.update(s.auctionDonors).set({ thankYouStatus: "sent", updatedAt: new Date() })
      .where(eq(s.auctionDonors.id, donorId)).returning();
    return toAuctionDonor(updated!);
  },
};

function toPublicAuctionItem(
  item: typeof s.auctionItems.$inferSelect,
  bidCount: number,
  bidHistory: Array<{ amountCents: number; bidderLabel: string; placedAt: string }> = [],
): PublicAuctionItem {
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    imageUrl: item.imageUrl,
    photoUrls: item.photoUrls,
    estimatedValueCents: item.estimatedValueCents,
    category: item.category,
    restrictions: item.restrictions,
    expiresAt: item.expiresAt?.toISOString() ?? null,
    deliveryDetails: item.deliveryDetails,
    fairMarketValueCents: item.showFairMarketValue ? item.fairMarketValueCents : null,
    showFairMarketValue: item.showFairMarketValue,
    creditText: item.creditText,
    startingBidCents: item.startingBidCents ?? 0,
    currentBidCents: item.currentBidCents,
    bidIncrementCents: item.bidIncrementCents ?? 100,
    opensAt: item.opensAt?.toISOString() ?? null,
    closesAt: item.closesAt?.toISOString() ?? null,
    status: item.status,
    itemType: item.itemType,
    buyNowCents: item.buyNowCents,
    reserveCents: item.reserveCents,
    quantityAvailable: item.quantityAvailable,
    closingWave: item.closingWave,
    extensionMinutes: item.extensionMinutes,
    lotNumber: item.lotNumber,
    bidCount,
    hasBid: bidCount > 0,
    bidHistory,
  };
}

async function publicAuctionItem(itemId: string): Promise<PublicAuctionItem | null> {
  const [row] = await db.select({ item: s.auctionItems, bidCount: count(s.auctionBids.id) })
    .from(s.auctionItems)
    .leftJoin(s.auctionBids, eq(s.auctionItems.id, s.auctionBids.itemId))
    .where(eq(s.auctionItems.id, itemId))
    .groupBy(s.auctionItems.id)
    .limit(1);
  return row ? toPublicAuctionItem(row.item, Number(row.bidCount)) : null;
}

export async function publicAuction(token: string): Promise<PublicAuctionPayload | null> {
  const [eventRow] = await db.select({ event: s.events, workspaceTimeZone: s.workspaces.timeZone }).from(s.events)
    .innerJoin(s.workspaces, eq(s.events.workspaceId, s.workspaces.id))
    .where(eq(s.events.auctionPublicToken, token)).limit(1);
  if (!eventRow || eventRow.event.status === "cancelled") return null;
  const settings = normalizeAuctionPageSettings(eventRow.event.auctionPage);
  const rows = settings.catalogPublished
    ? await db.select({ item: s.auctionItems, bidCount: count(s.auctionBids.id) })
      .from(s.auctionItems)
      .leftJoin(s.auctionBids, eq(s.auctionItems.id, s.auctionBids.itemId))
      .where(and(
        eq(s.auctionItems.eventId, eventRow.event.id),
        eq(s.auctionItems.isPublished, true),
      ))
      .groupBy(s.auctionItems.id)
      .orderBy(asc(s.auctionItems.lotNumber), asc(s.auctionItems.title))
    : [];
  const publicBidRows = rows.length > 0 ? await db.select({ itemId: s.auctionBids.itemId, amountCents: s.auctionBids.amountCents, createdAt: s.auctionBids.createdAt, paddleNumber: s.auctionBidders.paddleNumber, bidderName: s.auctionBidders.name })
    .from(s.auctionBids)
    .innerJoin(s.auctionBidders, eq(s.auctionBids.bidderId, s.auctionBidders.id))
    .where(inArray(s.auctionBids.itemId, rows.map((row) => row.item.id)))
    .orderBy(desc(s.auctionBids.createdAt)) : [];
  const items = rows.map((row) => toPublicAuctionItem(row.item, Number(row.bidCount), publicBidRows.filter((bid) => bid.itemId === row.item.id).slice(0, 20).map((bid) => ({
    amountCents: bid.amountCents,
    bidderLabel: settings.bidHistoryPrivacy === "initials"
      ? bid.bidderName.split(/\s+/).filter(Boolean).map((part) => `${part[0]!.toUpperCase()}.`).join(" ")
      : `Paddle ${bid.paddleNumber ?? "-"}`,
    placedAt: bid.createdAt.toISOString(),
  }))));
  const announcements = await db.select({ id: s.fundraisingBroadcasts.id, message: s.fundraisingBroadcasts.message, sentAt: s.fundraisingBroadcasts.sentAt })
    .from(s.fundraisingBroadcasts)
    .where(and(eq(s.fundraisingBroadcasts.eventId, eventRow.event.id), sql`${s.fundraisingBroadcasts.channels} @> array['in_app']::text[]`))
    .orderBy(desc(s.fundraisingBroadcasts.sentAt)).limit(3);
  const [campaign] = await db.select({ token: s.donationCampaigns.publicToken }).from(s.donationCampaigns)
    .where(and(eq(s.donationCampaigns.eventId, eventRow.event.id), eq(s.donationCampaigns.isActive, true)))
    .orderBy(asc(s.donationCampaigns.createdAt)).limit(1);
  const [pledgeRows, sponsorRows] = await Promise.all([
    db.select({ amountCents: s.fundraisingPledges.amountCents, anonymous: s.fundraisingPledges.anonymous, createdAt: s.fundraisingPledges.createdAt, bidderName: s.auctionBidders.name })
      .from(s.fundraisingPledges)
      .leftJoin(s.auctionBidders, eq(s.fundraisingPledges.bidderId, s.auctionBidders.id))
      .where(eq(s.fundraisingPledges.eventId, eventRow.event.id)).orderBy(desc(s.fundraisingPledges.createdAt)),
    db.select({ name: s.sponsorships.companyName, logoUrl: s.sponsorships.logoUrl }).from(s.sponsorships)
      .where(and(eq(s.sponsorships.eventId, eventRow.event.id), eq(s.sponsorships.status, "confirmed"))).orderBy(asc(s.sponsorships.companyName)),
  ]);
  return {
    eventTitle: eventRow.event.title,
    eventDate: eventRow.event.startsAt.toISOString(),
    timeZone: eventRow.event.timeZone ?? eventRow.workspaceTimeZone,
    settings,
    categories: [...new Set(items.map((item) => item.category).filter((value): value is string => Boolean(value)))].sort(),
    items,
    announcements: announcements.map((announcement) => ({ ...announcement, sentAt: announcement.sentAt.toISOString() })),
    donationToken: campaign?.token ?? null,
    fundANeedTotalCents: pledgeRows.reduce((sum, pledge) => sum + pledge.amountCents, 0),
    latestPledges: pledgeRows.slice(0, 8).map((pledge) => ({ amountCents: pledge.amountCents, donorLabel: pledge.anonymous ? "Anonymous" : pledge.bidderName ?? "Gala donor", createdAt: pledge.createdAt.toISOString() })),
    sponsors: sponsorRows,
  };
}

export async function registerPublicAuctionBidder(token: string, body: Body): Promise<AuctionBidder> {
  const [event] = await db.select().from(s.events).where(eq(s.events.auctionPublicToken, token)).limit(1);
  if (!event || event.status === "cancelled") throw new HttpError(404, "This auction link is no longer active.");
  const settings = normalizeAuctionPageSettings(event.auctionPage);
  if (!settings.registrationOpen) throw new HttpError(409, "Bidder registration is closed.");
  const email = str(body, "email").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  const phone = str(body, "phone").trim();
  if (phone.replace(/\D/g, "").length < 10) throw new HttpError(400, "Enter a valid mobile phone number.");
  const grades = Array.isArray(body.grades) ? body.grades.filter((value): value is string => typeof value === "string").slice(0, 5) : [];
  const participantType = str(body, "participantType", "gala") as "gala" | "remote";
  if (participantType === "remote" && !settings.allowRemoteBidders) throw new HttpError(409, "Remote bidding is not open for this auction.");
  const householdId = newId("hh");
  const [household] = await db.insert(s.households).values({
    id: householdId,
    workspaceId: event.workspaceId,
    displayName: str(body, "name"),
    primaryEmail: email,
    phone,
    creditName: str(body, "name"),
  }).onConflictDoNothing({ target: [s.households.workspaceId, s.households.primaryEmail] }).returning({ id: s.households.id });
  const bidder = await allocateAuctionBidder({
    workspaceId: event.workspaceId,
    eventId: event.id,
    name: str(body, "name"),
    email,
    phone,
    householdId: household?.id ?? null,
    attendeeId: null,
    paymentMethodId: null,
    stripeCustomerId: null,
    autoChargeOptIn: body.autoChargeOptIn === true,
    checkedInAt: null,
    participantType,
    publicToken: crypto.randomUUID(),
    updateExisting: false,
  });
  if (household && grades.length > 0) {
    const schoolYear = String(new Date(event.startsAt).getUTCFullYear());
    await db.insert(s.householdGrades).values(grades.map((grade) => ({
      id: newId("hhg"), householdId: household.id, workspaceId: event.workspaceId, grade, schoolYear,
    }))).onConflictDoNothing();
  }
  const [bidderRow] = await db.select().from(s.auctionBidders).where(eq(s.auctionBidders.id, bidder.id)).limit(1);
  return { ...toAuctionBidder(bidderRow!), grades };
}

export async function placePublicAuctionBid(
  auctionToken: string,
  bidderToken: string,
  itemId: string,
  maximumAmountCents: number,
): Promise<PublicAuctionBidResult> {
  if (!Number.isInteger(maximumAmountCents) || maximumAmountCents <= 0) throw new HttpError(400, "Enter a valid bid amount.");
  const [bidder] = await db.select({
    id: s.auctionBidders.id,
    name: s.auctionBidders.name,
    email: s.auctionBidders.email,
    paymentMethodId: s.auctionBidders.paymentMethodId,
  }).from(s.auctionBidders).where(eq(s.auctionBidders.publicToken, bidderToken)).limit(1);
  if (!bidder) throw new HttpError(404, "This bidder registration is not available.");
  if (!bidder.paymentMethodId) throw new HttpError(409, "Add a card or wallet before placing a bid.");
  const [before] = await db.select({
    eventId: s.auctionItems.eventId,
    bidderId: s.auctionItems.winningBidderId,
    bidderName: s.auctionBidders.name,
    bidderEmail: s.auctionBidders.email,
    itemTitle: s.auctionItems.title,
    eventTitle: s.events.title,
    incrementRule: s.auctionItems.incrementRule,
    currentBidCents: s.auctionItems.currentBidCents,
    startingBidCents: s.auctionItems.startingBidCents,
  }).from(s.auctionItems)
    .innerJoin(s.events, eq(s.auctionItems.eventId, s.events.id))
    .leftJoin(s.auctionBidders, eq(s.auctionItems.winningBidderId, s.auctionBidders.id))
    .where(and(eq(s.events.auctionPublicToken, auctionToken), eq(s.auctionItems.id, itemId)))
    .limit(1);
  if (before?.incrementRule === "tiered") {
    await db.update(s.auctionItems).set({
      bidIncrementCents: bidIncrementCents(before.currentBidCents ?? before.startingBidCents),
      updatedAt: new Date(),
    }).where(eq(s.auctionItems.id, itemId));
  }
  let result: { leader_bidder_id: string; current_bid_cents: number; minimum_next_bid_cents: number } | undefined;
  try {
    const rows = await db.execute<{ leader_bidder_id: string; current_bid_cents: number; minimum_next_bid_cents: number }>(sql`
      select * from place_auction_bid(${auctionToken}, ${bidderToken}, ${itemId}, ${maximumAmountCents})
    `);
    result = rows.rows[0];
  } catch (error) {
    const message = errorMessages(error).join(" ");
    if (message.includes("closed") || message.includes("not open") || message.includes("minimum") || message.includes("not available") || message.includes("finalized bidder bill")) {
      throw new HttpError(409, message.replace(/^.*error:\s*/i, ""));
    }
    throw error;
  }
  const item = await publicAuctionItem(itemId);
  if (!result || !bidder || !item) throw new HttpError(404, "This auction item is not available.");
  const [latestBid] = await db.select({ id: s.auctionBids.id }).from(s.auctionBids)
    .where(eq(s.auctionBids.itemId, itemId)).orderBy(desc(s.auctionBids.createdAt)).limit(1);
  const outbid = result.leader_bidder_id !== bidder.id
    ? { email: bidder.email, name: bidder.name }
    : before?.bidderId && before.bidderId !== result.leader_bidder_id && before.bidderEmail
      ? { email: before.bidderEmail, name: before.bidderName ?? "bidder" }
      : null;
  if (outbid && before) {
    const notificationInput = {
      eventId: before.eventId,
      bidId: latestBid?.id ?? `${itemId}-${item.bidCount}`,
      to: outbid.email,
      bidderName: outbid.name,
      eventTitle: before.eventTitle,
      itemTitle: before.itemTitle,
      currentBidCents: item.currentBidCents ?? item.startingBidCents,
      auctionUrl: `${appOrigin()}/auction/${encodeURIComponent(auctionToken)}`,
    };
    const notification = await notifyAuctionOutbid(notificationInput);
    if (notification.status !== "sent") {
      await queueAuctionOutbidNotification(notificationInput, notification.reason);
      console.warn("AUCTION_OUTBID_EMAIL_NOT_SENT", itemId, notification.status, notification.reason);
    }
  }
  return {
    item,
    bidderIsLeading: result.leader_bidder_id === bidder.id,
    minimumNextBidCents: Number(result.minimum_next_bid_cents),
  };
}

export const sponsorships = eventScoped({
  table: s.sponsorships as never,
  mapper: map.toSponsorship as never,
  idPrefix: "spo",
  insert: (ctx, eventId, body, sortOrder) => ({
    ...scope(ctx, eventId),
    companyName: str(body, "companyName"),
    tier: str(body, "tier", "custom"),
    amountCents: optInt(body, "amountCents"),
    logoUrl: optStr(body, "logoUrl"),
    contactEmail: optStr(body, "contactEmail"),
    contactName: optStr(body, "contactName"),
    notes: optStr(body, "notes"),
    status: str(body, "status", "pending"),
    sortOrder,
  }),
  patch: {
    companyName: (b) => str(b, "companyName"),
    tier: (b) => str(b, "tier", "custom"),
    amountCents: (b) => optInt(b, "amountCents"),
    logoUrl: (b) => optStr(b, "logoUrl"),
    contactEmail: (b) => optStr(b, "contactEmail"),
    contactName: (b) => optStr(b, "contactName"),
    notes: (b) => optStr(b, "notes"),
    status: (b) => str(b, "status", "pending"),
  },
});

export const eventVendors = {
  async list(ctx: RequestContext, eventId: string) {
    const rows = await db
      .select({ booking: s.eventVendors, vendor: s.vendors })
      .from(s.eventVendors)
      .leftJoin(s.vendors, eq(s.eventVendors.vendorId, s.vendors.id))
      .where(and(eq(s.eventVendors.workspaceId, ctx.workspaceId), eq(s.eventVendors.eventId, eventId)))
      .orderBy(asc(s.eventVendors.sortOrder), asc(s.eventVendors.createdAt));
    return rows.map((row) => map.toEventVendor(row.booking, row.vendor, canManageClientPricing(ctx)));
  },
  async create(ctx: RequestContext, eventId: string, body: Body) {
    await requireOwnedEvent(ctx, eventId);
    if (!await vendors.get(ctx,str(body,"vendorId"))) throw new HttpError(404,"That vendor is not in this organization.");
    if (!canManageClientPricing(ctx) && body.clientChargeCents != null) throw new HttpError(403,"Client pricing is restricted.");
    const id = newId("ev");
    const [orderRow] = await db
      .select({ maxOrder: sql<number>`coalesce(max(${s.eventVendors.sortOrder}), 0)` })
      .from(s.eventVendors)
      .where(and(eq(s.eventVendors.workspaceId, ctx.workspaceId), eq(s.eventVendors.eventId, eventId)));
    const values = {
      id,
      workspaceId: ctx.workspaceId,
      eventId,
      vendorId: str(body, "vendorId"),
      status: (optStr(body, "status") ?? "pending") as "pending",
      feeCents: optNonnegativeInt(body, "feeCents"),
      clientChargeCents: optNonnegativeInt(body, "clientChargeCents"),
      notes: optStr(body, "notes"),
      arrivalTime: optLocalTime(body, "arrivalTime"),
      serviceTime: optLocalTime(body, "serviceTime"),
      departureTime: optLocalTime(body, "departureTime"),
      paperworkRevision: 0,
      contractRequired: false,
      contractStatus: "not-required",
      contractFileUrl: null,
      contractFileName: null,
      contractSigningUrl: null,
      signedContractUrl: null,
      signedContractName: null,
      signedContractUploadedAt: null,
      coiRequired: false,
      coiStatus: "not-required",
      coiFileUrl: null,
      coiFileName: null,
      coiUploadedAt: null,
      coiExpiresAt: null,
      coiCoverageCents: null,
      minimumCoverageCents: null,
      additionalInsured: null,
      paperworkInstructions: null,
      paperworkPublicToken: null,
      paperworkRequestedAt: null,
      paperworkDeliveredAt: null,
      paperworkDeliveryError: null,
      paperworkReminderIntervalDays: 3,
      paperworkNextReminderAt: null,
      paperworkReminderCount: 0,
      paperworkReviewedAt: null,
      paperworkReviewedBy: null,
      coiAnalysisStatus: "not-run",
      coiAnalysis: null,
      coiAnalysisError: null,
      coiAnalyzedAt: null,
      coiAnalysisModel: null,
      sortOrder: Number(orderRow?.maxOrder ?? 0) + 1,
      createdAt: new Date(),
      updatedAt: null,
    };
    try {
      await db.batch([
        db.insert(s.eventVendors).values(values),
        db.insert(s.eventHistory).values(
          historyValues(ctx, {
            eventId,
            resource: "vendor-booking",
            resourceId: id,
            action: "created",
            before: null,
            after: map.toEventVendor(values, null, true) as unknown as Record<string, unknown>,
          }),
        ),
      ]);
    } catch (error) {
      if (isConstraintViolation(error, "event_vendors_event_vendor_idx")) {
        throw new HttpError(409, "That vendor is already booked on this event.");
      }
      throw error;
    }
    const all = await eventVendors.list(ctx, eventId);
    return all.find((row) => row.id === id)!;
  },
  async update(ctx: RequestContext, eventId: string, id: string, body: Body) {
    if (!canManageClientPricing(ctx) && Object.hasOwn(body,"clientChargeCents")) throw new HttpError(403,"Client pricing is restricted.");
    const [currentRow] = await db
      .select({ booking: s.eventVendors, vendor: s.vendors })
      .from(s.eventVendors)
      .leftJoin(s.vendors, eq(s.eventVendors.vendorId, s.vendors.id))
      .where(and(eq(s.eventVendors.id, id), eq(s.eventVendors.workspaceId, ctx.workspaceId), eq(s.eventVendors.eventId, eventId)))
      .limit(1);
    if (!currentRow) throw new HttpError(404, "That booking no longer exists.");
    const current = currentRow.booking;
    const patch = patchFrom<Record<string, unknown>>(body, {
      status: (b) => optStr(b, "status") ?? "pending",
      feeCents: (b) => optNonnegativeInt(b, "feeCents"),
      clientChargeCents: (b) => optNonnegativeInt(b, "clientChargeCents"),
      notes: (b) => optStr(b, "notes"),
      arrivalTime: (b) => optLocalTime(b, "arrivalTime"),
      serviceTime: (b) => optLocalTime(b, "serviceTime"),
      departureTime: (b) => optLocalTime(b, "departureTime"),
    });
    const updatedAt = new Date();
    const updateBooking = db
        .update(s.eventVendors)
        .set({ ...patch, updatedAt })
        .where(and(eq(s.eventVendors.id, id), eq(s.eventVendors.workspaceId, ctx.workspaceId), eq(s.eventVendors.eventId, eventId)))
        .returning({ id: s.eventVendors.id });
    const writeHistory = db.insert(s.eventHistory).values(
        historyValues(ctx, {
          eventId,
          resource: "vendor-booking",
          resourceId: id,
          action: "updated",
          before: map.toEventVendor(current, null, true) as unknown as Record<string, unknown>,
          after: map.toEventVendor({ ...current, ...patch, updatedAt }, null, true) as unknown as Record<string, unknown>,
        }),
      );
    let updated: Array<{ id: string }>;
    if (Object.prototype.hasOwnProperty.call(patch, "feeCents") && currentRow.vendor) {
      const [paymentPlan] = await db
        .select({ id: s.vendorPaymentPlans.id })
        .from(s.vendorPaymentPlans)
        .where(and(
          eq(s.vendorPaymentPlans.workspaceId, ctx.workspaceId),
          eq(s.vendorPaymentPlans.eventId, eventId),
          eq(s.vendorPaymentPlans.vendorKey, normalizedVendorKey(currentRow.vendor.name)),
        ))
        .limit(1);
      if (paymentPlan) {
        const nextTotal = typeof patch.feeCents === "number" ? patch.feeCents : 0;
        const paidCents = await paidDepositsForPlan(ctx, eventId, paymentPlan.id);
        if (nextTotal < paidCents) {
          throw new HttpError(400, "The contracted amount cannot be less than deposits already paid.");
        }
        [updated] = await db.batch([
          updateBooking,
          db.update(s.vendorPaymentPlans).set({ totalAmountCents: nextTotal, updatedAt }).where(eq(s.vendorPaymentPlans.id, paymentPlan.id)),
          writeHistory,
        ]);
      } else {
        [updated] = await db.batch([updateBooking, writeHistory]);
      }
    } else {
      [updated] = await db.batch([updateBooking, writeHistory]);
    }
    if (updated.length === 0) throw new HttpError(404, "That booking no longer exists.");
    const all = await eventVendors.list(ctx, eventId);
    return all.find((row) => row.id === id)!;
  },
  async remove(ctx: RequestContext, eventId: string, id: string): Promise<void> {
    const [current] = await db
      .select()
      .from(s.eventVendors)
      .where(and(eq(s.eventVendors.id, id), eq(s.eventVendors.workspaceId, ctx.workspaceId), eq(s.eventVendors.eventId, eventId)))
      .limit(1);
    if (!current) throw new HttpError(404, "That booking no longer exists.");
    await db.batch([
      db
        .delete(s.eventVendors)
        .where(and(eq(s.eventVendors.id, id), eq(s.eventVendors.workspaceId, ctx.workspaceId), eq(s.eventVendors.eventId, eventId))),
      db.insert(s.eventHistory).values(
        historyValues(ctx, {
          eventId,
          resource: "vendor-booking",
          resourceId: id,
          action: "deleted",
          before: map.toEventVendor(current, null, true) as unknown as Record<string, unknown>,
          after: null,
        }),
      ),
    ]);
  },
  async reorder(ctx: RequestContext, eventId: string, orderedIds: string[]) {
    await requireOwnedEvent(ctx, eventId);
    const current = await eventVendors.list(ctx, eventId);
    const existingIds = new Set(current.map((row) => row.id));
    if (
      orderedIds.length !== current.length
      || new Set(orderedIds).size !== current.length
      || orderedIds.some((id) => !existingIds.has(id))
    ) {
      throw new HttpError(409, "The vendor list changed while it was being reordered. Refresh and try again.");
    }
    const updatedAt = new Date();
    const updates = orderedIds.map((id, index) => db
        .update(s.eventVendors)
        .set({ sortOrder: index + 1, updatedAt })
        .where(and(
          eq(s.eventVendors.id, id),
          eq(s.eventVendors.workspaceId, ctx.workspaceId),
          eq(s.eventVendors.eventId, eventId),
        )));
    if (updates.length > 0) {
      await db.batch(updates as [typeof updates[number], ...typeof updates[number][]]);
    }
    return eventVendors.list(ctx, eventId);
  },
};

/* ----------------------------------------------------------------- tickets */

export const tickets = {
  async list(ctx: RequestContext, eventId: string) {
    const rows = await db
      .select()
      .from(s.ticketTypes)
      .where(and(eq(s.ticketTypes.workspaceId, ctx.workspaceId), eq(s.ticketTypes.eventId, eventId)))
      .orderBy(asc(s.ticketTypes.sortOrder));
    return rows.map(map.toTicketType);
  },

  async listAll(ctx: RequestContext): Promise<TicketTypeWithEvent[]> {
    const rows = await db
      .select({ ticket: s.ticketTypes, event: s.events })
      .from(s.ticketTypes)
      .innerJoin(s.events, eq(s.ticketTypes.eventId, s.events.id))
      .where(eq(s.ticketTypes.workspaceId, ctx.workspaceId))
      .orderBy(asc(s.events.startsAt), asc(s.ticketTypes.sortOrder));
    return rows.map((row) => ({
      ...map.toTicketType(row.ticket),
      eventTitle: row.event.title,
      eventDate: row.event.startsAt.toISOString(),
      eventStatus: row.event.status,
      eventCategory: row.event.category,
    }));
  },

  async create(ctx: RequestContext, eventId: string, body: Body) {
    const name = str(body, "name").trim();
    const [duplicate] = await db.select({ id: s.ticketTypes.id }).from(s.ticketTypes).where(and(
      eq(s.ticketTypes.workspaceId, ctx.workspaceId),
      eq(s.ticketTypes.eventId, eventId),
      sql`lower(trim(${s.ticketTypes.name})) = lower(${name})`,
    )).limit(1);
    if (duplicate) throw new HttpError(409, `A ticket option named “${name}” already exists. Edit that option instead of adding it twice.`);
    const [{ maxOrder } = { maxOrder: 0 }] = await db
      .select({ maxOrder: sql<number>`coalesce(max(${s.ticketTypes.sortOrder}), 0)` })
      .from(s.ticketTypes)
      .where(eq(s.ticketTypes.eventId, eventId));
    const id = newId("tt");
    const priceCents = optInt(body, "priceCents") ?? 0;
    const fairMarketValueCents = optInt(body, "fairMarketValueCents");
    const fmvZeroConfirmed = optBool(body, "fmvZeroConfirmed") ?? false;
    if (priceCents > 0 && fairMarketValueCents === 0 && !fmvZeroConfirmed) throw new HttpError(409, "Confirm that this paid ticket provides no goods or services before using a $0 fair market value.");
    await db.insert(s.ticketTypes).values({
      id,
      workspaceId: ctx.workspaceId,
      eventId,
      name,
      description: optStr(body, "description"),
      priceCents,
      fairMarketValueCents,
      fmvZeroConfirmed,
      benefitsDescription: optStr(body, "benefitsDescription"),
      quantityTotal: optInt(body, "quantityTotal") ?? 0,
      isActive: optBool(body, "isActive") ?? true,
      sortOrder: Number(maxOrder) + 1,
    });
    const [row] = await db.select().from(s.ticketTypes).where(eq(s.ticketTypes.id, id)).limit(1);
    return map.toTicketType(row!);
  },

  async update(ctx: RequestContext, eventId: string, id: string, body: Body) {
    const [current] = await db
      .select()
      .from(s.ticketTypes)
      .where(and(eq(s.ticketTypes.id, id), eq(s.ticketTypes.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!current) throw new HttpError(404, "That ticket type no longer exists.");

    if ("name" in body) {
      const nextName = str(body, "name").trim();
      const [duplicate] = await db.select({ id: s.ticketTypes.id }).from(s.ticketTypes).where(and(
        eq(s.ticketTypes.workspaceId, ctx.workspaceId),
        eq(s.ticketTypes.eventId, eventId),
        ne(s.ticketTypes.id, id),
        sql`lower(trim(${s.ticketTypes.name})) = lower(${nextName})`,
      )).limit(1);
      if (duplicate) throw new HttpError(409, `Another ticket option is already named “${nextName}”.`);
    }

    const nextTotal = "quantityTotal" in body ? (optInt(body, "quantityTotal") ?? 0) : current.quantityTotal;
    if (nextTotal !== 0 && nextTotal < current.quantitySold) {
      throw new HttpError(409, `${current.quantitySold} of these are already sold — the allocation can't go below that.`);
    }
    const nextPrice = "priceCents" in body ? (optInt(body, "priceCents") ?? 0) : current.priceCents;
    const nextFmv = "fairMarketValueCents" in body ? optInt(body, "fairMarketValueCents") : current.fairMarketValueCents;
    const nextZeroConfirmed = "fmvZeroConfirmed" in body ? (optBool(body, "fmvZeroConfirmed") ?? false) : current.fmvZeroConfirmed;
    if (nextPrice > 0 && nextFmv === 0 && !nextZeroConfirmed) throw new HttpError(409, "Confirm that this paid ticket provides no goods or services before using a $0 fair market value.");

    const patch = patchFrom<Record<string, unknown>>(body, {
      name: (b) => str(b, "name"),
      description: (b) => optStr(b, "description"),
      priceCents: (b) => optInt(b, "priceCents") ?? 0,
      fairMarketValueCents: (b) => optInt(b, "fairMarketValueCents"),
      fmvZeroConfirmed: (b) => Boolean(b.fmvZeroConfirmed),
      benefitsDescription: (b) => optStr(b, "benefitsDescription"),
      quantityTotal: (b) => optInt(b, "quantityTotal") ?? 0,
      isActive: (b) => Boolean(b.isActive),
    });
    const updated = await db
      .update(s.ticketTypes)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(s.ticketTypes.id, id))
      .returning();
    return map.toTicketType(updated[0]!);
  },

  async remove(ctx: RequestContext, eventId: string, id: string): Promise<void> {
    await db
      .delete(s.ticketTypes)
      .where(and(eq(s.ticketTypes.id, id), eq(s.ticketTypes.workspaceId, ctx.workspaceId), eq(s.ticketTypes.eventId, eventId)));
  },
};

/* ------------------------------------------------------------------ raffle */

async function requireRaffleEnabled(ctx: RequestContext): Promise<void> {
  const [workspace] = await db.select({ enabled: s.workspaces.raffleEnabled, confirmed: s.workspaces.raffleRegistrationConfirmed })
    .from(s.workspaces).where(eq(s.workspaces.id, ctx.workspaceId)).limit(1);
  if (!workspace?.enabled || !workspace.confirmed) {
    throw new HttpError(409, "Raffle tools are off. Confirm the organization's California raffle registration in Fundraising settings before creating or selling raffle tickets.");
  }
}

export const raffle = {
  async list(ctx: RequestContext, eventId: string) {
    const rows = await db
      .select()
      .from(s.raffleItems)
      .where(and(eq(s.raffleItems.workspaceId, ctx.workspaceId), eq(s.raffleItems.eventId, eventId)))
      .orderBy(asc(s.raffleItems.createdAt));
    return rows.map(map.toRaffleItem);
  },
  async create(ctx: RequestContext, eventId: string, body: Body) {
    await requireRaffleEnabled(ctx);
    const id = newId("raf");
    await db.insert(s.raffleItems).values({
      id,
      workspaceId: ctx.workspaceId,
      eventId,
      name: str(body, "name"),
      description: optStr(body, "description"),
      imageUrl: optStr(body, "imageUrl"),
      ticketPriceCents: optInt(body, "ticketPriceCents") ?? 0,
      fairMarketValueCents: optInt(body, "fairMarketValueCents"),
      totalTickets: optInt(body, "totalTickets") ?? 0,
    });
    const [row] = await db.select().from(s.raffleItems).where(eq(s.raffleItems.id, id)).limit(1);
    return map.toRaffleItem(row!);
  },
  async update(ctx: RequestContext, eventId: string, id: string, body: Body) {
    await requireRaffleEnabled(ctx);
    const collectionStatus = "taxpayerIdCollectionStatus" in body ? str(body, "taxpayerIdCollectionStatus", "not_required") : null;
    if (collectionStatus && !["not_required", "required", "collected"].includes(collectionStatus)) throw new HttpError(400, "Choose a valid taxpayer-ID collection status.");
    const patch = patchFrom<Record<string, unknown>>(body, {
      name: (b) => str(b, "name"),
      description: (b) => optStr(b, "description"),
      ticketPriceCents: (b) => optInt(b, "ticketPriceCents") ?? 0,
      fairMarketValueCents: (b) => optInt(b, "fairMarketValueCents"),
      totalTickets: (b) => optInt(b, "totalTickets") ?? 0,
      status: (b) => str(b, "status", "open"),
      taxpayerIdCollectionStatus: (b) => str(b, "taxpayerIdCollectionStatus", "not_required"),
    });
    if (collectionStatus === "collected") {
      patch.taxpayerIdCollectedAt = new Date();
      patch.taxpayerIdCollectedBy = ctx.userId;
    } else if (collectionStatus) {
      patch.taxpayerIdCollectedAt = null;
      patch.taxpayerIdCollectedBy = null;
    }
    const updated = await db
      .update(s.raffleItems)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(s.raffleItems.id, id), eq(s.raffleItems.workspaceId, ctx.workspaceId)))
      .returning();
    if (updated.length === 0) throw new HttpError(404, "That raffle no longer exists.");
    return map.toRaffleItem(updated[0]!);
  },
  async remove(ctx: RequestContext, eventId: string, id: string): Promise<void> {
    await db
      .delete(s.raffleItems)
      .where(and(eq(s.raffleItems.id, id), eq(s.raffleItems.workspaceId, ctx.workspaceId), eq(s.raffleItems.eventId, eventId)));
  },
  async listTickets(ctx: RequestContext, eventId: string, raffleItemId: string) {
    const rows = await db
      .select()
      .from(s.raffleTickets)
      .where(and(eq(s.raffleTickets.workspaceId, ctx.workspaceId), eq(s.raffleTickets.raffleItemId, raffleItemId)))
      .orderBy(desc(s.raffleTickets.createdAt));
    return rows.map(map.toRaffleTicket);
  },

  async sellTickets(ctx: RequestContext, eventId: string, raffleItemId: string, body: Body) {
    await requireRaffleEnabled(ctx);
    const quantity = optInt(body, "quantity") ?? 1;
    const id = newId("rt");

    // One statement, so the remaining-allocation check and the increment cannot be split
    // by a concurrent sale. `sold_tickets` only moves if there is room.
    const [updated] = await db
      .update(s.raffleItems)
      .set({ soldTickets: sql`${s.raffleItems.soldTickets} + ${quantity}`, updatedAt: new Date() })
      .where(
        and(
          eq(s.raffleItems.id, raffleItemId),
          eq(s.raffleItems.workspaceId, ctx.workspaceId),
          eq(s.raffleItems.status, "open"),
          or(
            eq(s.raffleItems.totalTickets, 0),
            sql`${s.raffleItems.soldTickets} + ${quantity} <= ${s.raffleItems.totalTickets}`,
          )!,
        ),
      )
      .returning();

    if (!updated) {
      const [item] = await db.select().from(s.raffleItems).where(eq(s.raffleItems.id, raffleItemId)).limit(1);
      if (!item) throw new HttpError(404, "That raffle no longer exists.");
      if (item.status !== "open") throw new HttpError(409, `${item.name} is closed.`);
      const remaining = item.totalTickets === 0 ? Infinity : item.totalTickets - item.soldTickets;
      throw new HttpError(409, `Only ${remaining} tickets left for ${item.name}.`);
    }

    await db.insert(s.raffleTickets).values({
      id,
      workspaceId: ctx.workspaceId,
      eventId,
      raffleItemId,
      buyerName: str(body, "buyerName"),
      buyerEmail: str(body, "buyerEmail"),
      quantity,
    });
    const [row] = await db.select().from(s.raffleTickets).where(eq(s.raffleTickets.id, id)).limit(1);
    const [receiptContext] = await db.select({ workspace: s.workspaces, event: s.events }).from(s.events)
      .innerJoin(s.workspaces, eq(s.events.workspaceId, s.workspaces.id))
      .where(and(eq(s.events.id, eventId), eq(s.events.workspaceId, ctx.workspaceId))).limit(1);
    if (row && receiptContext?.workspace.legalName && receiptContext.workspace.ein && receiptContext.workspace.fundraisingOrgType) {
      const amountCents = updated.ticketPriceCents * quantity;
      const [sequence] = await db.update(s.workspaces).set({ receiptSequence: sql`${s.workspaces.receiptSequence} + 1`, updatedAt: new Date() })
        .where(eq(s.workspaces.id, ctx.workspaceId)).returning({ value: s.workspaces.receiptSequence });
      const receiptNumber = `${receiptContext.workspace.receiptPrefix}-${new Date().getUTCFullYear()}-${String(sequence!.value).padStart(6, "0")}`;
      const receiptId = newId("receipt");
      const publicToken = crypto.randomUUID();
      await db.insert(s.fundraisingReceipts).values({
        id: receiptId,
        workspaceId: ctx.workspaceId,
        eventId,
        type: "raffle",
        receiptNumber,
        publicToken,
        payerName: row.buyerName,
        payerEmail: row.buyerEmail,
        amountCents,
        fairMarketValueCents: amountCents,
        deductibleCents: 0,
        lineItems: [{ kind: "raffle", description: `${updated.name} raffle ticket × ${quantity} - not tax-deductible`, amountCents, fairMarketValueCents: amountCents, deductibleCents: 0 }],
      });
      await notifyCombinedFundraisingReceipt({
        receiptId,
        to: row.buyerEmail,
        payerName: row.buyerName,
        organizationName: receiptContext.workspace.legalName,
        eventTitle: receiptContext.event.title,
        receiptNumber,
        amountCents,
        deductibleCents: 0,
        receiptUrl: `${appOrigin().replace(/\/$/, "")}/receipt/${publicToken}`,
        corrected: false,
      });
    }
    return map.toRaffleTicket(row!);
  },

  async draw(ctx: RequestContext, eventId: string, raffleItemId: string) {
    await requireRaffleEnabled(ctx);
    const entries = await db
      .select()
      .from(s.raffleTickets)
      .where(and(eq(s.raffleTickets.workspaceId, ctx.workspaceId), eq(s.raffleTickets.raffleItemId, raffleItemId)));
    if (entries.length === 0) throw new HttpError(409, "No tickets have been sold yet.");

    // Weighted by quantity: ten tickets is ten chances, not one.
    const pool = entries.flatMap((entry) => Array.from({ length: entry.quantity }, () => entry));
    const winner = pool[Math.floor(Math.random() * pool.length)]!;
    const [raffleItem] = await db.select().from(s.raffleItems).where(eq(s.raffleItems.id, raffleItemId)).limit(1);
    if (!raffleItem) throw new HttpError(404, "That raffle no longer exists.");
    const netPrizeValue = Math.max(0, (raffleItem.fairMarketValueCents ?? 0) - raffleItem.ticketPriceCents);
    const w2gReviewRequired = netPrizeValue >= 60_000 && (raffleItem.ticketPriceCents === 0 || (raffleItem.fairMarketValueCents ?? 0) >= raffleItem.ticketPriceCents * 300);

    const updated = await db
      .update(s.raffleItems)
      .set({
        winnerName: winner.buyerName,
        winnerEmail: winner.buyerEmail,
        winnerTicketId: winner.id,
        drawnAt: new Date(),
        status: "drawn",
        w2gReviewRequired,
        taxpayerIdCollectionStatus: w2gReviewRequired ? "required" : "not_required",
        updatedAt: new Date(),
      })
      .where(and(eq(s.raffleItems.id, raffleItemId), eq(s.raffleItems.workspaceId, ctx.workspaceId)))
      .returning();
    if (w2gReviewRequired) await db.insert(s.checklistItems).values({ id: newId("cl"), workspaceId: ctx.workspaceId, eventId, title: `Review W-2G reporting for raffle winner: ${winner.buyerName}`, description: `Prize: ${raffleItem.name}. Confirm current IRS thresholds with the school's tax advisor and collect taxpayer ID through the school's approved secure process. Do not store a full taxpayer ID in Beebizy.`, category: "Fundraising", sortOrder: 999 });
    return map.toRaffleItem(updated[0]!);
  },
};

/* -------------------------------------------------- templates, boards, misc */

export const templates = {
  async list(ctx: RequestContext) {
    const rows = await db
      .select()
      .from(s.templates)
      .where(eq(s.templates.workspaceId, ctx.workspaceId))
      .orderBy(asc(s.templates.name));
    return rows.map(map.toTemplate);
  },
  async get(ctx: RequestContext, id: string) {
    const [row] = await db
      .select()
      .from(s.templates)
      .where(and(eq(s.templates.id, id), eq(s.templates.workspaceId, ctx.workspaceId)))
      .limit(1);
    if (!row) return null;
    return { ...map.toTemplate(row), ...map.toTemplateContents(row) };
  },
  async create(ctx: RequestContext, body: Body) {
    const id = newId("tpl");
    await db.insert(s.templates).values({
      id,
      workspaceId: ctx.workspaceId,
      name: str(body, "name"),
      description: optStr(body, "description"),
      category: str(body, "category", "Other"),
      defaultCapacity: optInt(body, "defaultCapacity"),
    });
    return (await templates.get(ctx, id))!;
  },
  async update(ctx: RequestContext, id: string, body: Body) {
    const patch = patchFrom<Record<string, unknown>>(body, {
      name: (b) => str(b, "name"),
      description: (b) => optStr(b, "description"),
      category: (b) => str(b, "category", "Other"),
      defaultCapacity: (b) => optInt(b, "defaultCapacity"),
    });
    const updated = await db
      .update(s.templates)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(s.templates.id, id), eq(s.templates.workspaceId, ctx.workspaceId)))
      .returning();
    if (updated.length === 0) throw new HttpError(404, "That template no longer exists.");
    return map.toTemplate(updated[0]!);
  },
  async replaceContents(ctx: RequestContext, id: string, contents: TemplateContents) {
    const updated = await db
      .update(s.templates)
      .set({ contents, updatedAt: new Date() })
      .where(and(eq(s.templates.id, id), eq(s.templates.workspaceId, ctx.workspaceId)))
      .returning();
    if (updated.length === 0) throw new HttpError(404, "That template no longer exists.");
    return { ...map.toTemplate(updated[0]!), ...map.toTemplateContents(updated[0]!) };
  },
  async remove(ctx: RequestContext, id: string): Promise<void> {
    requireRole(ctx, ["owner", "admin"]);
    await db.delete(s.templates).where(and(eq(s.templates.id, id), eq(s.templates.workspaceId, ctx.workspaceId)));
  },
};

export const canvases = {
  async list(ctx: RequestContext): Promise<Canvas[]> {
    const rows = await db
      .select()
      .from(s.canvases)
      .where(eq(s.canvases.workspaceId, ctx.workspaceId))
      .orderBy(desc(s.canvases.createdAt));
    return rows.map(map.toCanvas);
  },
  async get(ctx: RequestContext, id: string): Promise<Canvas | null> {
    const [row] = await db
      .select()
      .from(s.canvases)
      .where(and(eq(s.canvases.id, id), eq(s.canvases.workspaceId, ctx.workspaceId)))
      .limit(1);
    return row ? map.toCanvas(row) : null;
  },
  async create(ctx: RequestContext, body: Body): Promise<Canvas> {
    const id = newId("cvs");
    await db.insert(s.canvases).values({
      id,
      workspaceId: ctx.workspaceId,
      name: str(body, "name"),
      description: optStr(body, "description"),
      eventId: optStr(body, "eventId"),
    });
    return (await canvases.get(ctx, id))!;
  },
  async update(ctx: RequestContext, id: string, body: Body): Promise<Canvas> {
    const patch = patchFrom<Record<string, unknown>>(body, {
      name: (b) => str(b, "name"),
      description: (b) => optStr(b, "description"),
      eventId: (b) => optStr(b, "eventId"),
    });
    const updated = await db
      .update(s.canvases)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(s.canvases.id, id), eq(s.canvases.workspaceId, ctx.workspaceId)))
      .returning();
    if (updated.length === 0) throw new HttpError(404, "That board no longer exists.");
    return map.toCanvas(updated[0]!);
  },
  async replaceCards(ctx: RequestContext, id: string, cards: CanvasCard[]): Promise<Canvas> {
    const updated = await db
      .update(s.canvases)
      .set({ cards, updatedAt: new Date() })
      .where(and(eq(s.canvases.id, id), eq(s.canvases.workspaceId, ctx.workspaceId)))
      .returning();
    if (updated.length === 0) throw new HttpError(404, "That board no longer exists.");
    return map.toCanvas(updated[0]!);
  },
  async remove(ctx: RequestContext, id: string): Promise<void> {
    await db.delete(s.canvases).where(and(eq(s.canvases.id, id), eq(s.canvases.workspaceId, ctx.workspaceId)));
  },
};

/** The event context a floorplan history entry carries, so the plan can be read back. */
async function floorplanContext(ctx: RequestContext, eventId: string) {
  const event = await events.get(ctx, eventId);
  if (!event) throw new HttpError(404, "That event no longer exists.");
  return {
    locationId: event.locationId,
    location: event.location,
    guestCount: event.registrationCount,
    capacity: event.capacity,
  };
}

async function ownedFloorplan(ctx: RequestContext, id: string) {
  const [row] = await db
    .select()
    .from(s.floorplans)
    .where(and(eq(s.floorplans.id, id), eq(s.floorplans.workspaceId, ctx.workspaceId)))
    .limit(1);
  if (!row) throw new HttpError(404, "That floorplan no longer exists.");
  requireEventAccess(ctx, row.eventId);
  return row;
}

export const floorplan = {
  async list(ctx: RequestContext, eventId: string): Promise<Floorplan[]> {
    await requireOwnedEvent(ctx, eventId);
    const rows = await db
      .select()
      .from(s.floorplans)
      .where(and(eq(s.floorplans.eventId, eventId), eq(s.floorplans.workspaceId, ctx.workspaceId)))
      .orderBy(asc(s.floorplans.createdAt));
    return rows.map(map.toFloorplan);
  },

  async create(ctx: RequestContext, eventId: string, draft: FloorplanDraft): Promise<Floorplan> {
    const context = await floorplanContext(ctx, eventId);
    const parsed = parseFloorplanDraft(draft);
    const id = newId("fp");
    const updatedAt = new Date();
    const stored = writeStoredFloorplan(parsed);
    const [saved] = await db.batch([
      db
        .insert(s.floorplans)
        .values({ id, eventId, workspaceId: ctx.workspaceId, name: parsed.name, items: stored, updatedAt })
        .returning(),
      db.insert(s.eventHistory).values(
        historyValues(ctx, {
          eventId,
          resource: "floorplan",
          resourceId: id,
          action: "created",
          before: null,
          after: { id, eventId, ...parsed, updatedAt: updatedAt.toISOString(), ...context },
        }),
      ),
    ]);
    return map.toFloorplan(saved[0]!);
  },

  async save(ctx: RequestContext, id: string, draft: FloorplanDraft): Promise<Floorplan> {
    const before = await ownedFloorplan(ctx, id);
    const context = await floorplanContext(ctx, before.eventId);
    const parsed = parseFloorplanDraft(draft);
    const updatedAt = new Date();
    const stored = writeStoredFloorplan(parsed);
    const [saved] = await db.batch([
      db
        .update(s.floorplans)
        .set({ name: parsed.name, items: stored, updatedAt })
        .where(and(eq(s.floorplans.id, id), eq(s.floorplans.workspaceId, ctx.workspaceId)))
        .returning(),
      db.insert(s.eventHistory).values(
        historyValues(ctx, {
          eventId: before.eventId,
          resource: "floorplan",
          resourceId: id,
          action: "updated",
          before: map.toFloorplan(before) as unknown as Record<string, unknown>,
          after: { id, eventId: before.eventId, ...parsed, updatedAt: updatedAt.toISOString(), ...context },
        }),
      ),
    ]);
    return map.toFloorplan(saved[0]!);
  },

  async share(ctx: RequestContext, eventId: string, id: string): Promise<{ shareToken: string }> {
    const plan = await ownedFloorplan(ctx, id);
    if (plan.eventId !== eventId) throw new HttpError(404, "That floorplan no longer exists.");
    const candidateToken = crypto.randomUUID().replaceAll("-", "");
    const [link] = await db.insert(s.floorplanShareLinks).values({
      id: newId("floorplan-share"),
      workspaceId: ctx.workspaceId,
      eventId,
      floorplanId: id,
      publicToken: candidateToken,
    }).onConflictDoUpdate({
      target: s.floorplanShareLinks.floorplanId,
      set: { updatedAt: new Date() },
    }).returning({ publicToken: s.floorplanShareLinks.publicToken });
    return { shareToken: link!.publicToken };
  },

  async remove(ctx: RequestContext, id: string): Promise<void> {
    const before = await ownedFloorplan(ctx, id);
    await db.batch([
      db.delete(s.floorplans).where(and(eq(s.floorplans.id, id), eq(s.floorplans.workspaceId, ctx.workspaceId))),
      db.insert(s.eventHistory).values(
        historyValues(ctx, {
          eventId: before.eventId,
          resource: "floorplan",
          resourceId: id,
          action: "deleted",
          before: map.toFloorplan(before) as unknown as Record<string, unknown>,
          after: null,
        }),
      ),
    ]);
  },
};

/** Resolves one floorplan-specific capability token without exposing the event workspace. */
export async function publicFloorplan(shareToken: string): Promise<PublicFloorplanPayload | null> {
  const [row] = await db.select({ plan: s.floorplans, event: s.events })
    .from(s.floorplanShareLinks)
    .innerJoin(s.floorplans, and(
      eq(s.floorplans.id, s.floorplanShareLinks.floorplanId),
      eq(s.floorplans.eventId, s.floorplanShareLinks.eventId),
      eq(s.floorplans.workspaceId, s.floorplanShareLinks.workspaceId),
    ))
    .innerJoin(s.events, and(
      eq(s.events.id, s.floorplanShareLinks.eventId),
      eq(s.events.workspaceId, s.floorplanShareLinks.workspaceId),
    ))
    .where(and(
      eq(s.floorplanShareLinks.publicToken, shareToken),
      isNull(s.floorplanShareLinks.revokedAt),
    ))
    .limit(1);
  if (!row) return null;
  return {
    eventTitle: row.event.title,
    eventDate: row.event.startsAt.toISOString(),
    floorplan: map.toFloorplan(row.plan),
  };
}

/* ----------------------------------------------------------------- members */

/**
 * Who can do what in this workspace.
 *
 * Only an owner changes roles or removes people — the "super admin" of the request. An
 * owner cannot demote or remove the last owner, because a workspace nobody can administer
 * is unrecoverable without support.
 */
async function claimInviteForExistingAccount(
  ctx: RequestContext,
  invite: {
    id: string;
    workspaceId: string;
    role: "owner" | "admin" | "member";
    eventScopeId: string | null;
    createdAt: Date;
  },
  account: { userId: string; name: string | null; email: string },
): Promise<WorkspaceMember> {
  const [inserted] = await db
    .insert(s.workspaceMembers)
    .values({
      workspaceId: invite.workspaceId,
      userId: account.userId,
      email: account.email,
      role: invite.role,
      eventScopeId: invite.eventScopeId,
    })
    .onConflictDoNothing()
    .returning();
  const [member] = inserted
    ? [inserted]
    : await db.select().from(s.workspaceMembers).where(and(
        eq(s.workspaceMembers.workspaceId, invite.workspaceId),
        eq(s.workspaceMembers.userId, account.userId),
      )).limit(1);
  if (!member) throw new HttpError(500, "The existing account could not be added to this workspace.");

  await db.update(s.workspaceInvites).set({
    acceptedAt: new Date(),
    acceptedUserId: account.userId,
  }).where(eq(s.workspaceInvites.id, invite.id));

  return {
    userId: account.userId,
    role: member.role,
    status: "active",
    name: account.name,
    email: account.email,
    isSelf: account.userId === ctx.userId,
    joinedAt: member.createdAt.toISOString(),
    eventScopeId: member.eventScopeId,
    eventScopeTitle: member.eventScopeId ? (await events.get(ctx, member.eventScopeId))?.title ?? null : null,
  };
}

export const members = {
  /** Everyone with a seat: those who have signed in, and those still holding an invite. */
  async list(ctx: RequestContext): Promise<WorkspaceMember[]> {
    const [rows, invites] = await Promise.all([
      db
        .select({ member: s.workspaceMembers, eventScopeTitle: s.events.title })
        .from(s.workspaceMembers)
        .leftJoin(s.events, eq(s.workspaceMembers.eventScopeId, s.events.id))
        .where(eq(s.workspaceMembers.workspaceId, ctx.workspaceId))
        .orderBy(asc(s.workspaceMembers.createdAt)),
      db
        .select({ invite: s.workspaceInvites, eventScopeTitle: s.events.title })
        .from(s.workspaceInvites)
        .leftJoin(s.events, eq(s.workspaceInvites.eventScopeId, s.events.id))
        .where(and(eq(s.workspaceInvites.workspaceId, ctx.workspaceId), isNull(s.workspaceInvites.acceptedAt)))
        .orderBy(asc(s.workspaceInvites.createdAt)),
    ]);

    // One call for the whole page rather than one per member.
    const directory = await lookupUsers(rows.map((row) => row.member.userId));
    const emailBackfills = rows.flatMap((row) => {
      const verifiedEmail = directory.get(row.member.userId)?.email ?? null;
      if (!verifiedEmail || verifiedEmail === row.member.email) return [];
      return [db.update(s.workspaceMembers).set({ email: verifiedEmail }).where(and(
        eq(s.workspaceMembers.workspaceId, ctx.workspaceId), eq(s.workspaceMembers.userId, row.member.userId),
      ))];
    });
    if (emailBackfills.length) await Promise.all(emailBackfills);
    const active: WorkspaceMember[] = rows.map((row) => ({
      userId: row.member.userId,
      role: row.member.role,
      status: "active",
      name: directory.get(row.member.userId)?.name ?? null,
      email: directory.get(row.member.userId)?.email ?? row.member.email,
      isSelf: row.member.userId === ctx.userId,
      joinedAt: row.member.createdAt.toISOString(),
      eventScopeId: row.member.eventScopeId,
      eventScopeTitle: row.eventScopeTitle,
    }));

    const pending: WorkspaceMember[] = invites.map(({ invite, eventScopeTitle }) => ({
      userId: null,
      role: invite.role,
      status: "invited",
      name: null,
      email: invite.email,
      isSelf: false,
      joinedAt: invite.createdAt.toISOString(),
      eventScopeId: invite.eventScopeId,
      eventScopeTitle,
    }));

    return [...active, ...pending];
  },

  /**
   * Grants someone a seat before they have ever signed in.
   *
   * The invite is what lets them through the door *and* what puts them in this workspace
   * with the intended role. Without it a new address is refused outright, and an address
   * that is somehow let through lands in a fresh empty workspace of its own.
   */
  async invite(
    ctx: RequestContext,
    rawEmail: string,
    role: string,
    rawEventScopeId?: string | null,
  ): Promise<InviteResult> {
    requireRole(ctx, ["owner"]);
    requireWorkspaceAccess(ctx);
    const email = rawEmail.trim().toLowerCase();
    const eventScopeId = rawEventScopeId?.trim() || null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "That is not a valid email address.");
    if (!(WORKSPACE_ROLES as readonly string[]).includes(role)) {
      throw new HttpError(400, `role must be one of ${WORKSPACE_ROLES.join(", ")}.`);
    }
    if (eventScopeId) {
      if (role !== "member") throw new HttpError(400, "Event collaborators must use the member role.");
      await requireOwnedEvent(ctx, eventScopeId);
    }

    const existingAccount = await lookupUserByEmail(email);
    if (existingAccount) {
      const [active] = await db.select().from(s.workspaceMembers).where(and(
        eq(s.workspaceMembers.workspaceId, ctx.workspaceId),
        eq(s.workspaceMembers.userId, existingAccount.userId),
      )).limit(1);
      if (active) {
        return {
          member: {
            userId: existingAccount.userId,
            role: active.role,
            status: "active",
            name: existingAccount.name,
            email,
            isSelf: existingAccount.userId === ctx.userId,
            joinedAt: active.createdAt.toISOString(),
            eventScopeId: active.eventScopeId,
            eventScopeTitle: active.eventScopeId ? (await events.get(ctx, active.eventScopeId))?.title ?? null : null,
          },
          emailSent: false,
        };
      }
    }

    const [existing] = await db
      .select()
      .from(s.workspaceInvites)
      .where(and(eq(s.workspaceInvites.email, email), isNull(s.workspaceInvites.acceptedAt)))
      .limit(1);
    if (existing) {
      if (existing.workspaceId !== ctx.workspaceId) {
        throw new HttpError(409, "That address already has a pending invite to another workspace.");
      }
      // Re-inviting is how the role on an unclaimed seat is corrected.
      const [updated] = await db
        .update(s.workspaceInvites)
        .set({ role: role as "member", eventScopeId })
        .where(eq(s.workspaceInvites.id, existing.id))
        .returning();
      if (existingAccount) {
        return {
          member: await claimInviteForExistingAccount(ctx, updated!, existingAccount),
          emailSent: false,
        };
      }
      return {
        member: {
          userId: null,
          role: updated!.role,
          status: "invited",
          name: null,
          email,
          isSelf: false,
          joinedAt: updated!.createdAt.toISOString(),
          eventScopeId: updated!.eventScopeId,
          eventScopeTitle: eventScopeId ? (await events.get(ctx, eventScopeId))?.title ?? null : null,
        },
        // Re-inviting corrects a role on a seat already offered; mailing them again to
        // say so would be noise.
        emailSent: false,
      };
    }
    const inviteId = newId("inv");
    const entitlementLock = db
      .select({ locked: sql<number>`pg_advisory_xact_lock(hashtext(${ctx.workspaceId}))` })
      .from(s.workspaces)
      .where(eq(s.workspaces.id, ctx.workspaceId))
      .limit(1);
    const inviteInsert = db
      .insert(s.workspaceInvites)
      .select(
        db
          .select(workspaceInviteInsertSelection(inviteId, email, role as "owner" | "admin" | "member", eventScopeId, ctx.userId))
          .from(s.workspaces)
          .where(
            and(
              eq(s.workspaces.id, ctx.workspaceId),
              isNull(s.workspaces.stripeCheckoutSessionId),
              /*
               * Every metered plan buys a seat count - Solo two, Team ten - and the count
               * is taken from the plan the workspace is actually on.
               *
               * The total is worked out inside the same INSERT ... SELECT, under the
               * advisory lock taken above, so two owners inviting at once cannot both
               * read "one seat left" and both take it. Unclaimed invites count: a seat
               * that has been offered is spent until it is revoked, otherwise a workspace
               * could hold out ten invitations and let whoever answers first through.
               */
              workspaceFitsPlanSeatLimit(s.workspaces.id, 1),
            ),
          ),
      )
      .returning();
    const [, createdRows] = await db.batch([entitlementLock, inviteInsert]);
    const created = createdRows[0];
    if (!created) {
      const plan = effectivePlan(ctx.access);
      const seats = PLAN_SEAT_LIMITS[plan];
      throw new HttpError(
        403,
        seats === null
          ? "That invitation could not be created. Try again in a moment."
          : `${PLAN_NAMES[plan]} includes ${seats} team members, and this workspace has used them.${
              plan === "solo" ? " Upgrade to Team to invite more." : " Contact Beebizy to add more seats."
            }`,
      );
    }

    const emailSent = await sendInvitationEmail(email, invitationAcceptanceUrl(appOrigin()));

    if (existingAccount) {
      return {
        member: await claimInviteForExistingAccount(ctx, created!, existingAccount),
        emailSent,
      };
    }

    return {
      member: {
        userId: null,
        role: created!.role,
        status: "invited",
        name: null,
        email,
        isSelf: false,
        joinedAt: created!.createdAt.toISOString(),
        eventScopeId: created!.eventScopeId,
        eventScopeTitle: eventScopeId ? (await events.get(ctx, eventScopeId))?.title ?? null : null,
      },
      emailSent,
    };
  },

  /** Takes back an unclaimed seat. */
  async revokeInvite(ctx: RequestContext, rawEmail: string): Promise<void> {
    requireRole(ctx, ["owner"]);
    const email = rawEmail.trim().toLowerCase();
    await db
      .delete(s.workspaceInvites)
      .where(
        and(
          eq(s.workspaceInvites.email, email),
          eq(s.workspaceInvites.workspaceId, ctx.workspaceId),
          isNull(s.workspaceInvites.acceptedAt),
        ),
      );
    // Otherwise the link in their inbox still works after the seat was taken back.
    await revokeInvitationEmail(email);
  },

  async setRole(ctx: RequestContext, userId: string, role: string, changeId: string): Promise<MemberRoleChangeResult> {
    requireRole(ctx, ["owner"]);
    if (!(WORKSPACE_ROLES as readonly string[]).includes(role)) {
      throw new HttpError(400, `role must be one of ${WORKSPACE_ROLES.join(", ")}.`);
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(changeId)) {
      throw new HttpError(400, "A valid role-change request id is required.");
    }
    const [current] = await db.select().from(s.workspaceMembers).where(and(
      eq(s.workspaceMembers.workspaceId, ctx.workspaceId), eq(s.workspaceMembers.userId, userId),
    )).limit(1);
    if (!current) throw new HttpError(404, "That person is not in this workspace.");
    if (current.eventScopeId && role !== "member") {
      throw new HttpError(409, "Event-only collaborators must remain members. Remove the event restriction before granting workspace-wide Admin or Owner access.");
    }

    const [directory, [workspace]] = await Promise.all([
      lookupUsers([userId]),
      db.select({ name: s.workspaces.name }).from(s.workspaces).where(eq(s.workspaces.id, ctx.workspaceId)).limit(1),
    ]);
    const account = directory.get(userId);
    const memberFrom = (row: typeof current): WorkspaceMember => ({
      userId,
      role: row.role,
      status: "active",
      name: account?.name ?? null,
      email: account?.email ?? row.email,
      isSelf: userId === ctx.userId,
      joinedAt: row.createdAt.toISOString(),
      eventScopeId: row.eventScopeId,
      eventScopeTitle: null,
    });
    if (current.role === role) {
      const member = memberFrom(current);
      member.eventScopeTitle = current.eventScopeId ? (await events.get(ctx, current.eventScopeId))?.title ?? null : null;
      const [existingNotification] = await db.select({ id: s.memberRoleNotifications.id, status: s.memberRoleNotifications.status })
        .from(s.memberRoleNotifications).where(and(
          eq(s.memberRoleNotifications.workspaceId, ctx.workspaceId),
          eq(s.memberRoleNotifications.userId, userId),
          eq(s.memberRoleNotifications.changeId, changeId),
          eq(s.memberRoleNotifications.newRole, role as "member"),
        )).limit(1);
      if (!existingNotification) return { member, emailSent: false, roleChanged: false, notificationStatus: "not-needed" };
      const delivery = await deliverMemberRoleNotification(existingNotification.id).catch(() => "queued" as const);
      const sent = delivery === "sent" || delivery === "already-sent";
      return { member, emailSent: sent, roleChanged: false, notificationStatus: sent ? "sent" : "queued" };
    }
    const notificationId = newId("role-notify");
    const recipientEmail = account?.email ?? current.email;

    const ownerLock = db.select({ locked: sql<number>`pg_advisory_xact_lock(hashtext(${ctx.workspaceId}))` })
      .from(s.workspaces).where(eq(s.workspaces.id, ctx.workspaceId)).limit(1);
    const roleUpdate = db
      .update(s.workspaceMembers)
      .set({ role: role as "member" })
      .where(and(
        eq(s.workspaceMembers.workspaceId, ctx.workspaceId),
        eq(s.workspaceMembers.userId, userId),
        sql`not exists (
          select 1 from member_role_notifications active_role_notice
          where active_role_notice.workspace_id = ${ctx.workspaceId}
            and active_role_notice.user_id = ${userId}
            and active_role_notice.status = 'processing'
        )`,
        roleChangeOwnerGuard(ctx.workspaceId, userId, role as "member"),
      ))
      .returning();
    const supersedeOlderNotifications = db.update(s.memberRoleNotifications).set({
      status: "superseded",
      lockedAt: null,
      leaseToken: null,
      updatedAt: new Date(),
    }).where(and(
      eq(s.memberRoleNotifications.workspaceId, ctx.workspaceId),
      eq(s.memberRoleNotifications.userId, userId),
      inArray(s.memberRoleNotifications.status, ["pending", "processing"]),
      or(ne(s.memberRoleNotifications.changeId, changeId), ne(s.memberRoleNotifications.newRole, role as "member")),
      sql`exists (
        select 1 from workspace_members member_after_role_change
        where member_after_role_change.workspace_id = ${ctx.workspaceId}
          and member_after_role_change.user_id = ${userId}
          and member_after_role_change.role = ${role}::workspace_role
      )`,
    ));
    const notificationInsert = db.execute(sql`
      insert into member_role_notifications (
        id, workspace_id, user_id, change_id, recipient_email, member_name, workspace_name, new_role
      )
      select
        ${notificationId}, ${ctx.workspaceId}, ${userId}, ${changeId}, ${recipientEmail},
        ${account?.name ?? recipientEmail ?? "team member"}, ${workspace?.name ?? "Beebizy"}, ${role}::workspace_role
      from workspace_members member_after_role_change
      where member_after_role_change.workspace_id = ${ctx.workspaceId}
        and member_after_role_change.user_id = ${userId}
        and member_after_role_change.role = ${role}::workspace_role
      on conflict (workspace_id, user_id, change_id, new_role) do nothing
    `);
    const [, updatedRows] = await db.batch([ownerLock, roleUpdate, supersedeOlderNotifications, notificationInsert]);
    const updated = updatedRows[0];
    if (!updated) {
      const [sending] = await db.select({ id: s.memberRoleNotifications.id }).from(s.memberRoleNotifications).where(and(
        eq(s.memberRoleNotifications.workspaceId, ctx.workspaceId),
        eq(s.memberRoleNotifications.userId, userId),
        eq(s.memberRoleNotifications.status, "processing"),
      )).limit(1);
      if (sending) throw new HttpError(409, "A role notification is being sent. Wait a few seconds, then change this person's role again.");
      throw new HttpError(409, "A workspace needs at least one owner. Make someone else an owner first.");
    }

    const member = memberFrom(updated);
    const [queuedNotification] = await db.select({ id: s.memberRoleNotifications.id }).from(s.memberRoleNotifications).where(and(
      eq(s.memberRoleNotifications.workspaceId, ctx.workspaceId),
      eq(s.memberRoleNotifications.userId, userId),
      eq(s.memberRoleNotifications.changeId, changeId),
      eq(s.memberRoleNotifications.newRole, role as "member"),
    )).limit(1);
    if (!queuedNotification) throw new HttpError(500, "The role changed, but its notification could not be queued.");
    let delivery: Awaited<ReturnType<typeof deliverMemberRoleNotification>> = "queued";
    try {
      delivery = await deliverMemberRoleNotification(queuedNotification.id);
    } catch (error) {
      // The outbox row committed with the role change. Cron will retry even if this
      // request lost its connection while making the immediate delivery attempt.
      console.warn("ROLE_NOTIFICATION_IMMEDIATE_ATTEMPT_FAILED", queuedNotification.id, error instanceof Error ? error.message : String(error));
    }
    return { member, emailSent: delivery === "sent" || delivery === "already-sent", roleChanged: true, notificationStatus: delivery === "sent" || delivery === "already-sent" ? "sent" : "queued" };
  },

  async remove(ctx: RequestContext, userId: string): Promise<void> {
    requireRole(ctx, ["owner"]);
    const [current] = await db.select({ role: s.workspaceMembers.role }).from(s.workspaceMembers).where(and(
      eq(s.workspaceMembers.workspaceId, ctx.workspaceId), eq(s.workspaceMembers.userId, userId),
    )).limit(1);
    if (!current) return;
    const ownerLock = db.select({ locked: sql<number>`pg_advisory_xact_lock(hashtext(${ctx.workspaceId}))` })
      .from(s.workspaces).where(eq(s.workspaces.id, ctx.workspaceId)).limit(1);
    const memberDelete = db
      .delete(s.workspaceMembers)
      .where(and(
        eq(s.workspaceMembers.workspaceId, ctx.workspaceId),
        eq(s.workspaceMembers.userId, userId),
        sql`not exists (
          select 1 from member_role_notifications active_role_notice
          where active_role_notice.workspace_id = ${ctx.workspaceId}
            and active_role_notice.user_id = ${userId}
            and active_role_notice.status = 'processing'
        )`,
        roleRemovalOwnerGuard(ctx.workspaceId, userId),
      ))
      .returning({ userId: s.workspaceMembers.userId });
    const supersedeNotifications = db.update(s.memberRoleNotifications).set({ status: "superseded", lockedAt: null, leaseToken: null, updatedAt: new Date() }).where(and(
      eq(s.memberRoleNotifications.workspaceId, ctx.workspaceId),
      eq(s.memberRoleNotifications.userId, userId),
      inArray(s.memberRoleNotifications.status, ["pending", "processing"]),
      sql`not exists (
        select 1 from workspace_members remaining_member
        where remaining_member.workspace_id = ${ctx.workspaceId}
          and remaining_member.user_id = ${userId}
      )`,
    ));
    const [, removed] = await db.batch([ownerLock, memberDelete, supersedeNotifications]);
    if (removed.length === 0) {
      const [sending] = await db.select({ id: s.memberRoleNotifications.id }).from(s.memberRoleNotifications).where(and(
        eq(s.memberRoleNotifications.workspaceId, ctx.workspaceId),
        eq(s.memberRoleNotifications.userId, userId),
        eq(s.memberRoleNotifications.status, "processing"),
      )).limit(1);
      if (sending) throw new HttpError(409, "A role notification is being sent. Wait a few seconds, then remove this person.");
      if (current.role === "owner") throw new HttpError(409, "A workspace needs at least one owner. Make someone else an owner first.");
    }
  },
};

export const history = {
  async list(ctx: RequestContext, eventId: string): Promise<EventHistoryEntry[]> {
    const rows = await db
      .select()
      .from(s.eventHistory)
      .where(and(eq(s.eventHistory.workspaceId, ctx.workspaceId), eq(s.eventHistory.eventId, eventId)))
      .orderBy(desc(s.eventHistory.createdAt))
      .limit(100);
    return rows.map((row) => {
      if (row.resource !== "vendor-booking" || canManageClientPricing(ctx)) return map.toEventHistory(row);
      return map.toEventHistory({
        ...row,
        before: row.before && { ...row.before, clientChargeCents: null },
        after: row.after && { ...row.after, clientChargeCents: null },
      });
    });
  },
};

export const teamUpdates = {
  async list(ctx: RequestContext, eventId: string): Promise<TeamUpdate[]> {
    await requireOwnedEvent(ctx, eventId);
    const rows = await db.select().from(s.eventHistory)
      .where(and(eq(s.eventHistory.workspaceId, ctx.workspaceId), eq(s.eventHistory.eventId, eventId), eq(s.eventHistory.resource, "team-update")))
      .orderBy(desc(s.eventHistory.createdAt)).limit(50);
    return rows.map(map.toEventHistory).map(teamUpdateFromHistory);
  },
  async create(ctx: RequestContext, eventId: string, body: Body): Promise<TeamUpdate> {
    await requireOwnedEvent(ctx, eventId);
    const message = labelFrom(body, "message", 1_000);
    if (!message) throw new HttpError(400, "Write an update before sending it.");
    const kind = str(body, "kind", "general");
    if (!(TEAM_UPDATE_KINDS as readonly string[]).includes(kind)) throw new HttpError(400, "Choose a valid update type.");
    const parsedKind = teamUpdateKind(kind);
    const id = newId("update");
    const createdAt = new Date();
    await db.insert(s.eventHistory).values({
      id, workspaceId: ctx.workspaceId, eventId, actorId: ctx.userId, resource: "team-update", resourceId: id,
      action: "created", summary: message, before: null, after: { kind, message }, createdAt,
    });
    const update: TeamUpdate = { id, eventId, actorId: ctx.userId, kind: parsedKind, message, createdAt: createdAt.toISOString() };
    if (body.notifyTeam === false) return update;
    const [event, team] = await Promise.all([events.get(ctx, eventId), members.list(ctx)]);
    if (event) {
      const outcomes = await Promise.all(team.filter((member) => member.status === "active" && member.email).map((member) => notifyTeamUpdate({
        to: member.email!, eventTitle: event.title, kind: parsedKind,
        message, url: `${appOrigin()}/app/events/${eventId}`,
      })));
      update.emailDelivery = {
        sent: outcomes.filter((outcome) => outcome.status === "sent").length,
        notSent: outcomes.filter((outcome) => outcome.status !== "sent").length,
      };
    }
    return update;
  },
};

/**
 * Bounded, workspace-scoped evidence for the planning assistant. This deliberately
 * reads structured completed-event records instead of exposing the raw history log or
 * another customer's data to the model.
 */
export const planningMemory = {
  async list(ctx: RequestContext, target: Event): Promise<PastEventPlanningRecord[]> {
    const completed = await events.list(ctx, { status: "completed", experience: target.experience });
    const selected = selectSimilarPastEvents(
      target,
      completed.map((event) => ({ event, budget: [], checklist: [], runOfShow: [], moodCaptions: [], floorplanShapes: [] })),
    );
    const eventIds = selected.map((record) => record.event.id);
    if (eventIds.length === 0) return [];

    const [budgets, checklistRows, cues, moods, planRows] = await Promise.all([
      db.select().from(s.budgetItems).where(and(eq(s.budgetItems.workspaceId, ctx.workspaceId), inArray(s.budgetItems.eventId, eventIds))),
      db.select().from(s.checklistItems).where(and(eq(s.checklistItems.workspaceId, ctx.workspaceId), inArray(s.checklistItems.eventId, eventIds))),
      db.select().from(s.runOfShowItems).where(and(eq(s.runOfShowItems.workspaceId, ctx.workspaceId), inArray(s.runOfShowItems.eventId, eventIds))),
      db.select().from(s.moodBoardImages).where(and(eq(s.moodBoardImages.workspaceId, ctx.workspaceId), inArray(s.moodBoardImages.eventId, eventIds))),
      db.select().from(s.floorplans).where(and(eq(s.floorplans.workspaceId, ctx.workspaceId), inArray(s.floorplans.eventId, eventIds))),
    ]);

    return selected.map(({ event }) => {
      const eventStart = new Date(event.date).getTime();
      // Every room, not just the first: an event laid out across a ballroom and a
      // terrace used both, and planning from one of them describes half the evening.
      const floorplanShapes: PastEventPlanningRecord["floorplanShapes"] = [];
      for (const row of planRows.filter((plan) => plan.eventId === event.id)) {
        try {
          const stored = readStoredFloorplan(row.items);
          floorplanShapes.push(...stored.items.map((item) => item.shape));
        } catch {
          // Older opaque layouts should not prevent the rest of the event evidence
          // from informing a new plan.
        }
      }
      return {
        event,
        budget: budgets.filter((row) => row.eventId === event.id).map((row) => ({
          name: row.name,
          category: row.category,
          type: row.type,
          estimatedCents: row.estimatedCents,
          actualCents: row.actualCents,
          notes: row.notes,
          sortOrder: row.sortOrder,
        })),
        checklist: checklistRows.filter((row) => row.eventId === event.id).map((row) => ({
          title: row.title,
          description: row.description,
          category: row.category,
          completed: row.completed,
          assignedTo: row.assignedTo,
          sortOrder: row.sortOrder,
          dueDaysBefore: row.dueDate
            ? Math.max(0, Math.round((eventStart - row.dueDate.getTime()) / 86_400_000))
            : 14,
        })),
        runOfShow: cues.filter((row) => row.eventId === event.id).map((row) => ({
          dayNumber: row.dayNumber,
          startTime: row.startTime,
          duration: row.durationMinutes,
          title: row.title,
          description: row.description,
          responsible: row.responsible,
          sortOrder: row.sortOrder,
        })),
        moodCaptions: moods
          .filter((row) => row.eventId === event.id && row.caption)
          .map((row) => row.caption!),
        floorplanShapes,
      };
    });
  },
};

export const roi = {
  async get(ctx: RequestContext, eventId: string) {
    const [row] = await db
      .select()
      .from(s.eventRoi)
      .where(and(eq(s.eventRoi.eventId, eventId), eq(s.eventRoi.workspaceId, ctx.workspaceId)))
      .limit(1);
    return row ? map.toRoi(row) : null;
  },
  async save(ctx: RequestContext, eventId: string, body: Body) {
    const values = {
      eventId,
      workspaceId: ctx.workspaceId,
      eventCostCents: optInt(body, "eventCostCents") ?? 0,
      unitsSold: optInt(body, "unitsSold") ?? 0,
      avgItemPriceCents: optInt(body, "avgItemPriceCents") ?? 0,
      notes: optStr(body, "notes") ?? "",
      updatedAt: new Date(),
    };
    const [row] = await db
      .insert(s.eventRoi)
      .values(values)
      .onConflictDoUpdate({ target: s.eventRoi.eventId, set: values })
      .returning();
    return map.toRoi(row!);
  },
};

export const settings = {
  async get(ctx: RequestContext): Promise<UserSettings> {
    const [[stored], [workspace]] = await Promise.all([
      db.select().from(s.userSettings).where(eq(s.userSettings.userId, ctx.userId)).limit(1),
      db
        .select({ currency: s.workspaces.currency, timeZone: s.workspaces.timeZone })
        .from(s.workspaces)
        .where(eq(s.workspaces.id, ctx.workspaceId))
        .limit(1),
    ]);
    const row = stored ?? (await db.insert(s.userSettings).values({ userId: ctx.userId }).returning())[0]!;
    const personal = map.toUserSettings(row);
    return {
      ...personal,
      currency: workspace?.currency ?? personal.currency,
      timeZone: workspace?.timeZone ?? personal.timeZone,
    };
  },
  async update(ctx: RequestContext, body: Body): Promise<UserSettings> {
    const patch = patchFrom<Partial<UserSettings>>(body, {
      homeGrouping: (b) => str(b, "homeGrouping", "location"),
      currency: (b) => str(b, "currency", "USD"),
      timeZone: (b) => str(b, "timeZone", "America/Los_Angeles"),
    });
    const savePersonal = db
      .insert(s.userSettings)
      .values({ userId: ctx.userId, ...patch })
      .onConflictDoUpdate({ target: s.userSettings.userId, set: { ...patch, updatedAt: new Date() } });
    const workspacePatch = {
      ...(patch.currency === undefined ? {} : { currency: patch.currency }),
      ...(patch.timeZone === undefined ? {} : { timeZone: patch.timeZone }),
      updatedAt: new Date(),
    };
    if (patch.currency !== undefined || patch.timeZone !== undefined) {
      await db.batch([
        savePersonal,
        db.update(s.workspaces).set(workspacePatch).where(eq(s.workspaces.id, ctx.workspaceId)),
      ]);
    } else {
      await savePersonal;
    }
    return settings.get(ctx);
  },
};

/* ----------------------------------------------------------- product feedback */

export const feedback = {
  async listInbox(ctx: RequestContext): Promise<FeedbackInboxItem[]> {
    requireBeebizyOperator(ctx.email);
    const rows = await db
      .select({ feedback: s.productFeedback, workspaceName: s.workspaces.name })
      .from(s.productFeedback)
      .innerJoin(s.workspaces, eq(s.productFeedback.workspaceId, s.workspaces.id))
      .orderBy(desc(s.productFeedback.createdAt));
    const directory = await lookupUsers([...new Set(rows.map(({ feedback: item }) => item.userId))]);
    return rows.map(({ feedback: item, workspaceName }) => ({
      ...map.toProductFeedback(item),
      userName: directory.get(item.userId)?.name ?? null,
      userEmail: directory.get(item.userId)?.email ?? null,
      workspaceName,
    }));
  },

  async list(ctx: RequestContext): Promise<ProductFeedback[]> {
    const rows = await db
      .select()
      .from(s.productFeedback)
      .where(
        and(
          eq(s.productFeedback.workspaceId, ctx.workspaceId),
          eq(s.productFeedback.userId, ctx.userId),
        ),
      )
      .orderBy(desc(s.productFeedback.createdAt));
    return rows.map(map.toProductFeedback);
  },

  async create(ctx: RequestContext, draft: ProductFeedbackDraft): Promise<ProductFeedback> {
    const parsed = feedbackDraftSchema.safeParse(draft);
    if (!parsed.success) throw new HttpError(400, feedbackValidationMessage(parsed.error));
    const { message, category, pagePath } = parsed.data;

    const [row] = await db
      .insert(s.productFeedback)
      .values({
        id: newId("feedback"),
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        category,
        message,
        pagePath,
      })
      .returning();
    const stored = map.toProductFeedback(row!);
    const [workspace] = await db
      .select({ name: s.workspaces.name })
      .from(s.workspaces)
      .where(eq(s.workspaces.id, ctx.workspaceId))
      .limit(1);
    await notifyFeedbackSubmission({
      feedbackId: stored.id,
      userName: null,
      userEmail: ctx.email,
      workspaceName: workspace?.name ?? ctx.workspaceId,
      category: stored.category,
      message: stored.message,
      pageUrl: stored.pagePath ? `${appOrigin()}${stored.pagePath}` : null,
      createdAt: stored.createdAt,
      inboxUrl: `${appOrigin()}/app/feedback`,
    });
    return stored;
  },

  /** Operator-only resend for feedback submitted before email notifications existed. */
  async notify(ctx: RequestContext, id: string) {
    requireBeebizyOperator(ctx.email);
    const [stored] = await db
      .select({ feedback: s.productFeedback, workspaceName: s.workspaces.name })
      .from(s.productFeedback)
      .innerJoin(s.workspaces, eq(s.productFeedback.workspaceId, s.workspaces.id))
      .where(eq(s.productFeedback.id, id))
      .limit(1);
    if (!stored) throw new HttpError(404, "Feedback not found.");

    const directory = await lookupUsers([stored.feedback.userId]);
    const submitter = directory.get(stored.feedback.userId);
    const item = map.toProductFeedback(stored.feedback);
    return notifyFeedbackSubmission({
      feedbackId: item.id,
      userName: submitter?.name ?? null,
      userEmail: submitter?.email ?? null,
      workspaceName: stored.workspaceName,
      category: item.category,
      message: item.message,
      pageUrl: item.pagePath ? `${appOrigin()}${item.pagePath}` : null,
      createdAt: item.createdAt,
      inboxUrl: `${appOrigin()}/app/feedback`,
    });
  },
};

/* --------------------------------------------------------------- analytics */

/**
 * The zone every derived day-count is measured in.
 *
 * This matters more on the server than in the browser: a Vercel function runs in UTC, so
 * without it "overdue" and "3 days out" are computed against a midnight the customer
 * never experiences — off by up to a day for every workspace west of Greenwich.
 */
async function workspaceTimeZone(ctx: RequestContext): Promise<string> {
  const [row] = await db
    .select({ timeZone: s.workspaces.timeZone })
    .from(s.workspaces)
    .where(eq(s.workspaces.id, ctx.workspaceId))
    .limit(1);
  return row?.timeZone ?? "UTC";
}

/**
 * Everything derived, computed from four queries rather than one per event.
 *
 * The risk rules themselves stay in `@/data/derive` — the same pure functions the
 * in-memory adapter used and the unit tests cover. Only the fetching changes.
 */
async function facts(ctx: RequestContext) {
  const [timeZone, eventRows, checklistRows, vendorRows, budgetRows, ticketRows, sponsorRows, auctionRows, raffleRows, registrationRows] =
    await Promise.all([
      workspaceTimeZone(ctx),
      events.list(ctx),
      db.select().from(s.checklistItems).where(eq(s.checklistItems.workspaceId, ctx.workspaceId)),
      db
        .select({ booking: s.eventVendors, vendor: s.vendors })
        .from(s.eventVendors)
        .leftJoin(s.vendors, eq(s.eventVendors.vendorId, s.vendors.id))
        .where(eq(s.eventVendors.workspaceId, ctx.workspaceId)),
      db.select().from(s.budgetItems).where(eq(s.budgetItems.workspaceId, ctx.workspaceId)),
      db.select().from(s.ticketTypes).where(eq(s.ticketTypes.workspaceId, ctx.workspaceId)),
      db.select().from(s.sponsorships).where(eq(s.sponsorships.workspaceId, ctx.workspaceId)),
      db.select().from(s.auctionItems).where(eq(s.auctionItems.workspaceId, ctx.workspaceId)),
      db.select().from(s.raffleItems).where(eq(s.raffleItems.workspaceId, ctx.workspaceId)),
      db.select().from(s.registrations).where(eq(s.registrations.workspaceId, ctx.workspaceId)),
    ]);

  const byEvent = <T extends { eventId: string }>(rows: T[]) => {
    const grouped = new Map<string, T[]>();
    for (const row of rows) {
      const bucket = grouped.get(row.eventId);
      if (bucket) bucket.push(row);
      else grouped.set(row.eventId, [row]);
    }
    return grouped;
  };

  return {
    timeZone,
    eventRows,
    checklist: byEvent(checklistRows.map(map.toChecklistItem)),
    vendors: byEvent(vendorRows.map((row) => map.toEventVendor(row.booking, row.vendor, canManageClientPricing(ctx)))),
    budget: byEvent(budgetRows.map(map.toBudgetItem)),
    tickets: byEvent(ticketRows.map(map.toTicketType)),
    sponsorships: byEvent(sponsorRows.map(map.toSponsorship)),
    auction: byEvent(auctionRows.map(map.toAuctionItem)),
    raffle: byEvent(raffleRows.map(map.toRaffleItem)),
    registrations: registrationRows,
  };
}

export const analytics = {
  async customReport(ctx: RequestContext): Promise<CustomReportRow[]> {
    const [eventRows, healthRows] = await Promise.all([events.list(ctx), analytics.health(ctx)]);
    const healthByEvent = new Map(healthRows.map((health) => [health.eventId, health]));
    return eventRows.map((event) => {
      const health = healthByEvent.get(event.id);
      return {
        eventId: event.id,
        title: event.title,
        date: event.date,
        status: event.status,
        category: event.category,
        location: event.location,
        capacity: event.capacity,
        registrations: event.registrationCount,
        readiness: health?.readiness ?? 0,
        budgetPlannedCents: health?.budgetPlannedCents ?? 0,
        budgetSpentCents: health?.budgetSpentCents ?? 0,
        revenueCents: (health?.ticketRevenueCents ?? 0) + (health?.fundraisingCents ?? 0),
        riskCount: health?.risks.length ?? 0,
      };
    });
  },

  async health(ctx: RequestContext, eventIds?: string[]): Promise<EventHealth[]> {
    const f = await facts(ctx);
    const targets = eventIds ? f.eventRows.filter((event) => eventIds.includes(event.id)) : f.eventRows;
    return targets.map((event) =>
      computeEventHealth({
        event,
        checklist: f.checklist.get(event.id) ?? [],
        vendors: f.vendors.get(event.id) ?? [],
        budget: f.budget.get(event.id) ?? [],
        tickets: f.tickets.get(event.id) ?? [],
        sponsorships: f.sponsorships.get(event.id) ?? [],
        auction: f.auction.get(event.id) ?? [],
        raffle: f.raffle.get(event.id) ?? [],
      }, new Date(), f.timeZone),
    );
  },

  async attention(ctx: RequestContext) {
    const [f, healths] = await Promise.all([facts(ctx), analytics.health(ctx)]);
    return buildAttention(f.eventRows, healths);
  },

  async portfolio(ctx: RequestContext): Promise<PortfolioSummary> {
    const f = await facts(ctx);
    const [{ guestCount } = { guestCount: 0 }] = await db
      .select({ guestCount: count() })
      .from(s.guests)
      .where(eq(s.guests.workspaceId, ctx.workspaceId));
    const [{ locationCount } = { locationCount: 0 }] = await db
      .select({ locationCount: count() })
      .from(s.locations)
      .where(eq(s.locations.workspaceId, ctx.workspaceId));
    const [{ vendorCount } = { vendorCount: 0 }] = await db
      .select({ vendorCount: count() })
      .from(s.vendors)
      .where(eq(s.vendors.workspaceId, ctx.workspaceId));

    return computePortfolio({
      events: f.eventRows,
      registrations: f.registrations.map((row) => map.toRegistration(row, "")),
      guestCount: Number(guestCount),
      locationCount: Number(locationCount),
      vendorCount: Number(vendorCount),
      budget: [...f.budget.values()].flat(),
      tickets: [...f.tickets.values()].flat(),
      sponsorships: [...f.sponsorships.values()].flat(),
      auction: [...f.auction.values()].flat(),
      raffle: [...f.raffle.values()].flat(),
    }, new Date(), f.timeZone);
  },

  async openTasks(ctx: RequestContext): Promise<OpenTask[]> {
    // The composite index on (workspace, completed, due_date) serves this directly.
    const rows = await db
      .select({ item: s.checklistItems, event: s.events })
      .from(s.checklistItems)
      .innerJoin(s.events, eq(s.checklistItems.eventId, s.events.id))
      .where(
        and(
          eq(s.checklistItems.workspaceId, ctx.workspaceId),
          eq(s.checklistItems.completed, false),
          inArray(s.events.status, ["draft", "published"]),
        ),
      )
      .orderBy(asc(s.events.startsAt), asc(s.checklistItems.sortOrder));

    const now = new Date();
    const timeZone = await workspaceTimeZone(ctx);
    return rows
      .map(({ item, event }) => {
        return {
          ...map.toChecklistItem(item),
          eventTitle: event.title,
          eventDate: event.startsAt.toISOString(),
          eventStatus: event.status,
          daysUntilEvent: daysBetweenInZone(event.startsAt, timeZone, now),
          overdue: item.dueDate !== null && item.dueDate < now,
        };
      })
      .sort(
        (a, b) =>
          Number(b.overdue) - Number(a.overdue) ||
          (a.daysUntilEvent ?? 9999) - (b.daysUntilEvent ?? 9999) ||
          a.sortOrder - b.sortOrder,
      );
  },
};

export { HttpError };
export const health = { isNull, isNotNull };
