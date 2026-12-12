import { linkedTextHtml } from "../lib/textLinks.ts";

export const REGISTRATION_PAGE_TEMPLATE_IDS = ["warm", "garden", "coastal"] as const;
export type RegistrationPageTemplateId = (typeof REGISTRATION_PAGE_TEMPLATE_IDS)[number];
export type RegistrationHeroDisplay = "banner" | "logo";

export interface RegistrationSpeaker {
  id: string;
  name: string;
  title: string;
  organization: string;
  bio: string;
  photoUrl: string | null;
}

export interface RegistrationInfoPage {
  id: string;
  navLabel: string;
  title: string;
  body: string;
}

export interface RegistrationQuestion {
  id: string;
  label: string;
  type: "text" | "select";
  required: boolean;
  options: string[];
  /** Older events keep their existing per-person questions until a planner chooses an audience. */
  audience?: "primary" | "guests" | "both";
}

export interface GuestAgendaItem {
  id: string;
  dayNumber: number;
  startTime: string;
  title: string;
  description: string;
  duration: number | null;
}

export interface RegistrationPageSettings {
  template: RegistrationPageTemplateId;
  accentColor: string;
  headline: string;
  aboutHeading: string;
  aboutBody: string;
  agendaIntroduction: string;
  guestAgenda?: GuestAgendaItem[];
  welcomeMessage: string;
  rsvpConfirmationTitle: string;
  rsvpConfirmationMessage: string;
  heroImageUrl: string | null;
  heroImageDisplay: RegistrationHeroDisplay;
  footerImageSource: "invitation" | "custom" | "none";
  footerImageUrl: string | null;
  questions: RegistrationQuestion[];
  /** Zero keeps additional-guest RSVPs disabled until the organizer opts in. */
  maxAdditionalGuests: number;
  aboutImageUrl: string | null;
  agendaImageUrl: string | null;
  /** Optional organizer-owned checkout. Beebizy does not process this payment. */
  paymentUrl?: string | null;
  showAgenda: boolean;
  showSpeakers: boolean;
  showSponsors: boolean;
  showVolunteerSignup: boolean;
  speakers: RegistrationSpeaker[];
  registrationTypes: string[];
  collectOrganization: boolean;
  /** Optional public detail pages linked from the guest navigation. */
  infoPages: RegistrationInfoPage[];
  postEventSubject: string;
  postEventThankYou: string;
  postEventWrapUp: string;
}

export interface RegistrationPageTemplate {
  id: RegistrationPageTemplateId;
  name: string;
  description: string;
  accentColor: string;
  background: string;
  surface: string;
}

export const REGISTRATION_PAGE_TEMPLATES: readonly RegistrationPageTemplate[] = [
  {
    id: "warm",
    name: "Warm welcome",
    description: "Soft ivory, generous space, and a polished invitation feel.",
    accentColor: "#8C5A12",
    background: "#FFFCF3",
    surface: "#FFFFFF",
  },
  {
    id: "garden",
    name: "Garden",
    description: "Fresh greens and organic details for outdoor and community events.",
    accentColor: "#2F6B4F",
    background: "#F2F8F3",
    surface: "#FFFFFF",
  },
  {
    id: "coastal",
    name: "Coastal",
    description: "Airy blue tones for conferences, schools, and professional gatherings.",
    accentColor: "#276678",
    background: "#F1F8FA",
    surface: "#FFFFFF",
  },
] as const;

export const RSVP_CONFIRMATION_LIMITS = { title: 120, message: 1000 } as const;
export const DEFAULT_RSVP_CONFIRMATION_TITLE = "You're registered";

export const DEFAULT_REGISTRATION_PAGE: RegistrationPageSettings = {
  template: "warm",
  accentColor: "#8C5A12",
  headline: "",
  aboutHeading: "",
  aboutBody: "",
  agendaIntroduction: "",
  guestAgenda: [],
  welcomeMessage: "",
  rsvpConfirmationTitle: "",
  rsvpConfirmationMessage: "",
  heroImageUrl: null,
  heroImageDisplay: "banner",
  footerImageSource: "invitation",
  footerImageUrl: null,
  questions: [],
  maxAdditionalGuests: 0,
  aboutImageUrl: null,
  agendaImageUrl: null,
  paymentUrl: null,
  showAgenda: true,
  showSpeakers: true,
  showSponsors: true,
  showVolunteerSignup: true,
  speakers: [],
  registrationTypes: ["General"],
  collectOrganization: true,
  infoPages: [],
  postEventSubject: "",
  postEventThankYou: "",
  postEventWrapUp: "",
};

