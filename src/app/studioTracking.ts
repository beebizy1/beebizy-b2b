import { EVENT_TABS, NAV_ITEMS } from "./shell/nav";

const projectToken = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN?.trim();
const region = import.meta.env.VITE_POSTHOG_REGION?.trim();
export const entryScope = "anonymous-entry";
export function entryScreen(path: string) {
  const clean = path.split(/[?#]/, 1)[0].replace(/\/$/, "");
  return ["/login", "/organizations", "/access-denied"].includes(clean)
    ? clean
    : null;
}
const endpoint =
  region === "us"
    ? "https://us.i.posthog.com/i/v0/e/"
    : region === "eu"
      ? "https://eu.i.posthog.com/i/v0/e/"
      : null;
const pages = new Set([
  ...NAV_ITEMS.map((item) => item.href),
  "/app/competitions",
  "/app/tasks",
  "/app/tickets",
  "/app/budget",
  "/app/settings",
]);
const eventSections = new Set([
  ...EVENT_TABS.map((tab) => tab.slug),
  "share",
  "edit",
  "summary",
]);
const detailAreas = new Set([
  "events",
  "locations",
  "vendors",
  "templates",
  "competitions",
]);
const actions = new Set([
  "create_event",
  "save_event",
  "complete_task",
  "publish_registration",
  "save_registration",
]);

// Only route templates enter analytics. IDs, query parameters, fragments and DOM text stay local.
export function studioScreen(path: string): string | null {
  const clean = path.split(/[?#]/, 1)[0].replace(/\/$/, "");
  if (pages.has(clean)) return clean;
  if (/^\/app\/templates\/boards\/[^/]+$/.test(clean))
    return "/app/templates/boards/:id";
  const [, prefix, area, id, section, ...extra] = clean.split("/");
  if (prefix !== "app" || !id || extra.length) return null;
  if (
    id === "new" &&
    !section &&
    ["events", "attendees", "locations", "vendors", "registrations"].includes(
      area,
    )
  )
    return clean;
  if (!detailAreas.has(area)) return null;
  if (!section) return `/app/${area}/:id`;
  if (area === "events" && eventSections.has(section))
    return `/app/events/:id/${section}`;
  if (section === "edit" && ["locations", "vendors"].includes(area))
    return `/app/${area}/:id/edit`;
  return null;
}

export function canCollect() {
  return (
    Boolean(endpoint && projectToken?.startsWith("phc_")) &&
    !(navigator as Navigator & { globalPrivacyControl?: boolean })
      .globalPrivacyControl &&
    navigator.doNotTrack !== "1"
  );
}

export function consentFor(account: string) {
  try {
    return (account === entryScope ? sessionStorage : localStorage).getItem(
      "beebizy:studio-analytics:" + account,
    );
  } catch {
    return "declined";
  }
}

export function setConsent(account: string, allow: boolean) {
  try {
    (account === entryScope ? sessionStorage : localStorage).setItem(
      "beebizy:studio-analytics:" + account,
      allow ? "allowed" : "declined",
    );
    if (!allow) sessionStorage.removeItem("beebizy:studio-visit:" + account);
  } catch {
    /* Storage is optional for the application. */
  }
}

function visit(account: string) {
  const key = "beebizy:studio-visit:" + account;
  try {
    const now = Date.now();
    const [old, last] = (sessionStorage.getItem(key) ?? "").split(":");
    const session =
      old && now - Number(last) < 30 * 60_000 ? old : crypto.randomUUID();
    sessionStorage.setItem(key, session + ":" + now);
    return session;
  } catch {
    // A consented workspace page can still be counted without session storage.
    return undefined;
  }
}

let warned = false;
function warnOnce() {
  if (warned) return;
  warned = true;
  console.warn(
    "Studio analytics delivery failed. Workspace operations are unaffected.",
  );
}

async function deliver(account: string, body: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 1200));
    if (!endpoint || !canCollect() || consentFor(account) !== "allowed") return;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (response.ok) return;
      if (response.status < 500) break;
    } catch {
      // Retry one transient failure with the same event ID, never blocking navigation.
    }
  }
  warnOnce();
}

function capture(
  account: string,
  demo: boolean,
  screen: string,
  event: string,
  details: Record<string, string>,
) {
  if (!canCollect() || consentFor(account) !== "allowed") return;
  const entry = account === entryScope;
  if ((entry ? entryScreen(screen) : studioScreen(screen)) !== screen) return;
  try {
    const session = visit(account);
    const anonymous = entry || demo;
    const qa =
      new URLSearchParams(location.search).get("utm_source") === "beebizy_qa";
    const body = JSON.stringify({
      api_key: projectToken,
      uuid: crypto.randomUUID(),
      distinct_id: anonymous
        ? (entry ? "entry-" : "demo-") + (session ?? crypto.randomUUID())
        : "studio-" + account,
      event,
      properties: {
        $process_person_profile: !anonymous,
        $session_id: session,
        $host: location.hostname,
        $current_url: location.origin + screen,
        $pathname: screen,
        surface: entry ? "studio_entry" : "studio",
        environment: demo ? "demo" : "live",
        ...(qa ? { utm_source: "beebizy_qa" } : {}),
        ...details,
      },
    });
    void deliver(account, body).catch(warnOnce);
  } catch {
    warnOnce();
  }
}

export function trackStudioPage(
  account: string,
  demo: boolean,
  screen: string,
) {
  capture(account, demo, screen, "$pageview", {});
}

export function trackStudioClick(
  account: string,
  demo: boolean,
  screen: string,
  event: MouseEvent,
) {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const control = event.target.closest<HTMLElement>("a,button");
  if (!control || control.closest("[data-studio-preferences]")) return;
  if (account === entryScope) {
    // Only explicitly marked help links. Never inspect the authentication widget.
    if (control.dataset.studioAction === "request_access")
      capture(account, false, screen, "studio_entry_clicked", {
        action: "request_access",
      });
    return;
  }
  const action = control.dataset.studioAction;
  if (action && actions.has(action))
    capture(account, demo, screen, "studio_action_clicked", { action });
  else if (
    control instanceof HTMLAnchorElement &&
    control.origin === location.origin
  ) {
    const destination = studioScreen(control.pathname);
    if (destination)
      capture(account, demo, screen, "studio_navigation_clicked", {
        destination,
      });
  }
}
