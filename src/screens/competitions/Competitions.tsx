import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Plus, Download, Trophy, ArrowRight, ArrowLeft } from "lucide-react";
import {
  Panel,
  PanelHeader,
  ErrorNotice,
  LoadingRows,
} from "@/components/primitives";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import { competitionCsv, type CompetitionEntry } from "@/data/competitions";
import { Field, EditorDraftStatus } from "./Fields";
import { downloadText } from "./helpers";
import Setup, { type SetupTab } from "./Setup";
import Plan, { type Destination } from "./Plan";
import Applications from "./Applications";
import Judges from "./Judges";
import Messages, { type PlanMessage } from "./Messages";
import Awards from "./Awards";
import Automation from "./Automation";
import Overview from "./Overview";
import { CompetitionIntro, OrganizationMark } from "./CompetitionLayout";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
import { organizerTiming } from "@/data/applicationWindow";
const sections = [
  "Overview",
  "Plan",
  "Setup",
  "Applications",
  "Judges",
  "Automation",
  "Messages",
  "Awards",
] as const;
export default function Competitions({ id }: { id?: string }) {
  const adapter = useData();
  const [, navigate] = useLocation();
  const creation = usePrivateEditorDraft("competition-new", { title: "" });
  const title = creation.draft.title ?? "";
  const setTitle = (title: string) => creation.setDraft({ title });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useQuery({
    queryKey: ["competitions", adapter.cacheScope],
    queryFn: () => adapter.competitions.list(),
    enabled: !id,
  });
  if (id)
    return <CompetitionWorkspace key={`${adapter.cacheScope}:${id}`} id={id} />;
  return (
    <div className="competition-experience comp-organizer space-y-6">
      <CompetitionIntro
        eyebrow="Competition workspace"
        title="Pitch competitions"
        description="From the first application to the final decision. Keep the whole competition in one place."
      />
      <Panel>
        <PanelHeader
          title="Start a competition"
          description="Create a reusable workflow. You can set the event dates later."
        />
        <form
          className="grid gap-4 p-5 sm:grid-cols-[1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const p = await adapter.competitions.create(title);
              navigate(`/app/competitions/${p.id}`);
            } catch (err) {
              setError(
                err instanceof Error
                  ? err.message
                  : "Could not create the competition.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Competition name" value={title} onChange={setTitle} />

          <Button disabled={!title.trim() || busy}>
            <Plus className="mr-2 size-4" />
            {busy ? "Creating…" : "Create competition"}
          </Button>
          <div className="sm:col-span-2">
            <EditorDraftStatus
              state={creation.state}
              recovery={creation.recovery}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </form>
      </Panel>
      {list.isLoading ? (
        <LoadingRows />
      ) : list.isError ? (
        <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.data?.length ? (
        <Panel className="p-8">
          <Trophy className="mb-4 size-8 text-primary-text" />
          <h2 className="text-lg font-semibold">
            Your next competition starts here
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
            Set the questions once, share an application link, then invite
            judges to review only the pitches assigned to them.
          </p>
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.data.map((p) => (
            <Link
              key={p.id}
              href={`/app/competitions/${p.id}${p.config.season ? "?plan=1" : ""}`}
              className="rounded-2xl border border-card-border bg-card p-6 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <p className="text-xs font-semibold text-primary-text">
                {p.config.published ? "Published" : "Draft"}
              </p>
              <h2 className="mt-2 text-xl font-bold">{p.config.title}</h2>
              {p.config.published && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {organizerTiming(p.config).label}
                </p>
              )}
              <p className="mt-3 flex items-center gap-2 text-sm">
                Open competition
                <ArrowRight className="size-4" />
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
function CompetitionWorkspace({ id }: { id: string }) {
  const adapter = useData();
  const [section, setSection] = useState<(typeof sections)[number]>(() =>
    new URLSearchParams(location.search).has("plan") ? "Plan" : "Overview",
  );
  const [setupTab, setSetupTab] = useState<SetupTab>("Basics");
  const [messageTemplate, setMessageTemplate] = useState<PlanMessage>();
  function openPlanTask(destination: Destination) {
    switch (destination) {
      case "Basics":
      case "Questions":
      case "Rubrics":
      case "Instructions":
      case "Schedule":
        setSetupTab(destination);
        setSection("Setup");
        break;
      case "Applications":
      case "Automation":
      case "Judges":
      case "Awards":
      case "Messages":
        setMessageTemplate(undefined);
        setSection(destination);
        break;
      default:
        setMessageTemplate(destination);
        setSection("Messages");
    }
    document
      .getElementById("competition-tab-" + id + "-Plan")
      ?.scrollIntoView({ block: "start" });
  }
  function navigateSection(target: (typeof sections)[number]) {
    setMessageTemplate(undefined);
    setSetupTab("Basics");
    setSection(target);
  }
  const [exporting, setExporting] = useState(false);
  const query = useQuery({
    queryKey: ["competition", adapter.cacheScope, id],
    queryFn: () => adapter.competitions.get(id),
    refetchInterval: 15000,
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
      await query.refetch();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "The change could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (query.isLoading) return <LoadingRows />;
  if (query.isError || !query.data)
    return (
      <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
    );
  const snapshot = query.data;
  const submitted = snapshot.entrySummaries.filter((e) => e.submittedAt).length,
    completed = snapshot.reviews.filter(
      (r) => r.submittedAt && !r.conflict,
    ).length;
  return (
    <div className="competition-experience comp-organizer">
      <Link
        href="/app/competitions"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground"
      >
        <ArrowLeft className="size-4" />
        All competitions
      </Link>
      <CompetitionIntro
        eyebrow={
          snapshot.program.config.organization || "Competition workspace"
        }
        title={snapshot.program.config.title}
        description={`${submitted} submitted ${submitted === 1 ? "pitch" : "pitches"} · ${completed}/${snapshot.reviews.length} reviews complete`}
      >
        <div className="flex flex-wrap items-center gap-5">
          <OrganizationMark
            organization={snapshot.program.config.organization}
          />
          <Button
            variant="outline"
            disabled={exporting}
            onClick={async () => {
              setExporting(true);
              setError("");
              try {
                let offset: number | null = 0;
                const entries: CompetitionEntry[] = [];
                while (offset !== null) {
                  const page = await adapter.competitions.entriesPage(
                    id,
                    offset,
                  );
                  entries.push(...page.entries);
                  offset = page.nextOffset;
                }
                downloadText(
                  "beebizy-competition.csv",
                  competitionCsv({ ...snapshot, entries }),
                  "text/csv",
                );
              } catch (error) {
                setError(
                  error instanceof Error
                    ? error.message
                    : "The export could not be prepared.",
                );
              } finally {
                setExporting(false);
              }
            }}
          >
            <Download className="mr-2 size-4" />
            {exporting ? "Preparing CSV…" : "Export CSV"}
          </Button>
        </div>
      </CompetitionIntro>
      <div
        className="comp-nav"
        role="tablist"
        aria-label="Competition sections"
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key))
            return;
          event.preventDefault();
          const current = sections.indexOf(section);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? sections.length - 1
                : (current +
                    (event.key === "ArrowRight" ? 1 : -1) +
                    sections.length) %
                  sections.length;
          navigateSection(sections[next]);
          const tabs =
            event.currentTarget.querySelectorAll<HTMLButtonElement>(
              '[role="tab"]',
            );
          tabs[next]?.focus();
        }}
      >
        {sections.map((s) => (
          <button
            role="tab"
            aria-selected={s === section}
            id={`competition-tab-${id}-${s}`}
            aria-controls={`competition-panel-${id}`}
            tabIndex={s === section ? 0 : -1}
            key={s}
            onClick={() => navigateSection(s)}
          >
            {s}
          </button>
        ))}
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      <div
        className="comp-section-body"
        key={section}
        id={`competition-panel-${id}`}
        role="tabpanel"
        aria-labelledby={`competition-tab-${id}-${section}`}
        tabIndex={0}
      >
        {section === "Plan" ? (
          <Plan
            snapshot={snapshot}
            open={openPlanTask}
            refresh={() => void query.refetch()}
          />
        ) : section === "Overview" ? (
          <Overview
            snapshot={snapshot}
            goTo={navigateSection}
            reviewSchedule={() => openPlanTask("Schedule")}
          />
        ) : section === "Setup" ? (
          <Setup
            key={id}
            snapshot={snapshot}
            refetch={() => void query.refetch()}
            initialTab={setupTab}
          />
        ) : section === "Applications" ? (
          <Applications snapshot={snapshot} busy={busy} act={act} />
        ) : section === "Judges" ? (
          <Judges snapshot={snapshot} busy={busy} act={act} />
        ) : section === "Messages" ? (
          <Messages
            key={messageTemplate ?? "default"}
            initialTemplate={messageTemplate}
            snapshot={snapshot}
            busy={busy}
            act={act}
          />
        ) : section === "Awards" ? (
          <Awards snapshot={snapshot} busy={busy} act={act} />
        ) : (
          <Automation
            snapshot={snapshot}
            refresh={() => void query.refetch()}
            goTo={(destination) => {
              if (destination === "Setup") setSetupTab("Schedule");
              setSection(destination);
            }}
          />
        )}
      </div>
    </div>
  );
}
