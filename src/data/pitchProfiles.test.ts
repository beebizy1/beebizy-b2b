import { afterEach, describe, expect, it, vi } from "vitest";
import {
  emptyProfile,
  profileChange,
  reviseProfile,
  profilePath,
  competitionInvitePath,
} from "./pitchProfiles";
import { createHttpAdapter } from "./http/adapter";
afterEach(() => vi.unstubAllGlobals());
describe("BuzzPitch participant accounts", () => {
  const origin = "https://beebizy-studio-preview.vercel.app";
  const token = "bc".repeat(32);
  it.each(["judge", "startup"] as const)(
    "opens the matching %s invitation without joining",
    (role) => {
      const path = profilePath(role, token);
      expect(
        competitionInvitePath(origin + path + "?signin=1#verify", role, origin),
      ).toBe(path);
      expect(
        competitionInvitePath(" /pitch/" + token + "/ ", role, origin),
      ).toBe(path);
    },
  );
  it("rejects private, wrong-role, malformed and foreign links", () => {
    for (const link of [
      "/pitch/application/" + token,
      "/pitch/judge/" + token,
      "/buzzpitch/judge/" + token,
      "/buzzpitch/startup/work/" + token,
      "/pitch/short",
      "//elsewhere.example/pitch/" + token,
      "https://bad@",
      "javascript:alert(1)",
    ]) {
      expect(competitionInvitePath(link, "startup", origin)).toBeNull();
    }
  });
  it("retains an unfinished revision privately and keeps the last confirmed profile", () => {
    const incomplete = emptyProfile();
    const draft = reviseProfile(incomplete, {
      document: { ...incomplete.document, name: "Alex" },
      revision: 1,
      confirm: false,
    });
    expect(draft.saved).toBeNull();
    expect(() =>
      reviseProfile(draft, {
        document: draft.document,
        revision: 2,
        confirm: true,
      }),
    ).toThrow();
    const saved = reviseProfile(draft, {
      document: {
        ...draft.document,
        organization: "Campus Loop",
        focus: "Transport",
      },
      revision: 2,
      confirm: true,
    });
    const edited = reviseProfile(saved, {
      document: { ...saved.document, bio: "Private draft" },
      revision: 3,
      confirm: false,
    });
    expect(edited.saved).toEqual(saved.document);
    expect(edited.history[0].document).toEqual(saved.document);
    expect(edited.revision).toBe(4);
    expect(JSON.parse(JSON.stringify(edited))).toEqual(edited);
  });
  it("takes identity from the verified session and rejects permission or email overrides", () => {
    const input = {
      document: emptyProfile().document,
      revision: 1,
      confirm: false,
    };
    expect(
      profileChange.safeParse({ ...input, email: "somebody@example.org" })
        .success,
    ).toBe(false);
    expect(
      profileChange.safeParse({
        ...input,
        document: { ...input.document, active: true },
      }).success,
    ).toBe(false);
    expect(profilePath("judge", "abc")).toEqual("/buzzpitch/judge/abc");
    expect(profilePath("startup")).toEqual("/buzzpitch/startup");
  });
  it("authenticates returning participants without sending Studio workspace context", async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetcher);
    const repo = createHttpAdapter({
      getToken: async () => "verified-session",
      getWorkspaceId: () => "other",
      cacheScope: "test",
    }).competitions;
    await repo.judge("judge-id", "account");
    await repo.founder("founder-id", "account");
    await repo.founder("old-id", "private-grant");
    for (const [, init] of fetcher.mock.calls.slice(0, 2)) {
      expect(init.headers.authorization).toBe("Bearer verified-session");
      expect(init.headers["x-beebizy-workspace-id"]).toBeUndefined();
    }
    expect(fetcher.mock.calls[2][1].headers.authorization).toBeUndefined();
  });
});
