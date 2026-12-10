import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { visibleEventTabs, type EventTabId } from "@/app/shell/nav";
import { useAccountExperience } from "@/app/useAccountExperience";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/primitives";
import { useMe } from "@/data/hooks";
import { effectivePlan } from "@/data/plans";
import { workspaceUsesStripeConnect } from "@/data/workspaceAccess";

export interface SetupStep {
  id: string;
  name: string;
  path: string;
}

export function useSetupSteps(auction = false) {
  const { data: identity } = useMe();
  const { experience } = useAccountExperience();
  const tabs = visibleEventTabs(effectivePlan(identity?.access), experience, identity?.workspace?.profile);
  const has = (id: EventTabId) => tabs.some(tab => tab.id === id);
  const steps: SetupStep[] = [{id:"edit", name:"Create event", path:"edit"}];
  if (auction && has("fundraising")) steps.push({id:"fundraising", name:"Auction", path:"fundraising"});
  if (has("inspiration")) steps.push({id:"inspiration", name:"Mood board", path:"inspiration"});
  if (has("checklist")) steps.push({id:"checklist", name:has("vendors") ? "Checklist & vendors" : "Checklist", path:"checklist"});
  else if (has("vendors")) steps.push({id:"vendors", name:"Vendors", path:"vendors"});
  if (has("budget")) steps.push({id:"budget", name:"Budget", path:"budget"});
  if (has("run-of-show")) steps.push({id:"run-of-show", name:"Run of show", path:"run-of-show"});
  if (experience === "standard") {
    steps.push({id:"build", name:"Build invite", path:"share"});
    if (has("registrations")) steps.push({id:"registrations", name:"Invite list", path:"registrations"});
    steps.push({id:"invite-design", name:"Design invite", path:"share"});
    if (has("tickets")) steps.push({id:"tickets", name:"Ticketing", path:"share"});
    if (workspaceUsesStripeConnect(identity?.access)) steps.push({id:"payments", name:"Payments", path:"share"});
    steps.push({id:"send", name:"Send invites", path:"share"});
  }
  return steps;
}

export function setupHref(id: string, step: SetupStep) {
  const query = new URLSearchParams({ guide: "1" });
  if (step.path === "share") query.set("step", step.id);
  if (step.id === "fundraising") query.set("setup", "auction");
  return `/app/events/${id}/${step.path}?${query}`;
}

export default function EventSetup({ steps, current, eventId, title }: {
  steps: SetupStep[]; current: string; eventId?: string; title: string;
}) {
  const [, navigate] = useLocation();
  const index = steps.findIndex(step => step.id === current);
  const step = steps[index];
  const previous = steps[index - 1];
  const next = steps[index + 1];
  useEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById("setup-heading")?.focus({preventScroll:true});
  }, [current]);
  if (!step) return null;
  return <Panel aria-label="Event setup" className="space-y-4 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">Step {index+1} of {steps.length}{title && ` · ${title}`}</p>
        <h1 id="setup-heading" tabIndex={-1} className="text-xl font-bold outline-none">{eventId && current === "edit" ? "Event details" : step.name}</h1>
      </div>
      <Link className="text-sm font-semibold underline underline-offset-4" href={eventId ? `/app/events/${eventId}` : "/app/events"}>{eventId ? "Exit setup" : "All events"}</Link>
    </div>
    <progress aria-label="Event setup progress" className="block h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-secondary/10 [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary" value={index+1} max={steps.length}/>
    {eventId ? <div className="flex flex-wrap items-center gap-2">
      {previous && <Button asChild variant="outline"><Link href={setupHref(eventId,previous)}><ArrowLeft/>Back</Link></Button>}
      <select className="min-h-11 min-w-0 max-w-full flex-1 sm:max-w-xs rounded-lg border border-input bg-white px-3 text-sm" aria-label="Jump to setup step" value={step.id}
        onChange={e => navigate(setupHref(eventId, steps[e.target.selectedIndex]))}>
        {steps.map((item,i) => <option key={item.id} value={item.id}>{i+1}. {i === 0 ? "Event details" : item.name}</option>)}
      </select>
      {next && !["edit","build","invite-design"].includes(current) &&
        <Button asChild className="w-full sm:ml-auto sm:w-auto"><Link href={setupHref(eventId,next)}>Next: {next.name}<ArrowRight/></Link></Button>}
    </div> : next && <p className="text-sm text-muted-foreground">Next: {next.name}</p>}
  </Panel>;
}
