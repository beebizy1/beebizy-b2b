import { useState } from "react";
import { ArrowRight, CalendarDays, ChevronDown } from "lucide-react";
import { useData } from "@/data/provider";
import {
  competitionMilestones,
  planChecklistSchema,
  type CompetitionSnapshot,
} from "@/data/competitions";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import { formatInZone } from "@/lib/datetime";
import type { PlanMessage } from "./Messages";
import type { SetupTab } from "./Setup";
import { DraftBar } from "./Fields";
import { Button } from "@/components/ui/button";

export type Destination =
  | SetupTab
  | PlanMessage
  | "Judges"
  | "Applications"
  | "Automation"
  | "Awards"
  | "Messages";
type Task = {
  id: string;
  label: string;
  detail: string;
  to: Destination;
  action: string;
};
type Phase = { period: string; title: string; tasks: Task[] };

function phases(s: CompetitionSnapshot): Phase[] {
  const c = s.program.config;
  const submitted = s.entrySummaries.filter((e) => e.submittedAt);
  const active = s.judges.filter((j) => j.active);
  const virtual = active.filter((j) => j.rounds.includes("virtual")).length;
  const live = active.filter((j) => j.rounds.includes("live")).length;
  const decisions = submitted.filter((e) => e.feedbackReleased).length;
  const winners = submitted.filter((e) => e.decision === "winner");
  const reviews = (round: "virtual" | "live") => {
    const assignments = s.reviews.filter(
      (r) => r.round === round && !r.conflict,
    );
    return `${assignments.filter((r) => r.submittedAt).length} of ${assignments.length} assigned reviews submitted`;
  };
  const date = (value: string) =>
    value
      ? formatInZone(value, c.timeZone, "dayMonthYearTime")
      : "Date pending";
  const target = competitionMilestones(c).find((m) =>
    m.label.startsWith("Results"),
  )?.at;
  const results = target
    ? `Send by ${date(target)}`
    : "Set a live date to calculate the one-week deadline";
  const season = c.season;
  return [
    {
      period: season ? "January – March" : "Preparation",
      title: "Prepare the competition",
      tasks: [
        {
          id: "calendar",
          label: "Confirm dates and platform readiness",
          detail: season
            ? "Confirm the March Pitchtape renewal and notice period. Review the proposed dates with SCU."
            : "Check the application and judging windows.",
          to: "Schedule",
          action: "Set dates",
        },
        {
          id: "questions",
          label: "Review founder questions",
          detail: `${c.questions.length} fields including required answers. Finalize before the first application.`,
          to: "Questions",
          action: "Edit questions",
        },
        {
          id: "criteria",
          label: "Approve the scoring criteria",
          detail:
            `${c.virtualRubric.length} virtual criteria · ${c.liveRubric.length} live` +
            (c.highSchoolLiveRubric
              ? ` · ${c.highSchoolLiveRubric.length} high-school live. Confirm both panels and weights.`
              : ""),
          to: "Rubrics",
          action: "Review rubrics",
        },
        {
          id: "guides",
          label: "Update submission and judging instructions",
          detail:
            "Prepare founder guidance, next steps and the private judge guide.",
          to: "Instructions",
          action: "Edit instructions",
        },
        {
          id: "panel",
          label: "Add virtual judges and conflicts",
          detail: `${virtual} active virtual judges. Each judge gets a private invitation draft.`,
          to: "Judges",
          action: "Manage judges",
        },
        {
          id: "invites",
          label: "Send private judging invitations",
          detail:
            "Review the individual links and instructions in the message queue.",
          to: "Messages",
          action: "Review queue",
        },
        {
          id: "virtual-guide",
          label: "Share virtual review instructions",
          detail:
            "Explain scoring, the review window and how to report conflicts.",
          to: "Virtual judging instructions",
          action: "Prepare email",
        },
      ],
    },
    {
      period: season ? "April" : "Submissions",
      title: "Collect applications",
      tasks: [
        {
          id: "confirmations",
          label: "Set up confirmation emails",
          detail: c.confirmationsEnabled
            ? "Enabled for submitted pitches. Check delivery in Messages."
            : "Off. Review next steps before enabling an email for each submission.",
          to: "Instructions",
          action: "Set up receipts",
        },
        {
          id: "open",
          label: "Open the application portal",
          detail: `${c.published ? "Published" : "Draft"} · ${date(c.opensAt)}. Publish in Setup to activate the scheduled window.`,
          to: "Schedule",
          action: "Review portal",
        },
        {
          id: "applications",
          label: "Monitor submissions and confirmations",
          detail: `${submitted.length} submitted · ${s.entrySummaries.length - submitted.length} drafts. Review any failed deliveries.`,
          to: "Messages",
          action: "Check deliveries",
        },
        {
          id: "close",
          label: "Close submissions and verify the roster",
          detail: `The portal stops accepting submissions at ${date(c.closesAt)}.`,
          to: "Applications",
          action: "View entries",
        },
        {
          id: "remind",
          label: "Remind virtual judges",
          detail:
            "Review the deadline and send to the virtual panel. Automation can target unfinished reviews.",
          to: "Judge reminder",
          action: "Prepare reminder",
        },
        {
          id: "roster",
          label: "Finalize in-person judges",
          detail: `${live} active live judges. Confirm availability and conflicts for each panel.`,
          to: "Judges",
          action: "Review roster",
        },
      ],
    },
    {
      period: season ? "May" : "Judging and results",
      title: "Judge pitches and release results",
      tasks: [
        {
          id: "assign",
          label: "Assign pitches and review reminder rules",
          detail:
            "Choose eligible judges, review the assignments and approve the workflow.",
          to: "Automation",
          action: "Review rules",
        },
        {
          id: "review",
          label: "Complete virtual judging",
          detail: `${reviews("virtual")} · due ${date(c.virtualEndsAt)}`,
          to: "Judges",
          action: "Check reviews",
        },
        {
          id: "release",
          label: "Choose finalists and release feedback",
          detail: `${decisions} of ${submitted.length} decisions released. ${results}.`,
          to: "Applications",
          action: "Review decisions",
        },
        {
          id: "results",
          label: "Email all founders their next steps",
          detail:
            "Confirm each decision is visible on the founder’s private link first.",
          to: "Results and feedback",
          action: "Prepare results",
        },
        {
          id: "live-setup",
          label: "Prepare the live judging portal",
          detail:
            "Assign finalists to the correct panels. Check private links on a tablet or laptop.",
          to: "Judges",
          action: "Assign finalists",
        },
        {
          id: "packet",
          label: "Send live judges their welcome packet",
          detail: c.liveAgenda
            ? "Review the saved agenda and judge instructions."
            : "Add the agenda, arrival details and contact in Setup → Instructions.",
          to: "Live judge welcome packet",
          action: "Prepare packet",
        },
        {
          id: "slides",
          label: "Send the editable finalist slideshow",
          detail: c.sharedSlidesUrl
            ? "Review the shared link and add the slide deadline."
            : "Add the shared slideshow link in Setup → Instructions.",
          to: "Finalist slideshow",
          action: "Prepare email",
        },
        {
          id: "winners",
          label: "Review live scores and select winners",
          detail: `${reviews("live")}. Release the final decisions after review.`,
          to: "Applications",
          action: "View results",
        },
        {
          id: "forms",
          label: "Collect award forms from winners",
          detail: c.paymentFormUrl
            ? "Use the secure form and follow up on missing paperwork."
            : "Add a secure payment form link in Setup → Instructions.",
          to: "Award payment form",
          action: "Request forms",
        },
        {
          id: "payment",
          label: season
            ? "Record payments processed in Workday"
            : "Record award payments",
          detail: `${winners.filter((e) => e.award.paid).length} of ${winners.length} awards marked paid. Record the payment date and reference after processing.`,
          to: "Awards",
          action: "Track awards",
        },
        {
          id: "teams",
          label: "Collect feedback from virtual and live teams",
          detail:
            "Invite all submitting founders, including finalists, to share feedback.",
          to: "Feedback request",
          action: "Ask teams",
        },
        {
          id: "virtual-survey",
          label: "Survey virtual judges",
          detail: "Ask about the online judging experience.",
          to: "Virtual judge feedback",
          action: "Ask judges",
        },
        {
          id: "live-survey",
          label: "Survey in-person judges",
          detail:
            "Collect live panel feedback and export the final competition report.",
          to: "Live judge feedback",
          action: "Ask judges",
        },
      ],
    },
  ];
}
export default function Plan({
  snapshot,
  open,
  refresh,
}: {
  snapshot: CompetitionSnapshot;
  open: (target: Destination) => void;
  refresh: () => void;
}) {
  const { program } = snapshot;
  const c = program.config;
  const adapter = useData();
  const saved = c.planProgress ?? { revision: 1, document: [], history: [] };
  const edit = useCompetitionDraft<string[]>(
    `beebizy:plan:${adapter.cacheScope}:${program.id}`,
    saved,
    async (revision, document) => {
      const next = await adapter.competitions.savePlan(
        program.id,
        revision,
        document,
      );
      refresh();
      return next;
    },
    (value) => planChecklistSchema.parse(value),
    adapter.kind === "memory",
    true,
  );
  const groups = phases(snapshot);
  const tasks = groups.flatMap((g) => g.tasks);
  const checks = new Set(edit.document);
  const complete = tasks.filter((task) => checks.has(task.id)).length;
  const next = tasks.find((task) => !checks.has(task.id));
  const [outstanding, setOutstanding] = useState(false);
  const dates = competitionMilestones(c);
  const openAt = Date.parse(c.opensAt);
  const closeAt = Date.parse(c.closesAt);
  const now = Date.now();
  const status = !c.published
    ? "Private draft"
    : now < openAt
      ? "Scheduled"
      : now < closeAt
        ? "Applications open"
        : "Applications closed";
  const overlaps = closeAt > Date.parse(c.virtualStartsAt);
  const late =
    Date.parse(c.virtualEndsAt) > Date.parse(c.liveStartsAt) - 7 * 86400000;
  const virtualLength =
    Date.parse(c.virtualEndsAt) - Date.parse(c.virtualStartsAt);
  const shortWeek =
    Number.isFinite(virtualLength) && virtualLength < 7 * 86400000;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_315px]">
      <div className="min-w-0 space-y-5">
        <section className="rounded-2xl border border-hairline bg-card p-5 sm:p-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-2xl font-bold tracking-tight">
              {c.season ? `${c.season} competition plan` : "Competition plan"}
            </h2>
            <span className="text-sm font-semibold tabular-nums">
              {complete} of {tasks.length} complete
            </span>
          </div>
          <div
            className="my-4 h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Team progress"
            aria-valuenow={complete}
            aria-valuemin={0}
            aria-valuemax={tasks.length}
          >
            <div
              className="h-full bg-primary"
              style={{ width: `${(100 * complete) / tasks.length}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">
              {next ? `Next · ${next.label}` : "All tasks complete"}
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={outstanding}
                onChange={(e) => setOutstanding(e.target.checked)}
              />{" "}
              Outstanding only
            </label>
          </div>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Check off work your team has finished. Use the action beside each
            task to do the work.
          </p>
        </section>
        {groups.map((group) => {
          const remaining = group.tasks.filter((task) => !checks.has(task.id));
          const visible = outstanding ? remaining : group.tasks;
          if (!visible.length) return null;
          return (
            <details
              key={group.period}
              open
              className="group rounded-2xl border border-hairline bg-card"
            >
              <summary className="flex cursor-pointer list-none items-center gap-3 p-5">
                <span className="flex-1">
                  <span className="block text-xs font-bold uppercase tracking-wider text-primary-text">
                    {group.period}
                  </span>
                  <span className="mt-1 block text-lg font-bold">
                    {group.title}
                  </span>
                </span>
                <span className="text-sm text-muted-foreground">
                  {group.tasks.length - remaining.length}/{group.tasks.length}
                </span>
                <ChevronDown size={17} className="group-open:rotate-180" />
              </summary>
              {visible.map((task) => (
                <div
                  key={task.id}
                  className="grid grid-cols-[1fr] items-center gap-2 border-t border-hairline px-5 py-4 sm:grid-cols-[1fr_auto] sm:gap-4"
                >
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-1 size-5 shrink-0 accent-primary"
                      checked={checks.has(task.id)}
                      aria-label={task.label}
                      onChange={(e) => {
                        const updated = new Set(edit.current().document);
                        if (e.target.checked) updated.add(task.id);
                        else updated.delete(task.id);
                        edit.setDocument([...updated]);
                        void edit.flush();
                      }}
                    />
                    <span>
                      <span
                        className={
                          checks.has(task.id)
                            ? "text-sm text-muted-foreground line-through"
                            : "text-sm font-semibold"
                        }
                      >
                        {task.label}
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                        {task.detail}
                      </span>
                    </span>
                  </label>
                  <Button
                    className="ml-8 justify-self-start sm:ml-0"
                    size="sm"
                    variant="outline"
                    onClick={() => open(task.to)}
                  >
                    {task.action}
                    <ArrowRight className="ml-2 size-3.5" />
                  </Button>
                </div>
              ))}
            </details>
          );
        })}
      </div>
      <aside className="space-y-4 lg:sticky lg:top-4">
        <section className="rounded-2xl border border-hairline bg-card p-5">
          <h2 className="flex items-center gap-2 font-bold">
            <CalendarDays size={18} />
            Key dates
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {status} · {c.timeZone.replaceAll("_", " ")}
          </p>
          <dl className="my-4 divide-y divide-hairline">
            {[
              ...dates.slice(0, 2),
              { label: "Virtual judging opens", at: c.virtualStartsAt },
              ...dates.slice(2),
              { label: "Live judging ends", at: c.liveEndsAt },
            ].map((d) => (
              <div key={d.label} className="py-2">
                <dt className="text-xs text-muted-foreground">{d.label}</dt>
                <dd className="mt-1 text-sm font-semibold">
                  {d.at
                    ? formatInZone(d.at, c.timeZone, "dayMonthYearTime")
                    : "To be confirmed"}
                </dd>
              </div>
            ))}
          </dl>
          {c.season && !c.published && (
            <p className="mb-3 text-xs leading-5">
              Review the proposed dates, founder questions, equal virtual
              weights and both live scorecards with SCU before publishing.
            </p>
          )}
          {overlaps && (
            <p role="alert">
              Virtual judging starts before applications close.
            </p>
          )}
          {shortWeek && (
            <p role="alert">Virtual judges have less than one week.</p>
          )}
          {late && (
            <p role="alert">
              Virtual judging ends after the results deadline. Adjust the
              judging window or the live date.
            </p>
          )}
          <Button className="w-full" onClick={() => open("Schedule")}>
            Edit schedule
          </Button>
        </section>
        <DraftBar
          {...edit}
          record={saved}
          history={saved.history}
          restore={edit.setDocument}
        />
      </aside>
    </div>
  );
}
