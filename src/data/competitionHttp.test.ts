import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpAdapter } from "./http/adapter";
afterEach(() => vi.unstubAllGlobals());
describe("competition HTTP security and loading contract", () => {
  it("writes the shared plan through the signed-in organizer route", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    const a = createHttpAdapter({
      getToken: async () => "owner-session",
      getWorkspaceId: () => "company",
      cacheScope: "owner:company",
    });
    await a.competitions.savePlan("program", 3, ["forms"]);
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toContain("/competitions/program/plan");
    expect(request.method).toBe("PUT");
    expect(JSON.parse(request.body)).toEqual({
      revision: 3,
      document: ["forms"],
    });
    expect(request.headers["x-beebizy-workspace-id"]).toBe("company");
    expect(request.headers.authorization).toBe("Bearer owner-session");
  });
  it("sends explicit workflow approval through the authenticated organization boundary", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    const a = createHttpAdapter({
      getToken: async () => "owner-session",
      getWorkspaceId: () => "company",
      cacheScope: "owner:company",
    });
    await a.competitions.approveAutomation("program", 3, 7, true);
    const [url, request] = fetcher.mock.calls[0];
    expect(url).toContain("/competitions/program/automation/approve");
    expect(JSON.parse(request.body)).toEqual({
      revision: 3,
      programRevision: 7,
      consent: true,
    });
    expect(request.headers["x-beebizy-workspace-id"]).toBe("company");
    expect(request.headers.authorization).toBe("Bearer owner-session");
  });
  it("keeps a judge's grant in a header and loads only the selected scorecard", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    const adapter = createHttpAdapter({
      getToken: async () => "owner-session",
      getWorkspaceId: () => "organization",
      cacheScope: "owner:organization",
    });
    await adapter.competitions.judge("judge", "private-grant", "review");
    const [url, request] = fetcher.mock.calls[0];
    const parsed = new URL(url, "https://studio.test");
    expect(parsed.searchParams.get("review")).toBe("review");
    expect(parsed.search).not.toContain("private-grant");
    expect(request.headers["x-beebizy-pitch-access"]).toBe("private-grant");
    expect(request.headers.authorization).toBeUndefined();
  });
  it("retains authenticated organization scope while selecting an application and review page", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    const adapter = createHttpAdapter({
      getToken: async () => "owner-session",
      getWorkspaceId: () => "organization",
      cacheScope: "owner:organization",
    });
    await adapter.competitions.get("program", {
      entryId: "application",
      reviewOffset: 10,
    });
    const [url, request] = fetcher.mock.calls[0];
    const parsed = new URL(url, "https://studio.test");
    expect(parsed.searchParams.get("entryId")).toBe("application");
    expect(parsed.searchParams.get("reviewOffset")).toBe("10");
    expect(request.headers.authorization).toBe("Bearer owner-session");
    expect(request.headers["x-beebizy-workspace-id"]).toBe("organization");
  });
  it("exports full documents through bounded pages instead of the polling workspace payload", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response('{"entries":[],"nextOffset":null}', { status: 200 }),
      );
    vi.stubGlobal("fetch", fetcher);
    const adapter = createHttpAdapter({
      getToken: async () => "session",
      cacheScope: "scope",
    });
    await adapter.competitions.entriesPage("program", 20);
    const parsed = new URL(fetcher.mock.calls[0][0], "https://studio.test");
    expect(parsed.pathname).toBe("/api/competitions/program/entries");
    expect(parsed.searchParams.get("offset")).toBe("20");
  });
});
