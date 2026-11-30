import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Plus, Download, Trophy, ArrowRight, ArrowLeft } from "lucide-react";
import {
  Panel,
  PanelHeader,
  PageHeader,
  ErrorNotice,
  LoadingRows,
} from "@/components/primitives";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import { competitionCsv, type CompetitionEntry } from "@/data/competitions";
import { Field, EditorDraftStatus } from "./Fields";
import { downloadText } from "./helpers";
import Setup from "./Setup";
import Applications from "./Applications";
import Judges from "./Judges";
import Messages from "./Messages";
import Awards from "./Awards";
import Automation from "./Automation";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
const sections = [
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
    <div className="space-y-6">
      <PageHeader
        title="Pitch competitions"
        description="One home for applications, judges, results and awards."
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
          <EditorDraftStatus
            state={creation.state}
            recovery={creation.recovery}
          />
          <Button disabled={!title.trim() || busy}>
            <Plus className="mr-2 size-4" />
            {busy ? "Creating…" : "Create competition"}
          </Button>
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
              href={`/app/competitions/${p.id}`}
              className="rounded-2xl border border-card-border bg-card p-6 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <p className="text-xs font-semibold text-primary-text">
                {p.config.published ? "Published" : "Draft"}
              </p>
              <h2 className="mt-2 text-xl font-bold">{p.config.title}</h2>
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
  const [section, setSection] = useState<(typeof sections)[number]>("Setup");
  const [setupTab, setSetupTab] = useState<"Basics" | "Schedule">("Basics");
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
    <div className="space-y-5">
      <Link
        href="/app/competitions"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground"
      >
        <ArrowLeft className="size-4" />
        All competitions
      </Link>
      <PageHeader
        title={snapshot.program.config.title}
        description={`${submitted} submitted ${submitted === 1 ? "pitch" : "pitches"} · ${completed}/${snapshot.reviews.length} reviews complete`}
        actions={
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
        }
      />
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label="Competition sections"
      >
        {sections.map((s, i) => (
          <Button
            role="tab"
            aria-selected={s === section}
            key={s}
            variant={s === section ? "default" : "outline"}
            onClick={() => setSection(s)}
          >
            {i + 1}. {s}
          </Button>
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
      {section === "Setup" ? (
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
        <Messages snapshot={snapshot} busy={busy} act={act} />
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
  );
}
