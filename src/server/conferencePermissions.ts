import { and, eq, or, isNull, sql } from "drizzle-orm";
import { db } from "./db.ts";
import * as s from "./schema.ts";
import { HttpError, requireEventAccess, requireWorkspaceAccess, type RequestContext } from "./auth.ts";

export function requireConferenceOwner(ctx:RequestContext):void {
  requireWorkspaceAccess(ctx);
  if(ctx.role!=="owner")throw new HttpError(403,"Only the organization owner can manage team permissions.");
}
export async function canManageConference(ctx:RequestContext,eventId:string):Promise<boolean> {
  requireEventAccess(ctx,eventId);
  if(ctx.role==="owner"||ctx.role==="admin")return true;
  const [assignment]=await db.select({id:s.conferenceAdmins.id}).from(s.conferenceAdmins)
    .innerJoin(s.workspaceMembers,and(eq(s.workspaceMembers.workspaceId,s.conferenceAdmins.workspaceId),eq(s.workspaceMembers.userId,s.conferenceAdmins.userId)))
    .where(and(eq(s.conferenceAdmins.workspaceId,ctx.workspaceId),eq(s.conferenceAdmins.eventId,eventId),eq(s.conferenceAdmins.userId,ctx.userId),or(isNull(s.workspaceMembers.eventScopeId),eq(s.workspaceMembers.eventScopeId,eventId)))).limit(1);
  return Boolean(assignment);
}
export async function requireConferenceManagement(ctx:RequestContext,eventId:string):Promise<void> {
  if(!await canManageConference(ctx,eventId))throw new HttpError(403,"Ask your organization owner for admin access to this conference.");
}

/** Event-only staff cannot pull unrelated directory notes into their own attendee list. */
export function scopedConferenceContactsAllowed(ctx:RequestContext,eventId:string,contacts:string[],createdIds:string[]=[]){
  if(!ctx.eventScopeId||!contacts.length)return sql`true`;
  return sql`not exists(select 1 from guests g where g.workspace_id=${ctx.workspaceId} and lower(trim(g.contact)) in(select jsonb_array_elements_text(${JSON.stringify(contacts)}::jsonb)) and g.id not in(select jsonb_array_elements_text(${JSON.stringify(createdIds)}::jsonb)) and not exists(select 1 from registrations r where r.workspace_id=${ctx.workspaceId} and r.event_id=${eventId} and r.guest_id=g.id))`;
}
