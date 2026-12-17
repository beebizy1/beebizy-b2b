import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Panel,
  PanelHeader,
  ErrorNotice,
  LoadingRows,
} from "@/components/primitives";
import {
  competitionRoundSummary,
  scorecardTotal,
  type CompetitionSnapshot,
  type CompetitionRound,
  type CompetitionEntry,
} from "@/data/competitions";
import { Field, ExternalLink, inputClass } from "./Fields";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
import { CompetitionConfirmation } from "./CompetitionLayout";
import { FileText } from "lucide-react";
import { PitchDeck } from "./PitchDeck";
export default function Applications({
  snapshot: s,
  busy,
  act,
}: {
  snapshot: CompetitionSnapshot;
  busy: boolean;
  act: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const adapter = useData(),
    repo = adapter.competitions;
  const [selected, setSelected] = useState("");
  const [release, setRelease] = useState<{
    id: string;
    revision: number;
    released: boolean;
  } | null>(null);
  const [search, setSearch] = useState("");
  const [round, setRound] = useState<CompetitionRound>("virtual");
  const [reviewOffset, setReviewOffset] = useState(0);
  const detail = useQuery({
    queryKey: [
      "competition-application",
      adapter.cacheScope,
      s.program.id,
      selected,
      reviewOffset,
    ],
    queryFn: () => repo.get(s.program.id, { entryId: selected, reviewOffset }),
    enabled: !!selected,
    refetchInterval: 15000,
  });
  const e = detail.data?.entries[0];
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (
      selected &&
      e?.id === selected &&
      window.matchMedia("(max-width: 900px)").matches
    )
      detailRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "start",
      });
  }, [selected, e?.id]);
  const entryAction = (fn: () => Promise<unknown>) =>
    act(async () => {
      await fn();
      await detail.refetch();
    });
  const roundScores = new Map(
    s.entrySummaries.map((entry) => [
      entry.id,
      competitionRoundSummary(s, entry.id, round),
    ]),
  );
  const ties = new Map<number, number>();
  for (const result of roundScores.values())
    if (result.score !== null)
      ties.set(result.score, (ties.get(result.score) ?? 0) + 1);
  const visible = s.entrySummaries
    .filter((entry) =>
      `${entry.document.name} ${entry.document.venture} ${entry.document.email}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    )
    .sort(
      (a, b) =>
        (roundScores.get(b.id)?.score ?? -1) -
        (roundScores.get(a.id)?.score ?? -1),
    );
  return (
    <div className="comp-applications-grid">
      <Panel>
        <PanelHeader
          title="Applications"
          description="Review pitches, compare completed scorecards and choose the next round. Ties and incomplete reviews stay visible."
        />
        <div className="grid gap-4 border-b border-hairline p-5">
          <Field
            label="Find a founder or venture"
            value={search}
            onChange={setSearch}
          />
          <label className="space-y-2 text-sm font-semibold">
            Sort by round
            <select
              className={inputClass}
              value={round}
              onChange={(v) => setRound(v.target.value as CompetitionRound)}
            >
              <option value="virtual">Virtual score</option>
              <option value="live">Live score</option>
            </select>
          </label>
        </div>
        <div className="divide-y divide-hairline">
          {!s.entrySummaries.length ? (
            <p className="p-6 text-sm text-muted-foreground">
              Once founders use your application link, their pitches will appear
              here.
            </p>
          ) : !visible.length ? (
            <p className="p-6 text-sm text-muted-foreground">
              No matching founders or ventures. Try another search.
            </p>
          ) : (
            visible.map((e) => {
              const result = roundScores.get(e.id)!;
              return (
                <button
                  key={e.id}
                  aria-pressed={selected === e.id}
                  onClick={() => {
                    setSelected(e.id);
                    setReviewOffset(0);
                  }}
                  className="comp-application-row"
                >
                  <span>
                    <strong>{e.document.venture || "Untitled venture"}</strong>
                    <span className="mt-1 block text-sm text-muted-foreground">
                      {e.document.name} ·{" "}
                      {e.submittedAt ? "Submitted" : "Draft"} · {e.decision}
                    </span>
                  </span>
                  <span className="text-sm">
                    {result.completed}/{result.assigned} {round} reviews ·{" "}
                    {result.score === null
                      ? "No score yet"
                      : result.score.toFixed(1) + " / 100"}
                    {result.score !== null && (ties.get(result.score) ?? 0) > 1
                      ? " · tied score"
                      : ""}
                    {result.completed < result.assigned ? " · incomplete" : ""}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </Panel>
      <div className="comp-application-detail" ref={detailRef}>
        {!selected ? (
          <section className="comp-form-section comp-blank-state">
            <FileText size={30} />
            <h2>Get to know a pitch.</h2>
            <p>
              Select a venture to read its application, compare judge feedback
              and manage its results.
            </p>
          </section>
        ) : null}
        {selected && detail.isLoading ? <LoadingRows /> : null}
        {detail.isError ? (
          <ErrorNotice
            error={detail.error}
            onRetry={() => void detail.refetch()}
          />
        ) : null}
        {e ? (
          <Panel>
            <PanelHeader
              title={e.document.venture || "Application"}
              description={e.document.email}
            />
            <div className="space-y-5 p-5">
              {s.program.config.questions.map((q) => (
                <div key={q.id}>
                  <h3 className="text-sm font-bold">{q.label}</h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
                    {e.document.answers[q.id] || "No answer"}
                  </p>
                </div>
              ))}
              <div className="flex flex-wrap gap-4">
                <ExternalLink href={e.document.videoUrl}>
                  Pitch video
                </ExternalLink>
                <ExternalLink href={e.document.deckUrl}>
                  Pitch deck
                </ExternalLink>
                <ExternalLink href={e.document.slidesUrl}>
                  Finalist slides
                </ExternalLink>
              </div>
              {e.document.deckFile && (
                <PitchDeck
                  key={e.document.deckFile.id}
                  file={e.document.deckFile}
                  show
                />
              )}
              {e.document.slidesFile && (
                <PitchDeck
                  key={e.document.slidesFile.id}
                  file={e.document.slidesFile}
                  label="Finalist slides"
                />
              )}
              {e.survey ? (
                <div className="rounded-xl bg-muted/30 p-4">
                  <h3 className="text-sm font-bold">
                    Team feedback about the competition
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
                    {e.survey}
                  </p>
                </div>
              ) : null}
              {(detail.data?.entryReviews ?? []).map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-hairline p-4"
                >
                  <p className="text-sm font-semibold">
                    {s.judges.find((j) => j.id === r.judgeId)?.name} · {r.round}{" "}
                    ·{" "}
                    {r.document.conflict
                      ? "Conflict declared"
                      : r.submittedAt
                        ? (scorecardTotal(r) ?? "Incomplete scorecard")
                        : "Review incomplete"}
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm">
                    {r.document.feedback}
                  </p>
                  {r.document.privateNotes ? (
                    <p className="mt-3 text-xs text-muted-foreground">
                      Organizer-only notes: {r.document.privateNotes}
                    </p>
                  ) : null}
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!reviewOffset}
                  onClick={() =>
                    setReviewOffset(Math.max(0, reviewOffset - 10))
                  }
                >
                  Previous reviews
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!detail.data?.hasMoreEntryReviews}
                  onClick={() => setReviewOffset(reviewOffset + 10)}
                >
                  More judge reviews
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void detail.refetch()}
                >
                  Refresh application
                </Button>
              </div>
              {e.submittedAt ? (
                <>
                  <label className="block space-y-2 text-sm font-semibold">
                    Decision
                    <select
                      value={e.decision}
                      disabled={busy}
                      className={inputClass}
                      onChange={(v) =>
                        void entryAction(() =>
                          repo.updateEntry(s.program.id, e.id, {
                            revision: e.revision,
                            decision: v.target
                              .value as CompetitionEntry["decision"],
                          }),
                        )
                      }
                    >
                      {["pending", "not-selected", "finalist", "winner"].map(
                        (d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() =>
                      setRelease({
                        id: e.id,
                        revision: e.revision,
                        released: e.feedbackReleased,
                      })
                    }
                  >
                    {e.feedbackReleased
                      ? "Hide released results"
                      : "Release decision and feedback"}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Releasing makes results visible to this founder. Use
                    Messages to preview and email the announcement.
                  </p>
                </>
              ) : null}
            </div>
          </Panel>
        ) : null}
      </div>
      <CompetitionConfirmation
        open={!!release}
        onClose={() => setRelease(null)}
        title={
          release?.released
            ? "Hide the released results?"
            : "Share this founder's results?"
        }
        description={
          release?.released
            ? "This decision and feedback will stop appearing in the founder's private portal."
            : "Their decision and submitted judge feedback will become visible in their private application portal. Private organizer notes stay hidden. This does not send an email."
        }
        action={release?.released ? "Confirm hide results" : "Confirm release"}
        onConfirm={() => {
          if (!release) return;
          const target = release;
          void entryAction(() =>
            repo.updateEntry(s.program.id, target.id, {
              revision: target.revision,
              feedbackReleased: !target.released,
            }),
          );
        }}
      />
    </div>
  );
}