/** Null means an event predates the builder. Use a neutral public label until the client customizes it. */
export const LEGACY_REGISTRATION_PAGE: RegistrationPageSettings = {
  ...DEFAULT_REGISTRATION_PAGE,
  registrationTypes: ["General"],
};

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export const MAX_GUEST_ACTIVITIES = 200;

export function normalizeGuestAgenda(value: unknown): GuestAgendaItem[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const activities: GuestAgendaItem[] = [];
  for (const entry of value.slice(0, MAX_GUEST_ACTIVITIES)) {
    if (!entry || typeof entry !== "object") continue;
    const id = text(entry.id, 80);
    const title = text(entry.title, 160);
    const startTime = text(entry.startTime, 8);
    if (!id || ids.has(id) || !title || !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) continue;
    if (!Number.isInteger(entry.dayNumber) || entry.dayNumber < 1 || entry.dayNumber > 366) continue;
    ids.add(id);
    activities.push({
      id, title, startTime, dayNumber: entry.dayNumber, description: text(entry.description, 1000),
      duration: Number.isInteger(entry.duration) && entry.duration > 0 && entry.duration <= 1440 ? entry.duration : null,
    });
  }
  return activities.sort((a,b) => a.dayNumber - b.dayNumber || a.startTime.localeCompare(b.startTime));
}

/** Hidden agenda content must also stay out of the nested guest response. */
export function publicRegistrationSettings(value: unknown): RegistrationPageSettings {
  const page = normalizeRegistrationPage(value);
  return page.showAgenda ? page : { ...page, guestAgenda: [], agendaIntroduction: "", agendaImageUrl: null };
}

function safeImageUrl(value: unknown): string | null {
  const candidate = text(value, 2_000);
  if (!candidate) return null;
  if (candidate.startsWith("/") && !candidate.startsWith("//")) return candidate;
  try {
    const url = new URL(candidate);
    // Local demo uploads use same-origin object URLs. The server never accepts these
    // as durable image URLs; live uploads use HTTPS storage URLs instead.
    const browser = globalThis as typeof globalThis & { window?: { location?: { origin?: string } } };
    if (url.protocol === "blob:" && browser.window?.location?.origin) {
      try { return new URL(url.pathname).origin === browser.window.location.origin ? candidate : null; } catch { return null; }
    }
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function speakers(value: unknown): RegistrationSpeaker[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index): RegistrationSpeaker[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const input = item as Record<string, unknown>;
    const name = text(input.name, 120);
    if (!name) return [];
    return [{
      id: text(input.id, 80) || `speaker-${index + 1}`,
      name,
      title: text(input.title, 120),
      organization: text(input.organization, 120),
      bio: text(input.bio, 500),
      photoUrl: safeImageUrl(input.photoUrl),
    }];
  }).slice(0, 8);
}

function registrationTypes(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_REGISTRATION_PAGE.registrationTypes];
  const unique = new Set(
    value
      .map((item) => text(item, 40))
      .filter(Boolean),
  );
  const result = [...unique].slice(0, 8);
  return result.length > 0 ? result : [...DEFAULT_REGISTRATION_PAGE.registrationTypes];
}

