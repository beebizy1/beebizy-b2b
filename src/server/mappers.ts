/**
 * Row ↔ entity mapping.
 *
 * The schema and the domain model deliberately differ in places: the table says
 * `startsAt` where the entity says `date`, `venue` where the entity says `location`,
 * `ratingTenths` where the entity says `rating`. Storage names what it stores; the
 * domain names what the product calls it. This file is the only place that knows both,
 * so a column rename never reaches a screen.
 *
 * It also converts Postgres timestamps to the ISO strings the entities specify, which is
 * the same boundary conversion the Firestore adapter would have done for `Timestamp`.
 */

import type { InferSelectModel } from "drizzle-orm";
import type * as s from "./schema.ts";
import type {
  Guest,
  AuctionItem,
  BudgetItem,
  Canvas,
  CanvasCard,
  ChecklistItem,
  CheckInStation,
  Event,
  Deposit,
  VendorPaymentPlan,
  EventHistoryEntry,
  MoodBoardImage,
  ProductFeedback,
  EventRoi,
  EventVendor,
  Floorplan,
  Location,
  MenuItem,
  RaffleItem,
  RaffleTicket,
  Registration,
  Rfp,
  RfpInvitation,
  RfpResponse,
  RunOfShowItem,
  Sponsorship,
  Template,
  TemplateContents,
  TicketType,
  UserSettings,
  Vendor,
  VendorDocumentStatus,
  VendorMessage,
  VolunteerNeed,
  VolunteerShift,
} from "../data/entities.ts";
import { normalizeEventNavigation } from "../data/eventNavigation.ts";
import { normalizeRegistrationPage } from "../data/registrationPage.ts";
import { readStoredFloorplan } from "../data/floorplan.ts";
import { normalizeAuctionPageSettings } from "../data/auctionSettings.ts";

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);
const isoRequired = (value: Date): string => value.toISOString();

/* --------------------------------------------------------------------- outbound */

