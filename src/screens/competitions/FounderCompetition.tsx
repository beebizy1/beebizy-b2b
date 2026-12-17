import Survey from "./Survey";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowLeft,
  Check,
  Circle,
  Copy,
  LockKeyhole,
  Send,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice, LoadingRows } from "@/components/primitives";
import { useData } from "@/data/provider";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import {
  entryDocumentRecoverySchema,
  scuTracks,
  scuTrackQuestion,
  type FounderCompetitionPortal,
  type CompetitionEntryDocument,
  type CompetitionEntry,
} from "@/data/competitions";
import { Field, DraftBar, ExternalLink, inputClass } from "./Fields";
import {
  CompetitionFrame,
  CompetitionIntro,
  CompetitionConfirmation,
  Journey,
} from "./CompetitionLayout";
import { accessToken } from "./helpers";
import { PitchVideo } from "./PitchVideo";
import { DeckInput, PitchDeck } from "./PitchDeck";
import { deckFile, type DeckFile } from "@/data/powerPoint";

export function FounderCompetition({
  id,
  account = false,
}: {
  id: string;
  account?: boolean;
}) {
  const adapter = useData();
  const access = account
    ? "account"
    : accessToken() ||
      localStorage.getItem(`beebizy:pitch-private:${id}`) ||
      "";
  const query = useQuery({
    queryKey: ["pitch-founder", adapter.cacheScope, id, access],
    queryFn: () => adapter.competitions.founder(id, access),
    refetchInterval: 15000,
  });
  if (query.isLoading)
    return (
      <CompetitionFrame>
        <LoadingRows />
      </CompetitionFrame>
    );
  if (query.isError || !query.data)
    return (
      <CompetitionFrame>
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </CompetitionFrame>
    );
  return (
    <CompetitionFrame
      organization={query.data.program.config.organization}
      role="Founder workspace"
    >
      <FounderEditor
        key={id}
        portal={query.data}
        access={access}
        reload={() => void query.refetch()}
      />
    </CompetitionFrame>
  );
}
function FounderEditor({
  portal,
  access,
  reload,
}: {
  portal: FounderCompetitionPortal;
  access: string;
  reload: () => void;
}) {
  const adapter = useData(),
    repo = adapter.competitions;
  const [submitted, setSubmitted] = useState<CompetitionEntry | null>(null);
  const e =
    submitted && submitted.revision > portal.entry.revision
      ? submitted
      : portal.entry;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [step, setStep] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const edit = useCompetitionDraft<CompetitionEntryDocument>(
    `beebizy:pitch-entry:${adapter.cacheScope}:${e.id}`,
    { document: e.document, revision: e.revision },
    (revision, document) => repo.saveEntry(e.id, access, revision, document),
    (v) => entryDocumentRecoverySchema.parse(v),
    adapter.kind === "memory",
  );
  const d = edit.document,
    locked = !!e.submittedAt;
  const requiresMaterials = portal.program.config.questions.some(
    (q) => q.id === scuTrackQuestion,
  );
  const checks = [
    { label: "Your details", complete: !!d.name.trim() && !!d.venture.trim() },
    {
      label: "Required pitch answers",
      complete: portal.program.config.questions
        .filter((q) => q.required)
        .every((q) => !!d.answers[q.id]?.trim()),
    },
    {
      label: "Video and pitch deck",
      complete: requiresMaterials
        ? !!d.videoUrl && !!(d.deckUrl || d.deckFile)
        : !!(d.videoUrl || d.deckUrl || d.deckFile),
      optional: !requiresMaterials,
    },
  ];
  const ready = checks.filter((c) => !c.optional).every((c) => c.complete);
  async function move(next: number) {
    setError("");
    setBusy(true);
    try {
      if (!(await edit.flush()))
        throw new Error(
          "Resolve the save message before continuing. Your draft is preserved.",
        );
      setStep(next);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save your draft.",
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
        throw new Error(
          "Wait for your draft to save, or resolve the save message first.",
        );
      setSubmitted(
        await repo.submitEntry(e.id, access, edit.current().revision),
      );
      reload();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not submit. Your work is preserved.",
      );
    } finally {
      setBusy(false);
    }
  }
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(
        access === "account"
          ? `${location.origin}/buzzpitch/startup/work/${e.id}`
          : `${location.origin}/pitch/application/${e.id}#access=${access}`,
      );
      setCopied(true);
    } catch {
      setError(
        "The private link could not be copied. Keep this page's address to return to your application.",
      );
    }
  };
  return (
    <>
      <CompetitionIntro
        eyebrow={portal.program.config.title}
        title={
          locked
            ? e.document.venture || "Your submitted pitch"
            : "Let's shape your pitch."
        }
        description={
          locked
            ? `Welcome back, ${e.document.name}. Your application is safely submitted.`
            : "A little at a time is fine. Your answers save as you go."
        }
      >
        <Button variant="outline" onClick={() => void copyLink()}>
          <Copy size={15} className="mr-2" />
          {copied
            ? "Private link copied"
            : "Copy your private application link"}
        </Button>
      </CompetitionIntro>
      <Journey
        stages={["Application", "Judging", "Results"]}
        current={e.feedbackReleased ? 2 : locked ? 1 : 0}
      />
      {error ? (
        <p
          role="alert"
          className="mb-5 rounded-lg border border-destructive/30 p-4 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      <div className="comp-editor-grid">
        <div className="comp-editor-main">
          {locked ? (
            <>
              {e.feedbackReleased ? (
                <section className="comp-results-story">
                  <p className="comp-eyebrow">Your competition update</p>
                  <h2>
                    {e.decision === "winner"
                      ? "Congratulations on your win."
                      : e.decision === "finalist"
                        ? "You're through to the next round."
                        : e.decision === "not-selected"
                          ? "Thank you for sharing your idea."
                          : "Your results are ready."}
                  </h2>
                  <p>
                    Decision: {e.decision.replaceAll("-", " ")}. Read your
                    judges' feedback below.
                  </p>
                  {portal.feedback.map((f, i) => (
                    <article className="comp-feedback" key={i}>
                      <h3 className="text-xs font-semibold capitalize">
                        {f.round} round feedback
                      </h3>
                      <p>{f.feedback}</p>
                    </article>
                  ))}
                  {["finalist", "winner"].includes(e.decision) ? (
                    <div className="mt-6 space-y-5">
                      <ExternalLink href={portal.sharedSlidesUrl}>
                        Open the shared competition slideshow
                      </ExternalLink>
                      <FinalistSlides entry={e} access={access} />
                    </div>
                  ) : null}
                  {e.decision === "winner" ? (
                    <div className="mt-6 space-y-3 border-t border-hairline pt-5">
                      <div className="flex items-center gap-2 font-semibold">
                        <Trophy size={18} />
                        {e.award.amountCents > 0
                          ? `Award: ${(e.award.amountCents / 100).toLocaleString(undefined, { style: "currency", currency: "USD" })}`
                          : "Your organizer will share award details"}
                      </div>
                      <ExternalLink href={portal.paymentFormUrl}>
                        Open the secure payment form
                      </ExternalLink>
                      <p className="comp-note">
                        Form: {e.award.formStatus.replaceAll("-", " ")}.
                        Payment: {e.award.paid ? "Recorded as paid" : "Pending"}
                        .
                      </p>
                    </div>
                  ) : null}
                </section>
              ) : (
                <section className="comp-status-story">
                  <div className="comp-status-symbol">
                    <Check size={24} />
                  </div>
                  <div>
                    <h2>You're in the review queue.</h2>
                    <p>
                      {portal.program.config.confirmationMessage ||
                        "Your application is with the competition team. Your decision and feedback will appear here when released. Keep your private link to come back."}
                    </p>
                    <p className="comp-note">
                      Received {new Date(e.submittedAt!).toLocaleString()}. Your
                      submitted answers are locked.
                    </p>
                  </div>
                </section>
              )}
              {e.document.deckFile && (
                <PitchDeck
                  file={e.document.deckFile}
                  label="Submitted pitch deck"
                  show
                />
              )}
              <details className="comp-submitted-content">
                <summary>View your submitted application</summary>
                <div className="comp-review-summary mt-6">
                  <ApplicationSummary document={e.document} portal={portal} />
                </div>
              </details>
            </>
          ) : (
            <>
              <DraftBar
                {...edit}
                record={{ document: e.document, revision: e.revision }}
                history={e.history}
                restore={edit.setDocument}
              />
              <nav className="comp-section-nav" aria-label="Application steps">
                {["Your details", "Your pitch", "Review & submit"].map(
                  (label, i) => (
                    <button
                      key={label}
                      aria-current={step === i ? "step" : undefined}
                      disabled={busy}
                      onClick={() => void move(i)}
                    >
                      {i + 1}. {label}
                    </button>
                  ),
                )}
              </nav>
              <fieldset
                disabled={busy}
                className="comp-form-section comp-section-body"
                key={step}
              >
                {step === 0 ? (
                  <>
                    <div className="comp-form-heading">
                      <h2>First, a little about you.</h2>
                      <p>Tell the competition team who is behind the idea.</p>
                    </div>
                    <div className="comp-fields-pair">
                      <Field
                        label="Your name"
                        value={d.name}
                        onChange={(name) => edit.setDocument({ ...d, name })}
                      />
                      <Field
                        label="Email address"
                        value={e.document.email}
                        disabled
                        onChange={() => undefined}
                      />
                    </div>
                    <Field
                      label="Venture name"
                      value={d.venture}
                      onChange={(venture) =>
                        edit.setDocument({ ...d, venture })
                      }
                    />
                  </>
                ) : step === 1 ? (
                  <>
                    <div className="comp-form-heading">
                      <h2>Make your idea understood.</h2>
                      <p>
                        Answer in your own words. Required questions are marked
                        with an asterisk.
                      </p>
                    </div>
                    {portal.program.config.questions.map((q) =>
                      q.id === scuTrackQuestion ? (
                        <label
                          key={q.id}
                          className="block space-y-2 text-sm font-semibold"
                        >
                          {q.label} *
                          <select
                            className={inputClass}
                            value={d.answers[q.id] ?? ""}
                            onChange={(e) =>
                              edit.setDocument({
                                ...d,
                                answers: {
                                  ...d.answers,
                                  [q.id]: e.target.value,
                                },
                              })
                            }
                          >
                            <option value="">Choose your track</option>
                            {scuTracks.map((track) => (
                              <option key={track}>{track}</option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <Field
                          key={q.id}
                          label={q.label + (q.required ? " *" : " (optional)")}
                          value={d.answers[q.id] ?? ""}
                          multiline
                          onChange={(value) =>
                            edit.setDocument({
                              ...d,
                              answers: { ...d.answers, [q.id]: value },
                            })
                          }
                        />
                      ),
                    )}
                    <div className="border-t border-hairline pt-6">
                      <h3 className="mb-4 text-sm font-semibold">
                        Bring your pitch to life
                      </h3>
                      <div className="space-y-5">
                        <Field
                          label={
                            requiresMaterials
                              ? "Pitch video link *"
                              : "Pitch video link (optional)"
                          }
                          value={d.videoUrl}
                          onChange={(videoUrl) =>
                            edit.setDocument({ ...d, videoUrl })
                          }
                          help="Paste an https:// link. YouTube, Vimeo, Loom, Google Drive and direct video files can play here if sharing allows it. Make sure judges have permission to watch."
                        />
                        {d.videoUrl && (
                          <PitchVideo
                            key={d.videoUrl}
                            url={d.videoUrl}
                            venture={d.venture}
                            preview
                          />
                        )}
                        <DeckInput
                          entryId={e.id}
                          access={access}
                          slot="pitch"
                          file={d.deckFile}
                          link={d.deckUrl}
                          required={requiresMaterials}
                          onBusy={setBusy}
                          onChange={(deckUrl, deckFile) =>
                            edit.setDocument({
                              ...edit.current().document,
                              deckUrl,
                              deckFile,
                            })
                          }
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="comp-form-heading">
                      <h2>A final look before you submit.</h2>
                      <p>
                        Check your answers and sharing permissions. You can go
                        back to edit anything.
                      </p>
                    </div>
                    <div className="comp-review-summary">
                      <ApplicationSummary document={d} portal={portal} />
                    </div>
                    {!ready ? (
                      <p role="status" className="text-sm text-warning-text">
                        Complete your details, required answers and pitch
                        materials before submitting.
                      </p>
                    ) : (
                      <p className="flex items-center gap-2 text-sm">
                        <Check size={16} />
                        Your required answers are complete.
                      </p>
                    )}
                  </>
                )}
                <div className="comp-form-actions">
                  <Button
                    variant="ghost"
                    disabled={step === 0}
                    onClick={() => void move(step - 1)}
                  >
                    <ArrowLeft size={15} className="mr-2" />
                    Back
                  </Button>
                  {step < 2 ? (
                    <Button onClick={() => void move(step + 1)}>
                      Continue
                      <ArrowRight size={15} className="ml-2" />
                    </Button>
                  ) : (
                    <Button
                      disabled={
                        !ready ||
                        edit.state.status === "saving" ||
                        edit.state.status === "conflict"
                      }
                      onClick={() => setConfirming(true)}
                    >
                      Submit application
                      <Send size={15} className="ml-2" />
                    </Button>
                  )}
                </div>
              </fieldset>
            </>
          )}
        </div>
        <aside className="comp-editor-aside">
          <h2>
            {locked ? "What happens next" : "Your application, at a glance"}
          </h2>
          {locked ? (
            <>
              <p>
                Use this private link whenever you want to check your
                application or read released feedback.
              </p>
              <p>Your organizer decides when results are ready to share.</p>
            </>
          ) : (
            <>
              <ul className="comp-side-list">
                {checks.map((check) => (
                  <li key={check.label} data-complete={check.complete}>
                    {check.complete ? (
                      <Check size={15} />
                    ) : (
                      <Circle size={14} />
                    )}
                    <span>
                      {check.label}
                      {check.optional ? (
                        <span className="block text-xs opacity-75">
                          Optional
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-6 flex items-start gap-2">
                <LockKeyhole size={15} className="mt-1 shrink-0" />
                Your pitch enters judging only after you submit. You can keep
                working until the deadline.
              </p>
            </>
          )}
        </aside>
      </div>
      <details className="comp-survey">
        <summary>Have feedback about the application experience?</summary>
        <Survey
          role="founder"
          id={e.id}
          access={access}
          initial={portal.surveyDraft}
        />
      </details>
      <CompetitionConfirmation
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => void submit()}
        title="Ready to send your pitch?"
        description="Your answers will be locked after submission. You can return here to view your application and, later, your results."
        action="Confirm submission"
      />
    </>
  );
}
function ApplicationSummary({
  document: d,
  portal,
}: {
  document: CompetitionEntryDocument;
  portal: FounderCompetitionPortal;
}) {
  return (
    <dl className="comp-review-summary">
      <div>
        <dt>Founder</dt>
        <dd>
          {d.name} · {d.email}
        </dd>
      </div>
      <div>
        <dt>Venture</dt>
        <dd>{d.venture || "Not added yet"}</dd>
      </div>
      {portal.program.config.questions.map((q) => (
        <div key={q.id}>
          <dt>{q.label}</dt>
          <dd>{d.answers[q.id] || "Not answered yet"}</dd>
        </div>
      ))}
      <div>
        <dt>Pitch material</dt>
        <dd className="flex flex-wrap gap-4">
          <ExternalLink href={d.videoUrl}>Pitch video</ExternalLink>
          <ExternalLink href={d.deckUrl}>Pitch deck</ExternalLink>
          {d.deckFile && portal.entry.submittedAt && (
            <span className="break-all">{d.deckFile.name}</span>
          )}
          {!d.videoUrl && !d.deckUrl && !d.deckFile
            ? "No materials added (optional)"
            : null}
        </dd>
        {d.deckFile && !portal.entry.submittedAt && (
          <dd className="mt-3">
            <PitchDeck file={d.deckFile} show />
          </dd>
        )}
      </div>
    </dl>
  );
}
function FinalistSlides({
  entry: e,
  access,
}: {
  entry: CompetitionEntry;
  access: string;
}) {
  const adapter = useData();
  const record = {
    document: { link: e.document.slidesUrl, file: e.document.slidesFile },
    revision: e.revision,
  };
  const edit = useCompetitionDraft<{ link: string; file?: DeckFile }>(
    `beebizy:finalist-slides:${adapter.cacheScope}:${e.id}`,
    record,
    async (revision, { link, file }) => {
      const saved = await adapter.competitions.saveSlides(
        e.id,
        access,
        link,
        revision,
        file,
      );
      return {
        document: {
          link: saved.document.slidesUrl,
          file: saved.document.slidesFile,
        },
        revision: saved.revision,
      };
    },
    (value) => {
      if (typeof value === "string") return { link: value };
      if (
        !value ||
        typeof value !== "object" ||
        !("link" in value) ||
        typeof value.link !== "string"
      )
        throw new Error("The recovered slides are not valid.");
      return {
        link: value.link,
        file: "file" in value ? deckFile.parse(value.file) : undefined,
      };
    },
    adapter.kind === "memory",
    true,
  );
  return (
    <div className="space-y-3">
      <DeckInput
        entryId={e.id}
        access={access}
        slot="final"
        file={edit.document.file}
        link={edit.document.link}
        onChange={(link, file) => edit.setDocument({ link, file })}
      />
      <DraftBar {...edit} record={record} />
    </div>
  );
}
