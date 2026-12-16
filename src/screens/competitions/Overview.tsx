import { profilePath, type ProfileRole } from "@/data/pitchProfiles";
import { useData } from "@/data/provider";
import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  Check,
  Copy,
  FileText,
  Users,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { isWindowOpen, type CompetitionSnapshot } from "@/data/competitions";
import { formatInZone } from "@/lib/datetime";
import { Journey } from "./CompetitionLayout";
export default function Overview({
  snapshot: s,
  goTo,
}: {
  snapshot: CompetitionSnapshot;
  goTo: (
    section: "Setup" | "Applications" | "Judges" | "Automation" | "Messages",
  ) => void;
}) {
  const adapter = useData();
  const [copiedProfile, setCopiedProfile] = useState<ProfileRole>();
  const [copied, setCopied] = useState(false),
    [error, setError] = useState("");
  const entries = s.entrySummaries.filter((e) => e.submittedAt);
  const eligible = s.reviews.filter(
    (r) =>
      !r.conflict &&
      (r.submittedAt || s.judges.some((j) => j.id === r.judgeId && j.active)),
  );
  const completed = eligible.filter((r) => r.submittedAt).length;
  const released = entries.filter((e) => e.feedbackReleased).length;
  const activeJudges = s.judges.filter((j) => j.active).length;
  const c = s.program.config;
  const next = !c.published
    ? {
        label: "Make the competition yours.",
        text: "Set the questions, dates and judging criteria. Then publish one application link for your founders.",
        button: "Continue setup",
        section: "Setup" as const,
      }
    : !entries.length && !isWindowOpen(c.opensAt, c.closesAt)
      ? {
          label:
            c.opensAt && Date.parse(c.opensAt) > Date.now()
              ? "Your launch is ready."
              : "The application window is closed.",
          text: "Your portal follows the submission dates in Setup. Check those dates before inviting founders to apply.",
          button: "Review submission dates",
          section: "Setup" as const,
        }
      : !entries.length
        ? {
            label: "You're ready for your first pitch.",
            text: "Share the application link with your founders. Their drafts and submissions will appear in Applications.",
            button: "View applications",
            section: "Applications" as const,
          }
        : !activeJudges
          ? {
              label: "Your first pitches are here.",
              text: "Invite your judges and choose which rounds they will review. Each judge gets a private workspace.",
              button: "Invite judges",
              section: "Judges" as const,
            }
          : !eligible.length
            ? {
                label: "Give each pitch a reviewer.",
                text: "Assign submitted pitches to eligible judges, or approve a balanced assignment workflow in Automation.",
                button: "Set up assignments",
                section: "Judges" as const,
              }
            : completed < eligible.length
              ? {
                  label: "Judging is underway.",
                  text: "Follow review progress, resolve conflicts and help judges finish. Your team keeps control of the next round.",
                  button: "Review judging progress",
                  section: "Applications" as const,
                }
              : released < entries.length
                ? {
                    label: "Bring the results together.",
                    text: "Compare the submitted scorecards, make your decisions and release feedback when your team is ready.",
                    button: "Review scores and results",
                    section: "Applications" as const,
                  }
                : {
                    label: "Results are ready to follow through.",
                    text: "Founders can see their released updates. Prepare the next message, finalist instructions or award follow-up.",
                    button: "Prepare a message",
                    section: "Messages" as const,
                  };
  return (
    <div className="comp-overview-grid">
      <div>
        <section className="comp-next-action">
          <p className="comp-eyebrow">Your next step</p>
          <h2>{next.label}</h2>
          <p>{next.text}</p>
          <Button onClick={() => goTo(next.section)}>
            {next.button}
            <ArrowRight size={16} className="ml-3" />
          </Button>
          <div className="comp-metric-strip">
            <div>
              <strong>{entries.length}</strong>
              <span>
                submitted {entries.length === 1 ? "pitch" : "pitches"}
              </span>
            </div>
            <div>
              <strong>
                {completed}
                <span className="text-base"> / {eligible.length}</span>
              </strong>
              <span>reviews completed</span>
            </div>
            <div>
              <strong>{released}</strong>
              <span>{released === 1 ? "result" : "results"} released</span>
            </div>
          </div>
        </section>
        {adapter.kind === "postgres" && (
          <section className="mt-7">
            <h2 className="font-bold">BuzzPitch signup links</h2>
            <p className="comp-note">
              {c.published
                ? "Share the matching link to apply or request judge access."
                : "These links create profiles. Publish the competition to get links specific to this event."}
            </p>
            {(["startup", "judge"] as const).map((role) => {
              const url =
                location.origin +
                profilePath(
                  role,
                  c.published ? s.program.publicToken : undefined,
                );
              const name = role === "judge" ? "Judge" : "Startup";
              return (
                <div className="comp-link-row" key={role}>
                  <a
                    className="font-semibold underline underline-offset-4"
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {name} signup
                  </a>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(url);
                        setCopiedProfile(role);
                        setError("");
                      } catch {
                        setError("Open the signup link and copy its address.");
                      }
                    }}
                  >
                    {copiedProfile === role
                      ? "Copied"
                      : "Copy " + role + " link"}
                  </Button>
                </div>
              );
            })}
          </section>
        )}
        <section className="mt-8">
          <h2 className="mb-4 text-sm font-semibold">
            The competition journey
          </h2>
          <Journey
            stages={[
              "Applications",
              "Independent judging",
              "Results & feedback",
            ]}
            current={
              !entries.length
                ? 0
                : completed === eligible.length && eligible.length > 0
                  ? 2
                  : 1
            }
          />
          {c.published ? (
            <div className="comp-link-row">
              <div>
                <p className="font-semibold">Your founder application link</p>
                <p className="comp-note">
                  A public starting point. Each founder then gets a private
                  link.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      `${location.origin}/pitch/${s.program.publicToken}`,
                    );
                    setCopied(true);
                    setError("");
                  } catch {
                    setError(
                      "Could not copy the link. Open Setup to view the application portal.",
                    );
                  }
                }}
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                <span className="ml-2">{copied ? "Copied" : "Copy link"}</span>
              </Button>
            </div>
          ) : null}
          <button className="comp-link-row" onClick={() => goTo("Automation")}>
            <span>
              <span className="block font-semibold">Let the workflow help</span>
              <span className="comp-note">
                Choose assignment rules and reminder approvals.
              </span>
            </span>
            <ArrowRight size={17} />
          </button>
          {error ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </section>
      </div>
      <aside className="comp-overview-aside">
        <h2>One competition. Three clear roles.</h2>
        {[
          {
            icon: FileText,
            title: "Founders",
            text: "Apply, save their progress, and return for released feedback.",
          },
          {
            icon: Users,
            title: "Judges",
            text: "Review only assigned pitches using independent scorecards.",
          },
          {
            icon: Send,
            title: "Your team",
            text: "Set the criteria, manage the rounds, and approve results.",
          },
        ].map((item) => (
          <div className="comp-path-row" key={item.title}>
            <span className="comp-path-icon">
              <item.icon size={16} />
            </span>
            <div>
              <h3>{item.title}</h3>
              <p>{item.text}</p>
            </div>
          </div>
        ))}
        <div className="mt-8">
          <h2 className="flex items-center gap-2">
            <CalendarDays size={15} />
            Key dates
          </h2>
          {[
            { label: "Applications close", at: c.closesAt },
            { label: "Virtual reviews due", at: c.virtualEndsAt },
            { label: "Live round", at: c.liveStartsAt },
          ].map((item) => (
            <div className="py-3" key={item.label}>
              <p className="comp-note">{item.label}</p>
              <p className="mt-1 text-xs font-medium">
                {item.at
                  ? formatInZone(item.at, c.timeZone, "dayMonthYearTime")
                  : "Not set yet"}
              </p>
            </div>
          ))}
          <p className="comp-note">{c.timeZone.replaceAll("_", " ")}</p>
          <Button
            variant="ghost"
            size="sm"
            className="mt-3"
            onClick={() => goTo("Setup")}
          >
            Edit competition settings
            <ArrowRight size={13} className="ml-2" />
          </Button>
        </div>
      </aside>
    </div>
  );
}
