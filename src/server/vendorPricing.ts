import type { RequestContext } from "./auth.ts";

const billingEmails = new Set(["laila@beebizy.com", "mary@beebizy.com"]);

export function canManageClientPricing(ctx: Pick<RequestContext, "email" | "workspace" | "eventScopeId">): boolean {
  return !ctx.eventScopeId && ctx.workspace?.profile.kind === "planner"
    && billingEmails.has(ctx.email?.trim().toLowerCase() ?? "");
}
