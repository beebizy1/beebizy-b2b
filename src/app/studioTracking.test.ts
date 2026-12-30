import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fetchEvent = vi.fn<typeof fetch>();
const client = () => import("./studioTracking");
function memory() {
  const entries = new Map<string, string>();
  return {
    getItem: (k: string) => entries.get(k) ?? null,
    setItem: (k: string, v: string) => entries.set(k, v),
    removeItem: (k: string) => entries.delete(k),
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VITE_POSTHOG_REGION", "us");
  vi.stubEnv("VITE_POSTHOG_PROJECT_TOKEN", "phc_unit_test");
  vi.stubGlobal("navigator", {});
  vi.stubGlobal(
    "location",
    new URL(
      "https://beebizy-studio-preview.vercel.app/login?returnTo=secret#sensitive",
    ),
  );
  vi.stubGlobal("localStorage", memory());
  vi.stubGlobal("sessionStorage", memory());
  vi.stubGlobal(
    "fetch",
    fetchEvent
      .mockReset()
      .mockResolvedValue(new Response(null, { status: 200 })),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("counts entry screens only with separate tab permission and never includes sign-in data", async () => {
  const { entryScope, entryScreen, trackStudioPage, setConsent, consentFor } =
    await client();
  const screen = entryScreen("/login?returnTo=secret#sensitive")!;
  expect(screen).toBe("/login");
  expect(entryScreen("/login/callback")).toBeNull();
  expect(entryScreen("/organization/private")).toBeNull();
  trackStudioPage(entryScope, false, screen);
  expect(fetchEvent).not.toHaveBeenCalled();
  setConsent(entryScope, true);
  expect(consentFor("operator")).toBeNull();
  trackStudioPage(entryScope, false, screen);
  trackStudioPage(entryScope, false, "/app");
  trackStudioPage(entryScope, false, "/login?private");
  expect(fetchEvent).toHaveBeenCalledTimes(1);
  const [url, opts] = fetchEvent.mock.calls[0];
  expect(url).toBe("https://us.i.posthog.com/i/v0/e/");
  expect(opts?.referrerPolicy).toBe("no-referrer");
  const body = String(opts?.body);
  expect(body).not.toMatch(/sensitive|secret|returnTo|anonymous-entry/);
  expect(JSON.parse(body)).toMatchObject({
    event: "$pageview",
    properties: {
      surface: "studio_entry",
      $pathname: "/login",
      $process_person_profile: false,
    },
  });
});

it("redacts IDs, rejects private URLs and respects browser privacy signals", async () => {
  const { trackStudioPage, setConsent, studioScreen } = await client();
  expect(studioScreen("/app/events/private/share?ticket=123")).toBe(
    "/app/events/:id/share",
  );
  expect(studioScreen("/app/templates/boards/private")).toBe(
    "/app/templates/boards/:id",
  );
  expect(studioScreen("/e/private")).toBeNull();
  setConsent("operator", true);
  trackStudioPage("operator", false, "/app/competitions/secret");
  vi.stubGlobal("navigator", { globalPrivacyControl: true });
  trackStudioPage("operator", false, "/app");
  vi.stubGlobal("navigator", { doNotTrack: "1" });
  trackStudioPage("operator", false, "/app");
  expect(fetchEvent).not.toHaveBeenCalled();
});

it("keeps consented page views working if session storage fails", async () => {
  const { trackStudioPage, setConsent } = await client();
  setConsent("operator", true);
  vi.stubGlobal("sessionStorage", {
    getItem: () => {
      throw Error("blocked");
    },
  });
  trackStudioPage("operator", false, "/app/calendar");
  expect(JSON.parse(String(fetchEvent.mock.calls[0][1]?.body))).toMatchObject({
    properties: { surface: "studio", $pathname: "/app/calendar" },
  });
});

it("retries a transient failure once with the same event ID and stops on opt out", async () => {
  const { trackStudioPage, setConsent } = await client();
  vi.useFakeTimers();
  setConsent("operator", true);
  fetchEvent.mockResolvedValueOnce(new Response(null, { status: 503 }));
  trackStudioPage("operator", false, "/app");
  await vi.advanceTimersByTimeAsync(1500);
  expect(fetchEvent).toHaveBeenCalledTimes(2);
  expect(fetchEvent.mock.calls[0][1]?.body).toEqual(
    fetchEvent.mock.calls[1][1]?.body,
  );
  fetchEvent.mockRejectedValueOnce(new Error("offline"));
  trackStudioPage("operator", false, "/app/calendar");
  setConsent("operator", false);
  await vi.advanceTimersByTimeAsync(3000);
  expect(fetchEvent).toHaveBeenCalledTimes(3);
});

it("warns only once without private data on a permanent failure", async () => {
  const { trackStudioPage, setConsent } = await client();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  setConsent("operator", true);
  fetchEvent.mockResolvedValue(new Response(null, { status: 400 }));
  trackStudioPage("operator", false, "/app");
  trackStudioPage("operator", false, "/app/tasks");
  await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(
    /phc_|operator|secret|private|sensitive/,
  );
});
