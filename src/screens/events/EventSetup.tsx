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

const phases = ["Create event", "Budget & run of show", "Registration site", "Confirm venue & date", "Build checklist"] as const;

export interface SetupStep {
  id: string;
  name: string;
  path: string;
  phase: typeof phases[number];
}

export function useSetupSteps(auction = false) {
  const { data: identity } = useMe();
  const { experience } = useAccountExperience();
  const tabs = visibleEventTabs(effectivePlan(identity?.access), experience, identity?.workspace?.profile);
  const has = (id: EventTabId) => tabs.some(tab => tab.id === id);
  const steps: SetupStep[] = [];
  function add(phase: typeof phases[number], id: string, name: string, path = id) {
    steps.push({ id, name, path, phase });
  }

  add(phases[0], "edit", "Event details");
  if (has("budget")) add(phases[1], "budget", "Budget");
  if (has("run-of-show")) add(phases[1], "run-of-show", "Run of show");
  if (auction && has("fundraising")) add(phases[1], "fundraising", "Auction");
  if (experience === "standard") {
    add(phases[2], "build", "Build invite", "share");
    if (has("registrations")) add(phases[2], "registrations", "Invite list");
    add(phases[2], "invite-design", "Design invite", "share");
    if (has("tickets")) add(phases[2], "tickets", "Ticketing", "share");
    if (workspaceUsesStripeConnect(identity?.access)) add(phases[2], "payments", "Payments", "share");
    add(phases[2], "send", "Send invites", "share");
  }
  add(phases[3], "confirm", "Confirm venue & date", "edit");
  if (has("checklist")) add(phases[4], "checklist", "Checklist");
  else if (has("vendors")) add(phases[4], "vendors", "Vendors");
  return steps;
}

export function setupHref(id: string, step: SetupStep) {
  const query = new URLSearchParams({ guide: "1" });
  if (step.path === "share" || step.id === "confirm") query.set("step", step.id);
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
  const visiblePhases = [...new Set(steps.map(item => item.phase))];
  const phaseNumber = visiblePhases.indexOf(step.phase) + 1;
  const pages = steps.filter(item => item.phase === step.phase);
  const formStep = ["edit", "confirm", "build", "invite-design"].includes(current);
  return <Panel aria-label="Event setup" className="space-y-4 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Step {phaseNumber} of {visiblePhases.length}{title && ` · ${title}`}
        </p>
        <h1 id="setup-heading" tabIndex={-1} className="text-xl font-bold outline-none">
          {eventId && current === "edit" ? "Event details" : step.phase}
        </h1>
      </div>
      <Link className="text-sm font-semibold underline underline-offset-4" href="/app">Back to dashboard</Link>
    </div>
    <progress aria-label="Event setup progress" className="block h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-secondary/10 [&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary" value={phaseNumber} max={visiblePhases.length}/>
    {eventId ? <>
      <div className="flex flex-wrap items-center gap-2">
        {previous && <Button asChild variant="outline"><Link href={setupHref(eventId,previous)}><ArrowLeft/>Back</Link></Button>}
        <select className="min-h-11 min-w-0 max-w-full flex-1 sm:max-w-xs rounded-lg border border-input bg-white px-3 text-sm"
          aria-label="Jump to setup step" value={step.phase}
          onChange={e => {
            const target = steps.find(item => item.phase === e.target.value);
            if (target) navigate(setupHref(eventId, target));
          }}>
          {visiblePhases.map((phase,i) => <option key={phase} value={phase}>{i+1}. {phase}</option>)}
        </select>
        {!formStep && <Button asChild className="w-full sm:ml-auto sm:w-auto">
          <Link href={next ? setupHref(eventId,next) : "/app"}>
            {next ? `Next: ${next.phase === step.phase ? next.name : next.phase}` : "Finish and return to dashboard"}<ArrowRight/>
          </Link>
        </Button>}
      </div>
      {pages.length > 1 && <nav aria-label={step.phase} className="flex flex-wrap gap-1 border-t border-hairline pt-3">
        {pages.map(item => <Link key={item.id} href={setupHref(eventId,item)} aria-current={item.id === current ? "page" : undefined}
          className="rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-accent aria-[current=page]:bg-primary-muted aria-[current=page]:text-primary-text">
          {item.name}
        </Link>)}
      </nav>}
    </> : next && <p className="text-sm text-muted-foreground">Next: {next.phase}</p>}
  </Panel>;
}
