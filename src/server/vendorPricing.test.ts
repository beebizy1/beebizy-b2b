import { describe, expect, it } from "vitest";
import type { OrganizationWorkspace } from "../data/workspaceProfile";
import { canManageClientPricing } from "./vendorPricing";

const workspace: OrganizationWorkspace = {
  id: "test", name: "Test", revision: 1, updatedAt: "", signInPath: "/organization/test",
  profile: { kind: "planner", experience: "standard", eventTabs: null },
};

describe("client pricing", () => {
  it.each(["laila@beebizy.com", " MARY@BEEBIZY.COM "])("allows %s in a planner workspace", email => {
    expect(canManageClientPricing({ email, workspace })).toBe(true);
  });

  it.each([null, "pilot@example.org", "tarang@beebizy.com", "mary@beebizy.com.example.org"])(
    "hides client pricing from other identities including staff", email => {
      expect(canManageClientPricing({ email, workspace })).toBe(false);
    },
  );

  it("requires the planner workspace and a full workspace seat", () => {
    const email = "mary@beebizy.com";
    expect(canManageClientPricing({ email })).toBe(false);
    expect(canManageClientPricing({ email, workspace, eventScopeId: "event" })).toBe(false);
    expect(canManageClientPricing({ email, workspace: {
      ...workspace, profile: { ...workspace.profile, kind: "organization" },
    } })).toBe(false);
  });
});