export function toLocation(row: InferSelectModel<typeof s.locations>): Location {
  return {
    id: row.id,
    ownerId: row.workspaceId,
    name: row.name,
    corporationName: row.corporationName,
    address: row.address,
    city: row.city,
    state: row.state,
    country: row.country,
    phone: row.phone,
    // Computed by the query that needs it; a stored counter is a thing that goes stale.
    eventCount: 0,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toEvent(
  row: InferSelectModel<typeof s.events>,
  extras: { location?: InferSelectModel<typeof s.locations> | null; registrationCount?: number } = {},
): Event {
  const location = extras.location ? toLocation(extras.location) : null;
  return {
    id: row.id,
    ownerId: row.workspaceId,
    experience: row.experience === "santa-clara" ? "santa-clara" : "standard",
    title: row.title,
    description: row.description,
    date: isoRequired(row.startsAt),
    endDate: iso(row.endsAt),
    timeZone: row.timeZone,
    location: row.venue ?? (location ? [location.name, location.city].filter(Boolean).join(", ") : null),
    locationId: row.locationId,
    locationRecord: location,
    capacity: row.capacity,
    status: row.shareToken && row.status === "draft" ? "published" : row.status,
    category: row.category,
    imageUrl: row.imageUrl,
    registrationCount: extras.registrationCount ?? 0,
    shareToken: row.shareToken,
    registrationPage: normalizeRegistrationPage(row.registrationPage),
    navigation: normalizeEventNavigation(row.navigation),
    auctionPublicToken: row.auctionPublicToken,
    auctionPage: normalizeAuctionPageSettings(row.auctionPage),
    hubspotSyncEnabled: row.hubspotSyncEnabled,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toGuest(row: InferSelectModel<typeof s.guests>): Guest {
  return {
    id: row.id,
    ownerId: row.workspaceId,
    name: row.name,
    contact: row.contact,
    notes: row.notes,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toRegistration(
  row: InferSelectModel<typeof s.registrations>,
  eventTitle: string,
): Registration {
  return {
    id: row.id,
    ownerId: row.workspaceId,
    eventId: row.eventId,
    eventTitle,
    guestId: row.guestId,
    status: row.status,
    segment: row.segment,
    organization: row.organization,
    quantity: row.quantity,
    registeredAt: isoRequired(row.registeredAt),
    checkedInAt: iso(row.checkedInAt),
    checkInStation: row.checkInStation,
    checkInNotes: row.checkInNotes,
    importedFields: row.importedFields,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toVendor(
  row: InferSelectModel<typeof s.vendors>,
  thread: { lastMessage: string | null; lastMessageAt: Date | null; lastDirection: "inbound" | "outbound" | null; unreadCount: number } = {
    lastMessage: null,
    lastMessageAt: null,
    lastDirection: null,
    unreadCount: 0,
  },
): Vendor {
  return {
    id: row.id,
    ownerId: row.workspaceId,
    name: row.name,
    category: row.category,
    description: row.description,
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    website: row.website,
    logoUrl: row.logoUrl,
    // Stored in tenths so the schema holds no floats.
    rating: row.ratingTenths === null ? null : row.ratingTenths / 10,
    city: row.city,
    state: row.state,
    country: row.country,
    lastMessage: thread.lastMessage,
    lastMessageAt: iso(thread.lastMessageAt),
    lastDirection: thread.lastDirection,
    unreadCount: thread.unreadCount,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toVendorMessage(row: InferSelectModel<typeof s.vendorMessages>): VendorMessage {
  return {
    id: row.id,
    vendorId: row.vendorId,
    eventId: row.eventId,
    direction: row.direction,
    senderName: row.senderName,
    subject: row.subject,
    content: row.body,
    isRead: row.isRead,
    deliveredAt: iso(row.deliveredAt),
    deliveryError: row.deliveryError,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toRfp(row: InferSelectModel<typeof s.rfps>): Rfp {
  return {
    id: row.id,
    eventId: row.eventId,
    title: row.title,
    targetType: row.targetType === "venue" ? "venue" : "vendor",
    vendorCategory: row.vendorCategory,
    description: row.description,
    eventType: row.eventType,
    eventDate: iso(row.eventDate),
    startTime: row.startTime,
    endTime: row.endTime,
    headcount: row.headcount,
    roomBlockRequired: row.roomBlockRequired,
    roomsRequired: row.roomsRequired,
    checkInDate: iso(row.checkInDate),
    checkOutDate: iso(row.checkOutDate),
    spaceRequirements: row.spaceRequirements,
    foodBeverageSpendCents: row.foodBeverageSpendCents,
    ancillarySpendCents: row.ancillarySpendCents,
    ancillarySpendNotes: row.ancillarySpendNotes,
    city: row.city,
    location: row.location,
    budgetMinCents: row.budgetMinCents,
    budgetMaxCents: row.budgetMaxCents,
    deadline: iso(row.deadline),
    requirements: row.requirements,
    status: row.status === "sent" || row.status === "closed" ? row.status : "draft",
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toRfpResponse(row: InferSelectModel<typeof s.rfpResponses>): RfpResponse {
  return {
    id: row.id,
    rfpId: row.rfpId,
    vendorName: row.vendorName,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    quotedAmountCents: row.quotedAmountCents,
    notes: row.notes,
    status: ["received", "accepted", "declined"].includes(row.status)
      ? row.status as RfpResponse["status"]
      : "pending",
    createdAt: isoRequired(row.createdAt),
  };
}

export function toRfpInvitation(
  row: InferSelectModel<typeof s.rfpInvitations>,
  vendor: InferSelectModel<typeof s.vendors>,
): RfpInvitation {
  return {
    id: row.id,
    rfpId: row.rfpId,
    vendorId: row.vendorId,
    vendorName: vendor.name,
    recipientEmail: row.recipientEmail,
    publicToken: row.publicToken,
    sentAt: isoRequired(row.sentAt),
    deliveredAt: iso(row.deliveredAt),
    deliveryError: row.deliveryError,
  };
}

export function toEventVendor(
  row: InferSelectModel<typeof s.eventVendors>,
  vendor: InferSelectModel<typeof s.vendors> | null,
  includeClientPricing = false,
): EventVendor {
  return {
    id: row.id,
    eventId: row.eventId,
    vendorId: row.vendorId,
    notes: row.notes,
    status: row.status,
    feeCents: row.feeCents,
    clientChargeCents: includeClientPricing ? row.clientChargeCents : null,
    arrivalTime: row.arrivalTime,
    serviceTime: row.serviceTime,
    departureTime: row.departureTime,
    vendor: vendor ? toVendor(vendor) : null,
    sortOrder: row.sortOrder,
    paperwork: {
      revision: row.paperworkRevision,
      contractRequired: row.contractRequired,
      contractStatus: row.contractStatus as VendorDocumentStatus,
      contractFileUrl: row.contractFileUrl,
      contractFileName: row.contractFileName,
      contractSigningUrl: row.contractSigningUrl,
      signedContractUrl: row.signedContractUrl,
      signedContractName: row.signedContractName,
      signedContractUploadedAt: iso(row.signedContractUploadedAt),
      coiRequired: row.coiRequired,
      coiStatus: row.coiStatus as VendorDocumentStatus,
      coiFileUrl: row.coiFileUrl,
      coiFileName: row.coiFileName,
      coiUploadedAt: iso(row.coiUploadedAt),
      coiExpiresAt: iso(row.coiExpiresAt),
      coiCoverageCents: row.coiCoverageCents,
      minimumCoverageCents: row.minimumCoverageCents,
      additionalInsured: row.additionalInsured,
      instructions: row.paperworkInstructions,
      publicToken: row.paperworkPublicToken,
      requestedAt: iso(row.paperworkRequestedAt),
      deliveredAt: iso(row.paperworkDeliveredAt),
      deliveryError: row.paperworkDeliveryError,
      reminderIntervalDays: row.paperworkReminderIntervalDays,
      nextReminderAt: iso(row.paperworkNextReminderAt),
      reminderCount: row.paperworkReminderCount,
      reviewedAt: iso(row.paperworkReviewedAt),
      reviewedBy: row.paperworkReviewedBy,
      coiAnalysisStatus: row.coiAnalysisStatus as EventVendor["paperwork"]["coiAnalysisStatus"],
      coiAnalysis: row.coiAnalysis,
      coiAnalysisError: row.coiAnalysisError,
      coiAnalyzedAt: iso(row.coiAnalyzedAt),
      coiAnalysisModel: row.coiAnalysisModel,
    },
    createdAt: isoRequired(row.createdAt),
  };
}

export function toChecklistItem(row: InferSelectModel<typeof s.checklistItems>): ChecklistItem {
  return {
    id: row.id,
    eventId: row.eventId,
    title: row.title,
    description: row.description,
    completed: row.completed,
    dueDate: iso(row.dueDate),
    assignedTo: row.assignedTo,
    assignedEmail: row.assignedEmail,
    vendorId: row.vendorId,
    category: row.category,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toRunOfShowItem(row: InferSelectModel<typeof s.runOfShowItems>): RunOfShowItem {
  return {
    id: row.id,
    eventId: row.eventId,
    dayNumber: row.dayNumber,
    startTime: row.startTime,
    duration: row.durationMinutes,
    title: row.title,
    description: row.description,
    responsible: row.responsible,
    assignedEmail: row.assignedEmail,
    completed: row.completed,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toCheckInStation(row: InferSelectModel<typeof s.checkInStations>): CheckInStation {
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    lane: row.lane,
    leadVolunteerId: row.leadVolunteerId,
    lead: row.lead,
    deviceCount: row.deviceCount,
    notes: row.notes,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toVolunteerNeed(row: InferSelectModel<typeof s.volunteerNeeds>): VolunteerNeed {
  return {
    id: row.id,
    eventId: row.eventId,
    dayNumber: row.dayNumber,
    role: row.role,
    startTime: row.startTime,
    endTime: row.endTime,
    requiredCount: row.requiredCount,
    notes: row.notes,
    signupOpen: row.signupOpen,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toVolunteerShift(row: InferSelectModel<typeof s.volunteerShifts>): VolunteerShift {
  return {
    id: row.id,
    eventId: row.eventId,
    needId: row.needId,
    dayNumber: row.dayNumber,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    startTime: row.startTime,
    endTime: row.endTime,
    status: row.status,
    notes: row.notes,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toBudgetItem(row: InferSelectModel<typeof s.budgetItems>): BudgetItem {
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    category: row.category,
    type: row.type,
    estimatedCents: row.estimatedCents,
    actualCents: row.actualCents,
    notes: row.notes,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toDeposit(row: InferSelectModel<typeof s.deposits>): Deposit {
  return {
    id: row.id,
    eventId: row.eventId,
    paymentPlanId: row.paymentPlanId,
    vendorName: row.vendorName,
    totalAmountCents: row.totalAmountCents,
    amountCents: row.amountCents,
    dueDate: iso(row.dueDate),
    paidDate: iso(row.paidDate),
    balanceDueDate: iso(row.balanceDueDate),
    paidBy: row.paidBy,
    paymentMethod: row.paymentMethod,
    status: row.status,
    notes: row.notes,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toVendorPaymentPlan(row: InferSelectModel<typeof s.vendorPaymentPlans>): VendorPaymentPlan {
  return {
    id: row.id,
    eventId: row.eventId,
    vendorName: row.vendorName,
    totalAmountCents: row.totalAmountCents,
    balanceDueDate: iso(row.balanceDueDate),
    lastPaidBy: row.lastPaidBy,
    finalStatus: row.finalStatus as VendorPaymentPlan["finalStatus"],
    finalPaidAt: iso(row.finalPaidAt),
    notes: row.notes,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toMenuItem(row: InferSelectModel<typeof s.menuItems>): MenuItem {
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    description: row.description,
    course: row.course,
    dietaryTags: row.dietaryTags,
    priceCents: row.priceCents,
    serves: row.serves,
    notes: row.notes,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toMoodBoardImage(row: InferSelectModel<typeof s.moodBoardImages>): MoodBoardImage {
  return {
    id: row.id,
    eventId: row.eventId,
    url: row.url,
    caption: row.caption,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toTicketType(row: InferSelectModel<typeof s.ticketTypes>): TicketType {
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    description: row.description,
    priceCents: row.priceCents,
    fairMarketValueCents: row.fairMarketValueCents,
    fmvZeroConfirmed: row.fmvZeroConfirmed,
    benefitsDescription: row.benefitsDescription,
    quantityTotal: row.quantityTotal,
    quantitySold: row.quantitySold,
    isActive: row.isActive,
    maxPerOrder: row.maxPerOrder,
    collectGuestNames: row.collectGuestNames,
    sortOrder: row.sortOrder,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toAuctionItem(row: InferSelectModel<typeof s.auctionItems>): AuctionItem {
  return {
    id: row.id,
    eventId: row.eventId,
    title: row.title,
    description: row.description,
    imageUrl: row.imageUrl,
    photoUrls: row.photoUrls,
    estimatedValueCents: row.estimatedValueCents,
    startingBidCents: row.startingBidCents,
    currentBidCents: row.currentBidCents,
    fairMarketValueCents: row.fairMarketValueCents,
    winnerName: row.winnerName,
    donorName: row.donorName,
    donorId: row.donorId,
    itemSubmissionId: row.itemSubmissionId,
    itemType: row.itemType as AuctionItem["itemType"],
    category: row.category,
    restrictions: row.restrictions,
    expiresAt: iso(row.expiresAt),
    deliveryDetails: row.deliveryDetails,
    deliveryMethod: row.deliveryMethod,
    creditText: row.creditText,
    showFairMarketValue: row.showFairMarketValue,
    buyNowCents: row.buyNowCents,
    reserveCents: row.reserveCents,
    incrementRule: row.incrementRule === "fixed" ? "fixed" : "tiered",
    closingWave: row.closingWave,
    notesToSchool: row.notesToSchool,
    isServiceOrUse: row.isServiceOrUse,
    overFiveThousandFlag: row.overFiveThousandFlag,
    bidIncrementCents: row.bidIncrementCents,
    readinessStatus: row.readinessStatus,
    isPublished: row.isPublished,
    opensAt: iso(row.opensAt),
    closesAt: iso(row.closesAt),
    extensionMinutes: row.extensionMinutes,
    quantityAvailable: row.quantityAvailable,
    winningBidderId: row.winningBidderId,
    fulfillmentStatus: row.fulfillmentStatus,
    fulfilledAt: iso(row.fulfilledAt),
    paymentMethod: row.paymentMethod,
    paymentLink: row.paymentLink,
    paymentReceivedAt: iso(row.paymentReceivedAt),
    status: row.status,
    auctionType: row.auctionType,
    lotNumber: row.lotNumber,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toRaffleItem(row: InferSelectModel<typeof s.raffleItems>): RaffleItem {
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    description: row.description,
    imageUrl: row.imageUrl,
    ticketPriceCents: row.ticketPriceCents,
    fairMarketValueCents: row.fairMarketValueCents,
    totalTickets: row.totalTickets,
    soldTickets: row.soldTickets,
    winnerName: row.winnerName,
    winnerEmail: row.winnerEmail,
    winnerTicketId: row.winnerTicketId,
    drawnAt: iso(row.drawnAt),
    w2gReviewRequired: row.w2gReviewRequired,
    taxpayerIdCollectionStatus: row.taxpayerIdCollectionStatus as RaffleItem["taxpayerIdCollectionStatus"],
    taxpayerIdCollectedAt: iso(row.taxpayerIdCollectedAt),
    taxpayerIdCollectedBy: row.taxpayerIdCollectedBy,
    status: row.status,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toRaffleTicket(row: InferSelectModel<typeof s.raffleTickets>): RaffleTicket {
  return {
    id: row.id,
    raffleItemId: row.raffleItemId,
    eventId: row.eventId,
    buyerName: row.buyerName,
    buyerEmail: row.buyerEmail,
    quantity: row.quantity,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toSponsorship(row: InferSelectModel<typeof s.sponsorships>): Sponsorship {
  return {
    id: row.id,
    eventId: row.eventId,
    companyName: row.companyName,
    tier: row.tier,
    amountCents: row.amountCents,
    logoUrl: row.logoUrl,
    contactEmail: row.contactEmail,
    contactName: row.contactName,
    notes: row.notes,
    status: row.status,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toTemplate(row: InferSelectModel<typeof s.templates>): Template {
  const contents = row.contents as TemplateContents;
  return {
    id: row.id,
    ownerId: row.workspaceId,
    name: row.name,
    description: row.description,
    category: row.category,
    defaultCapacity: row.defaultCapacity,
    // Derived from the document, so the count and the contents cannot disagree.
    checklistCount: contents.checklistItems.length,
    runOfShowCount: contents.runOfShowItems.length,
    budgetCount: contents.budgetItems.length,
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toTemplateContents(row: InferSelectModel<typeof s.templates>): TemplateContents {
  return row.contents as TemplateContents;
}

export function toCanvas(row: InferSelectModel<typeof s.canvases>): Canvas {
  return {
    id: row.id,
    ownerId: row.workspaceId,
    name: row.name,
    description: row.description,
    eventId: row.eventId,
    cards: row.cards as CanvasCard[],
    createdAt: isoRequired(row.createdAt),
    updatedAt: iso(row.updatedAt) ?? undefined,
  };
}

export function toFloorplan(row: InferSelectModel<typeof s.floorplans>): Floorplan {
  const stored = readStoredFloorplan(row.items);
  return {
    id: row.id,
    eventId: row.eventId,
    name: row.name,
    items: stored.items,
    room: stored.room,
    updatedAt: isoRequired(row.updatedAt),
  };
}

export function toEventHistory(row: InferSelectModel<typeof s.eventHistory>): EventHistoryEntry {
  return {
    id: row.id,
    eventId: row.eventId,
    actorId: row.actorId,
    resource: row.resource as EventHistoryEntry["resource"],
    resourceId: row.resourceId,
    action: row.action as EventHistoryEntry["action"],
    summary: row.summary,
    before: row.before,
    after: row.after,
    createdAt: isoRequired(row.createdAt),
  };
}

export function toRoi(row: InferSelectModel<typeof s.eventRoi>): EventRoi {
  return {
    eventId: row.eventId,
    eventCostCents: row.eventCostCents,
    unitsSold: row.unitsSold,
    avgItemPriceCents: row.avgItemPriceCents,
    notes: row.notes,
    updatedAt: isoRequired(row.updatedAt),
  };
}

export function toUserSettings(row: InferSelectModel<typeof s.userSettings>): UserSettings {
  return {
    homeGrouping: row.homeGrouping as UserSettings["homeGrouping"],
    currency: row.currency,
    timeZone: row.timeZone,
  };
}

export function toProductFeedback(row: InferSelectModel<typeof s.productFeedback>): ProductFeedback {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    category: row.category,
    message: row.message,
    pagePath: row.pagePath,
    createdAt: isoRequired(row.createdAt),
  };
}

/* ---------------------------------------------------------------------- inbound */

/** Parses an ISO string from a client into a Date, rejecting anything unparseable. */
export function parseDate(value: unknown, field: string): Date {
  if (typeof value !== "string") throw new Error(`${field} must be an ISO date string.`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${field} is not a valid date.`);
  return date;
}

export function parseOptionalDate(value: unknown, field: string): Date | null {
  if (value === null || value === undefined || value === "") return null;
  return parseDate(value, field);
}