function infoPages(value: unknown): RegistrationInfoPage[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item, index): RegistrationInfoPage[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const input = item as Record<string, unknown>;
    const navLabel = text(input.navLabel, 40);
    const title = text(input.title, 160);
    if (!navLabel || !title) return [];
    const id = (text(input.id, 80) || `info-${index + 1}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || `info-${index + 1}`;
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ id, navLabel, title, body: text(input.body, 4_000) }];
  }).slice(0, 6);
}

function questions(value: unknown): RegistrationQuestion[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item): RegistrationQuestion[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const input = item as Record<string, unknown>;
    const id = text(input.id, 80);
    const label = text(input.label, 160);
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || !label || seen.has(id)) return [];
    seen.add(id);
    const options = [...new Set(Array.isArray(input.options) ? input.options.map(option => text(option, 100)).filter(Boolean) : [])].slice(0, 20);
    return [{ id, label, type: input.type === "select" ? "select" : "text", required: input.required === true, options,
      ...(input.audience === "primary" || input.audience === "guests" || input.audience === "both" ? { audience: input.audience } : {}),
    }];
  }).slice(0, 12);
}

export function publicRegistrationHref(token: string, page: RegistrationPageSettings, invitationToken: string | null = null, hasTickets = false): string {
  const path = !hasTickets && !page.paymentUrl && page.registrationTypes.length === 1
    ? `/e/${token}/register/${encodeURIComponent(page.registrationTypes[0]!)}` : `/e/${token}`;
  const query = invitationToken ? `?${new URLSearchParams({ invite: invitationToken })}` : "";
  return `${path}${query}${path.endsWith(`/e/${token}`) ? "#register" : ""}`;
}

export function footerBannerImage(page: RegistrationPageSettings): string | null {
  if (page.footerImageSource === "none") return null;
  return page.footerImageSource === "custom" ? page.footerImageUrl : page.heroImageUrl;
}

/** Only organizer-defined questions may enter the saved guest record. */
export function registrationQuestionsFor(configured: RegistrationQuestion[], person: "primary" | "guests"): RegistrationQuestion[] {
  return configured.filter(question => !question.audience || question.audience === "both" || question.audience === person);
}

/** Hidden questions cannot require answers or enter another person's registration. */
export function registrationAnswerFields(configured: RegistrationQuestion[], raw: unknown, person: "primary" | "guests" = "primary"): Array<{ label: string; value: string; questionId?: string }> {
  const answers = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return registrationQuestionsFor(configured, person).flatMap(question => {
    const value = typeof answers[question.id] === "string" ? String(answers[question.id]).trim() : "";
    if (question.required && !value) throw new Error(`Please answer: ${question.label}.`);
    if (value.length > 1000 || (value && question.type === "select" && !question.options.includes(value))) throw new Error(`Choose a valid answer for ${question.label}.`);
    return value ? [{ label: question.label, value, questionId: question.id }] : [];
  });
}

export function normalizeRegistrationPage(value: unknown): RegistrationPageSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {
    ...LEGACY_REGISTRATION_PAGE,
    registrationTypes: [...LEGACY_REGISTRATION_PAGE.registrationTypes],
  };
  const input = value as Record<string, unknown>;
  const template = REGISTRATION_PAGE_TEMPLATE_IDS.includes(input.template as RegistrationPageTemplateId)
    ? (input.template as RegistrationPageTemplateId)
    : DEFAULT_REGISTRATION_PAGE.template;
  const templateDefaults = REGISTRATION_PAGE_TEMPLATES.find((item) => item.id === template)!;
  const accent = text(input.accentColor, 7).toUpperCase();

  return {
    template,
    accentColor: /^#[0-9A-F]{6}$/.test(accent) && contrastAgainstWhite(accent) >= 4.5
      ? accent
      : templateDefaults.accentColor,
    headline: text(input.headline, 120),
    aboutHeading: text(input.aboutHeading, 160),
    aboutBody: text(input.aboutBody, 3_000),
    agendaIntroduction: text(input.agendaIntroduction, 1_500),
    guestAgenda: normalizeGuestAgenda(input.guestAgenda),
    welcomeMessage: text(input.welcomeMessage, 2_000),
    rsvpConfirmationTitle: text(input.rsvpConfirmationTitle, RSVP_CONFIRMATION_LIMITS.title),
    rsvpConfirmationMessage: text(input.rsvpConfirmationMessage, RSVP_CONFIRMATION_LIMITS.message),
    heroImageUrl: safeImageUrl(input.heroImageUrl),
    heroImageDisplay: input.heroImageDisplay === "logo" ? "logo" : "banner",
    footerImageSource: input.footerImageSource === "custom" || input.footerImageSource === "none" ? input.footerImageSource : "invitation",
    footerImageUrl: safeImageUrl(input.footerImageUrl),
    questions: questions(input.questions),
    maxAdditionalGuests: typeof input.maxAdditionalGuests === "number" && Number.isFinite(input.maxAdditionalGuests) ? Math.max(0, Math.min(10, Math.floor(input.maxAdditionalGuests))) : 0,
    aboutImageUrl: safeImageUrl(input.aboutImageUrl),
    agendaImageUrl: safeImageUrl(input.agendaImageUrl),
    ...(Object.hasOwn(input, "paymentUrl") ? { paymentUrl: safeImageUrl(input.paymentUrl) } : {}),
    showAgenda: typeof input.showAgenda === "boolean" ? input.showAgenda : true,
    showSpeakers: typeof input.showSpeakers === "boolean" ? input.showSpeakers : true,
    showSponsors: typeof input.showSponsors === "boolean" ? input.showSponsors : true,
    showVolunteerSignup: typeof input.showVolunteerSignup === "boolean" ? input.showVolunteerSignup : true,
    speakers: speakers(input.speakers),
    registrationTypes: registrationTypes(input.registrationTypes),
    collectOrganization: typeof input.collectOrganization === "boolean" ? input.collectOrganization : true,
    infoPages: infoPages(input.infoPages),
    postEventSubject: text(input.postEventSubject, 160),
    postEventThankYou: text(input.postEventThankYou, 3_000),
    postEventWrapUp: text(input.postEventWrapUp, 4_000),
  };
}

const REGISTRATION_PAGE_KEYS: readonly (keyof RegistrationPageSettings)[] = [
  "template", "accentColor", "headline", "aboutHeading", "aboutBody", "agendaIntroduction", "guestAgenda", "welcomeMessage",
  "heroImageUrl", "heroImageDisplay", "aboutImageUrl", "agendaImageUrl", "paymentUrl", "showAgenda", "showSpeakers", "showSponsors",
  "showVolunteerSignup", "speakers", "registrationTypes", "collectOrganization", "infoPages", "postEventSubject",
  "postEventThankYou", "postEventWrapUp", "footerImageSource", "footerImageUrl", "questions", "maxAdditionalGuests",
  "rsvpConfirmationTitle", "rsvpConfirmationMessage",
];

/** Validates only supplied fields so independent editors cannot overwrite one another. */
export function normalizeRegistrationPagePatch(value: unknown, currentValue?: unknown): Partial<RegistrationPageSettings> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const input = value as Record<string, unknown>;
  const normalized = normalizeRegistrationPage({ ...DEFAULT_REGISTRATION_PAGE, ...input });
  if (Object.hasOwn(input, "questions") && currentValue) {
    const currentQuestions = new Map(normalizeRegistrationPage(currentValue).questions.map(question => [question.id, question]));
    // Older open editors cannot silently reset a newly configured audience.
    normalized.questions = normalized.questions.map(question => {
      const savedAudience = currentQuestions.get(question.id)?.audience;
      return !question.audience && savedAudience ? { ...question, audience: savedAudience } : question;
    });
  }
  const patch: Record<string, unknown> = {};
  for (const key of REGISTRATION_PAGE_KEYS) {
    if (Object.hasOwn(input, key)) patch[key] = normalized[key];
  }
  return patch as Partial<RegistrationPageSettings>;
}

export function rsvpConfirmationCopy(settings: RegistrationPageSettings, eventTitle: string, guestType: string) {
  return {
    title: settings.rsvpConfirmationTitle.trim() || DEFAULT_RSVP_CONFIRMATION_TITLE,
    message: settings.rsvpConfirmationMessage.trim() || `You are confirmed as ${guestType} for ${eventTitle}.`,
  };
}

export function registrationPageIsCustomized(value: unknown): boolean {
  const page = normalizeRegistrationPage(value);
  return page.template !== DEFAULT_REGISTRATION_PAGE.template ||
    page.accentColor !== DEFAULT_REGISTRATION_PAGE.accentColor ||
    Boolean(page.headline || page.aboutHeading || page.aboutBody || page.agendaIntroduction || page.welcomeMessage || page.heroImageUrl || page.aboutImageUrl || page.agendaImageUrl) ||
    Boolean(page.guestAgenda?.length) || page.speakers.length > 0 ||
    page.questions.length > 0 || page.footerImageSource !== "invitation" || Boolean(page.footerImageUrl) ||
    page.infoPages.length > 0 ||
    page.registrationTypes.join("\u0000") !== DEFAULT_REGISTRATION_PAGE.registrationTypes.join("\u0000");
}

function contrastAgainstWhite(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const component = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return component <= 0.04045 ? component / 12.92 : ((component + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return 1.05 / (luminance + 0.05);
}

export function registrationPageTemplate(id: RegistrationPageTemplateId): RegistrationPageTemplate {
  return REGISTRATION_PAGE_TEMPLATES.find((template) => template.id === id) ?? REGISTRATION_PAGE_TEMPLATES[0];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}

/** Pasteable email markup, deliberately self-contained for common email composers. */
export function registrationInvitationHtml(
  settings: RegistrationPageSettings,
  eventTitle: string,
  eventDescription: string | null,
  url: string,
  recipientName?: string,
  organizationName = "Beebizy",
  eventDetails?: { dateLabel?: string | null; location?: string | null },
): string {
  const page = normalizeRegistrationPage(settings);
  const template = registrationPageTemplate(page.template);
  const title = escapeHtml(page.headline || eventTitle);
  const welcome = linkedTextHtml(page.welcomeMessage || eventDescription || "We would love to see you there.");
  const link = escapeHtml(url);
  const hero = page.heroImageUrl
    ? page.heroImageDisplay === "logo"
      ? `<div style="padding:28px;text-align:center;background:${template.background};"><img src="${escapeHtml(page.heroImageUrl)}" alt="Event logo" width="180" style="display:inline-block;width:auto;max-width:180px;max-height:100px;object-fit:contain;border:0;" /></div>`
      : `<img src="${escapeHtml(page.heroImageUrl)}" alt="" width="600" style="display:block;width:100%;max-height:280px;object-fit:cover;border:0;" />`
    : "";
  const greeting = recipientName
    ? `<p style="margin:0 0 12px;color:#475569;font-size:16px;line-height:1.5;">Hi ${escapeHtml(recipientName)},</p>`
    : "";
  const payment = page.paymentUrl
    ? `<p style="margin:16px 0 0;"><a href="${escapeHtml(page.paymentUrl)}" style="display:inline-block;padding:12px 20px;border:2px solid ${page.accentColor};border-radius:8px;color:${page.accentColor};text-decoration:none;font-size:14px;font-weight:700;">Continue to payment</a></p>`
    : "";
  const details = eventDetails?.dateLabel || eventDetails?.location
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px;background:${template.background};border-radius:10px;">${eventDetails.dateLabel ? `<tr><th scope="row" style="padding:10px 12px;text-align:left;color:#64748B;font-size:13px;vertical-align:top;">When</th><td style="padding:10px 12px;color:#1E293B;font-size:13px;font-weight:700;">${escapeHtml(eventDetails.dateLabel)}</td></tr>` : ""}${eventDetails.location ? `<tr><th scope="row" style="padding:10px 12px;text-align:left;color:#64748B;font-size:13px;vertical-align:top;">Where</th><td style="padding:10px 12px;color:#1E293B;font-size:13px;font-weight:700;">${escapeHtml(eventDetails.location)}</td></tr>` : ""}</table>`
    : "";
  const agenda = page.showAgenda && page.agendaIntroduction
    ? `<div style="margin:0 0 24px;padding:16px;border-left:4px solid ${page.accentColor};background:${template.background};"><p style="margin:0 0 6px;color:${page.accentColor};font-size:11px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;">Agenda</p><p style="margin:0;color:#475569;font-size:14px;line-height:1.6;">${escapeHtml(page.agendaIntroduction).replace(/\r?\n/g, "<br />")}</p></div>`
    : "";

  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:${template.background};font-family:Arial,sans-serif;"><tr><td align="center" style="padding:32px 16px;"><table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;background:${template.surface};border-radius:16px;overflow:hidden;"><tr><td>${hero}</td></tr><tr><td style="padding:36px;"><p style="margin:0 0 16px;color:${page.accentColor};font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">You're invited</p>${greeting}<h1 style="margin:0 0 16px;color:#1E293B;font-size:32px;line-height:1.2;">${title}</h1><p style="margin:0 0 28px;color:#475569;font-size:16px;line-height:1.6;">${welcome}</p>${details}${agenda}<a href="${link}" style="display:inline-block;padding:14px 22px;border-radius:8px;background:${page.accentColor};color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:700;">View invitation &amp; RSVP</a>${payment}<p style="margin:24px 0 0;color:#64748B;font-size:12px;line-height:1.5;">Open the event page for details, the agenda, and RSVP options for ${escapeHtml(eventTitle)}.</p><p style="margin:12px 0 0;color:#64748B;font-size:12px;line-height:1.5;">If the button does not work, visit <a href="${link}" style="color:${page.accentColor};">${link}</a>.</p><p style="margin:28px 0 0;color:#94A3B8;font-size:11px;text-align:center;">Sent by ${escapeHtml(organizationName)} using Beebizy</p></td></tr></table></td></tr></table>`;
}
