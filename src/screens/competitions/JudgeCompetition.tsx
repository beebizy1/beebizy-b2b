import Survey from "./Survey";
import { formatInZone } from "@/lib/datetime";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  FileText,
  LockKeyhole,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice, LoadingRows } from "@/components/primitives";
import { useData } from "@/data/provider";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import {
  reviewDocumentSchema,
  scorecardTotal,
  cioccaScoreLabels,
  isWindowOpen,
  type JudgeCompetitionPortal,
  type CompetitionReview,
} from "@/data/competitions";
import { Field, DraftBar, ExternalLink, Toggle } from "./Fields";
import {
  CompetitionFrame,
  CompetitionIntro,
  CompetitionConfirmation,
} from "./CompetitionLayout";
import { accessToken } from "./helpers";
import { PitchVideo } from "./PitchVideo";
import { PitchDeck } from "./PitchDeck";

export function JudgeCompetition({
  id,
  account = false,
}: {
  id: string;
  account?: boolean;
}) {
  const adapter = useData(),
    access = account ? "account" : accessToken();
  const [selected, setSelected] = useState("");
  const query = useQuery({
    queryKey: ["competition-judge", adapter.cacheScope, id, access, selected],
    queryFn: () =>
      adapter.competitions.judge(id, access, selected || undefined),
    refetchInterval: 15000,
  });
  if (query.isLoading)
    return (
      <CompetitionFrame role="Judge workspace">
        <LoadingRows />
      </CompetitionFrame>
    );
  if (query.isError || !query.data)
    return (
      <CompetitionFrame role="Judge workspace">
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </CompetitionFrame>
    );
  const p = query.data;
  const completed = p.reviews.filter(
    (r) => r.submittedAt && !r.conflict,
  ).length;
  return (
    <CompetitionFrame role="Judge workspace" organization={p.organization}>
      <CompetitionIntro
        eyebrow={p.title}
        title={`Welcome, ${p.judge.name}.`}
        description="Read each assigned pitch, score the criteria, and share useful feedback. Your reviews stay independent of other judges."
      />
      <div className="comp-judge-layout">
        <aside className="comp-judge-sidebar">
          <div className="comp-judge-count">
            <strong>
              {completed}
              <span className="text-base font-normal text-muted-foreground">
                {" "}
                / {p.reviews.filter((r) => !r.conflict).length}
              </span>
            </strong>
            <p>reviews submitted</p>
          </div>
          <h2 className="mb-3 text-xs font-semibold">Your assigned pitches</h2>
          <div className="comp-assignment-list">
            {p.reviews.map((r) => (
              <button
                key={r.id}
                className="comp-assignment"
                aria-pressed={r.id === selected}
                disabled={!!r.submittedAt && r.conflict}
                onClick={() => setSelected(r.id)}
              >
                <strong>
                  {p.entries.find((e) => e.id === r.entryId)?.document
                    .venture || "Pitch"}
                </strong>
                <span>
                  {r.round === "live" ? "Live round" : "Virtual round"} ·{" "}
                  {r.conflict
                    ? "Conflict declared"
                    : r.submittedAt
                      ? "Submitted"
                      : "Ready to review"}
                </span>
              </button>
            ))}
          </div>
          {!p.reviews.length ? (
            <p className="comp-note">
              Assignments will appear here when your organizer adds them.
            </p>
          ) : null}
          <details className="comp-judge-guide">
            <summary>Your judging guide and dates</summary>
            <p>{p.instructions}</p>
            {p.judge.rounds.map((round) => (
              <div key={round}>
                <h3 className="mt-5 text-xs font-semibold capitalize">
                  {round} round
                </h3>
                <p>
                  {p.windows[round].startsAt && p.windows[round].endsAt
                    ? `${formatInZone(p.windows[round].startsAt, p.timeZone, "dayMonthYearTime")} to ${formatInZone(p.windows[round].endsAt, p.timeZone, "dayMonthYearTime")}`
                    : "Your organizer will share the schedule here."}
                </p>
              </div>
            ))}
            <p>{p.timeZone.replaceAll("_", " ")}</p>
            {p.agenda ? (
              <>
                <h3 className="mt-5 text-xs font-semibold">
                  Live competition agenda
                </h3>
                <p>{p.agenda}</p>
              </>
            ) : null}
          </details>
          <p className="comp-note mt-6 flex items-start gap-2">
            <LockKeyhole size={14} className="mt-1 shrink-0" />
            Only your assigned pitches and your own scorecards appear here.
          </p>
        </aside>
        <div className="min-w-0">
          {p.reviewDetails ? (
            <JudgeReviewEditor
              key={p.reviewDetails.id}
              portal={p}
              review={p.reviewDetails}
              access={access}
              reload={() => void query.refetch()}
            />
          ) : (
            <div className="comp-form-section comp-blank-state">
              <FileText size={30} />
              <h2>
                {p.reviews.length
                  ? "Choose a pitch to begin."
                  : "You're ready for your first assignment."}
              </h2>
              <p>
                {p.reviews.length
                  ? "Open an assigned venture on the left. You can read the application before scoring it."
                  : "Your organizer will assign the pitches. There is nothing you need to set up."}
              </p>
            </div>
          )}
        </div>
      </div>
      <details className="comp-survey">
        <summary>Share feedback about your judging experience</summary>
        <Survey role="judge" id={id} access={access} initial={p.surveyDraft} />
      </details>
    </CompetitionFrame>
  );
}
function JudgeReviewEditor({
  portal: p,
  review: r,
  access,
  reload,
}: {
  portal: JudgeCompetitionPortal;
  review: CompetitionReview;
  access: string;
  reload: () => void;
}) {
  const adapter = useData(),
    e = p.entryDetails!;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [tab, setTab] = useState<"pitch" | "score">("pitch");
  const window = p.windows[r.round],
    open = isWindowOpen(window.startsAt, window.endsAt);
  const locked = submitted || !!r.submittedAt || !open;
  const edit = useCompetitionDraft(
    `beebizy:pitch-review:${adapter.cacheScope}:${p.judge.id}:${r.id}`,
    { document: r.document, revision: r.revision },
    (revision, document) =>
      adapter.competitions.saveReview(
        p.judge.id,
        access,
        r.id,
        revision,
        document,
        false,
      ),
    (v) => reviewDocumentSchema.parse(v),
    adapter.kind === "memory",
  );
  const d = edit.document;
  const score = scorecardTotal({ rubric: r.rubric, document: d });
  const scored = r.rubric.filter((c) =>
    Number.isInteger(d.scores[c.id]),
  ).length;
  async function changeTab(next: "pitch" | "score") {
    setError("");
    setBusy(true);
    try {
      if (!locked && !(await edit.flush()))
        throw new Error("Resolve the save message before continuing.");
      setTab(next);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Your scorecard could not save.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    setError("");
    setBusy(true);
    try {
      if (!(await edit.flush()))
        throw new Error("Resolve the save message before submitting.");
      await adapter.competitions.saveReview(
        p.judge.id,
        access,
        r.id,
        edit.current().revision,
        edit.current().document,
        true,
      );
      setSubmitted(true);
      reload();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not submit the review.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="comp-form-section">
      <div className="comp-form-heading">
        <p className="comp-eyebrow">
          {r.round === "live" ? "Live competition" : "Virtual judging"}
        </p>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h2>{e.document.venture}</h2>
          <span className="text-xs text-muted-foreground">
            {submitted || r.submittedAt
              ? "Review submitted"
              : open
                ? "Review in progress"
                : "Review window closed"}
          </span>
        </div>
        <p>{e.document.name}</p>
      </div>
      {e.document.videoUrl && (
        <PitchVideo
          key={e.document.videoUrl}
          url={e.document.videoUrl}
          venture={e.document.venture}
        />
      )}
      {e.document.slidesFile && (
        <PitchDeck
          file={e.document.slidesFile}
          key={e.document.slidesFile.id}
          label="Finalist slides"
          show={r.round === "live"}
        />
      )}
      {e.document.deckFile && (
        <PitchDeck
          file={e.document.deckFile}
          key={e.document.deckFile.id}
          show={r.round !== "live" || !e.document.slidesFile}
        />
      )}
      <nav className="comp-section-nav !mb-0" aria-label="Pitch review">
        <button
          aria-current={tab === "pitch" ? "step" : undefined}
          disabled={busy}
          onClick={() => void changeTab("pitch")}
        >
          Read the pitch
        </button>
        <button
          aria-current={tab === "score" ? "step" : undefined}
          disabled={busy}
          onClick={() => void changeTab("score")}
        >
          Your scorecard
        </button>
      </nav>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {tab === "pitch" ? (
        <div className="comp-section-body">
          <div className="mb-6 flex flex-wrap gap-4">
            <ExternalLink href={e.document.deckUrl}>
              Open pitch deck
            </ExternalLink>
            <ExternalLink href={e.document.slidesUrl}>
              Open live slides
            </ExternalLink>
          </div>
          <dl className="comp-review-summary">
            {p.questions.map((q) => (
              <div key={q.id}>
                <dt>{q.label}</dt>
                <dd>{e.document.answers[q.id] || "No answer provided"}</dd>
              </div>
            ))}
          </dl>
          <Button
            className="mt-8"
            disabled={busy}
            onClick={() => void changeTab("score")}
          >
            {locked ? "View your scorecard" : "Continue to scorecard"}
            <ArrowRight size={15} className="ml-2" />
          </Button>
        </div>
      ) : (
        <fieldset
          disabled={busy}
          className="min-w-0 space-y-6 comp-section-body"
        >
          {!locked ? (
            <DraftBar
              {...edit}
              record={{ document: r.document, revision: r.revision }}
              history={r.history}
              restore={edit.setDocument}
            />
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-4">
            <p className="text-xs text-muted-foreground">
              {scored} of {r.rubric.length} criteria scored
            </p>
            <p className="text-sm font-semibold">
              {score === null
                ? "Complete each criterion"
                : `${submitted || r.submittedAt ? "Submitted" : "Draft"} score: ${score}`}
            </p>
          </div>
          <Toggle
            label="I have a conflict of interest and cannot review this pitch."
            checked={d.conflict}
            disabled={locked}
            onChange={(conflict) => edit.setDocument({ ...d, conflict })}
          />
          {!d.conflict ? (
            <div>
              {r.rubric.some((c) => c.minimum === 0) && (
                <p className="my-4 text-sm">
                  {cioccaScoreLabels
                    .map((label, i) => `${i} · ${label}`)
                    .join("  |  ")}
                </p>
              )}
              {r.rubric.map((c) => (
                <div className="comp-score-row" key={c.id}>
                  <div className="comp-score-top">
                    <h3 id={`criterion-${r.id}-${c.id}`}>{c.label}</h3>
                    <span>
                      {c.minimum === 0 ? "5 points" : `Weight ${c.weight}`}
                    </span>
                  </div>
                  <p>{c.description}</p>
                  <fieldset
                    className="comp-score-options"
                    role="radiogroup"
                    aria-labelledby={`criterion-${r.id}-${c.id}`}
                  >
                    <legend className="sr-only">
                      {c.label}: choose a score from {c.minimum ?? 1} to 5
                    </legend>
                    {(c.minimum === 0
                      ? [0, 1, 2, 3, 4, 5]
                      : [1, 2, 3, 4, 5]
                    ).map((value) => (
                      <label className="comp-score-option" key={value}>
                        <input
                          type="radio"
                          name={`score-${r.id}-${c.id}`}
                          aria-label={`${c.label}: ${value} of 5 ${c.minimum === 0 ? cioccaScoreLabels[value] : ""}`.trim()}
                          checked={d.scores[c.id] === value}
                          disabled={locked}
                          onChange={() =>
                            edit.setDocument({
                              ...d,
                              scores: { ...d.scores, [c.id]: value },
                            })
                          }
                        />
                        <span>{value}</span>
                      </label>
                    ))}
                  </fieldset>
                </div>
              ))}
            </div>
          ) : null}
          <Field
            label="Constructive feedback for the founder"
            value={d.feedback}
            multiline
            disabled={locked}
            onChange={(feedback) => edit.setDocument({ ...d, feedback })}
            help="Shared only when the organizer releases results. Be specific and helpful."
          />
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">
              Add private notes for the organizer
            </summary>
            <div className="mt-4">
              <Field
                label="Private notes for the organizer"
                value={d.privateNotes}
                multiline
                disabled={locked}
                onChange={(privateNotes) =>
                  edit.setDocument({ ...d, privateNotes })
                }
                help="These notes are never shown to the founder."
              />
            </div>
          </details>
          {!locked ? (
            <div className="comp-form-actions">
              <Button variant="ghost" onClick={() => void changeTab("pitch")}>
                <ArrowLeft size={15} className="mr-2" />
                Back to pitch
              </Button>
              <Button
                disabled={
                  busy ||
                  edit.state.status === "saving" ||
                  (!d.conflict && (score === null || !d.feedback.trim()))
                }
                onClick={() => setConfirming(true)}
              >
                {d.conflict ? "Report conflict" : "Submit scorecard"}
                <Send size={15} className="ml-2" />
              </Button>
            </div>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              {submitted || r.submittedAt ? (
                <>
                  <Check size={16} />
                  Your submitted review is locked.
                </>
              ) : (
                "Contact your organizer if the review window needs to reopen."
              )}
            </p>
          )}
        </fieldset>
      )}
      <CompetitionConfirmation
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void submit()}
        title={d.conflict ? "Report this conflict?" : "Submit this scorecard?"}
        description={
          d.conflict
            ? "Your organizer will be told you cannot review this pitch. Your existing work stays on the record."
            : "Your scores and feedback will be locked. The organizer will decide when to share constructive feedback with the founder."
        }
        action={d.conflict ? "Confirm conflict" : "Confirm scorecard"}
      />
    </section>
  );
}
