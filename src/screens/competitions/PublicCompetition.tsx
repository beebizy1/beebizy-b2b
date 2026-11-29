import { formatInZone } from "@/lib/datetime";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import {
  Panel,
  PanelHeader,
  ErrorNotice,
  LoadingRows,
  PageHeader,
} from "@/components/primitives";
import { useData } from "@/data/provider";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import {
  entryDocumentRecoverySchema,
  reviewDocumentSchema,
  isWindowOpen,
  type FounderCompetitionPortal,
  type JudgeCompetitionPortal,
  type CompetitionReview,
  type CompetitionEntryDocument,
  type CompetitionEntry,
} from "@/data/competitions";
import { Field, DraftBar, ExternalLink, Toggle, inputClass } from "./Fields";
function accessToken() {
  return new URLSearchParams(location.hash.slice(1)).get("access") ?? "";
}
function Frame({ children }: { children: React.ReactNode }) {
  const adapter = useData();
  return (
    <main className="mx-auto min-h-dvh max-w-4xl space-y-5 px-4 py-8 sm:px-6">
      <a
        href="/"
        className="inline-flex items-center gap-2 text-lg font-bold tracking-tight"
      >
        Beebizy
        <span className="rounded-full bg-primary/20 px-3 py-1 text-xs font-semibold">
          Competitions
        </span>
      </a>
      {adapter.kind === "memory" ? (
        <p
          role="status"
          className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm"
        >
          Demo only: competition data stays in this browser. No emails or
          payments are sent.
        </p>
      ) : null}
      {children}
      <p className="py-5 text-center text-xs text-muted-foreground">
        Keep private application and judge links to yourself.
      </p>
    </main>
  );
}
export default function PublicCompetition({ token }: { token: string }) {
  const adapter = useData(),
    repo = adapter.competitions;
  const query = useQuery({
    queryKey: ["public-competition", adapter.cacheScope, token],
    queryFn: () => repo.publicProgram(token),
  });
  const [name, setName] = useState(
    () => localStorage.getItem(`beebizy:pitch-start:${token}:name`) ?? "",
  );
  const [email, setEmail] = useState(
    () => localStorage.getItem(`beebizy:pitch-start:${token}:email`) ?? "",
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [, navigate] = useLocation();
  if (query.isLoading)
    return (
      <Frame>
        <LoadingRows />
      </Frame>
    );
  if (query.isError || !query.data)
    return (
      <Frame>
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </Frame>
    );
  const p = query.data;
  return (
    <Frame>
      <PageHeader
        title={p.config.title}
        description={p.config.organization || "Pitch application"}
      />
      <Panel>
        <div className="space-y-5 p-6">
          <p className="whitespace-pre-wrap text-sm leading-7">
            {p.config.description}
          </p>
          <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">
            {p.config.founderInstructions}
          </p>
          <p className="rounded-xl bg-muted/50 p-4 text-sm">
            {p.accepting
              ? `Applications close ${new Date(p.config.closesAt).toLocaleString(undefined, { timeZone: p.config.timeZone })} (${p.config.timeZone}).`
              : `Applications are currently closed. ${p.config.opensAt ? "Opening: " + new Date(p.config.opensAt).toLocaleString(undefined, { timeZone: p.config.timeZone }) : "Contact the organizer for dates."}`}
          </p>
          {p.accepting ? (
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError("");
                try {
                  const result = await repo.start(token, name, email);
                  localStorage.setItem(
                    `beebizy:pitch-private:${result.id}`,
                    result.access,
                  );
                  navigate(result.path);
                } catch (err) {
                  setError(
                    err instanceof Error
                      ? err.message
                      : "Could not start the application.",
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              <h2 className="text-lg font-bold">Start your application</h2>
              <p className="text-sm text-muted-foreground">
                You can save and come back before submitting. Use the private
                link created for your application.
              </p>
              <Field
                label="Your name"
                value={name}
                onChange={(v) => {
                  setName(v);
                  localStorage.setItem(`beebizy:pitch-start:${token}:name`, v);
                }}
              />
              <Field
                label="Email address"
                type="email"
                value={email}
                onChange={(v) => {
                  setEmail(v);
                  localStorage.setItem(`beebizy:pitch-start:${token}:email`, v);
                }}
              />
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
              <Button disabled={busy || !name.trim() || !email.trim()}>
                {busy ? "Starting…" : "Start application"}
              </Button>
            </form>
          ) : null}
        </div>
      </Panel>
    </Frame>
  );
}
export function FounderCompetition({ id }: { id: string }) {
  const adapter = useData();
  const access =
    accessToken() || localStorage.getItem(`beebizy:pitch-private:${id}`) || "";
  const query = useQuery({
    queryKey: ["pitch-founder", adapter.cacheScope, id, access],
    queryFn: () => adapter.competitions.founder(id, access),
    refetchInterval: 15000,
  });
  if (query.isLoading)
    return (
      <Frame>
        <LoadingRows />
      </Frame>
    );
  if (query.isError || !query.data)
    return (
      <Frame>
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </Frame>
    );
  return (
    <Frame>
      <FounderEditor
        key={id}
        portal={query.data}
        access={access}
        reload={() => void query.refetch()}
      />
    </Frame>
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
    repo = adapter.competitions,
    e = portal.entry;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const edit = useCompetitionDraft<CompetitionEntryDocument>(
    `beebizy:pitch-entry:${adapter.cacheScope}:${e.id}`,
    { document: e.document, revision: e.revision },
    (revision, document) => repo.saveEntry(e.id, access, revision, document),
    (v) => entryDocumentRecoverySchema.parse(v),
    adapter.kind === "memory",
  );
  const d = edit.document;
  const locked = !!e.submittedAt;
  async function submit() {
    if (
      !confirm(
        "Submit this application? Your answers will be locked after submission.",
      )
    )
      return;
    setError("");
    setBusy(true);
    try {
      if (!(await edit.flush()))
        throw new Error(
          "Wait for your draft to save, or resolve the save message first.",
        );
      await repo.submitEntry(e.id, access, edit.current().revision);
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
  return (
    <div className="space-y-5">
      <PageHeader
        title={portal.program.config.title}
        description={
          locked ? "Application submitted" : "Your private application"
        }
      />
      <Panel>
        <div className="space-y-4 p-5">
          <p className="text-sm">
            {locked
              ? `Received ${new Date(e.submittedAt!).toLocaleString()}. Your submitted answers are locked.`
              : "Your answers save automatically. Submission is a separate step."}
          </p>
          <Button
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(
                `${location.origin}/pitch/application/${e.id}#access=${access}`,
              );
              setCopied(true);
            }}
          >
            {copied
              ? "Private link copied"
              : "Copy your private application link"}
          </Button>
          {!locked ? (
            <DraftBar
              {...edit}
              record={{ document: e.document, revision: e.revision }}
              history={e.history}
              restore={edit.setDocument}
            />
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <Field
            label="Your name"
            value={locked ? e.document.name : d.name}
            disabled={locked}
            onChange={(v) => edit.setDocument({ ...d, name: v })}
          />
          <Field
            label="Email address"
            value={e.document.email}
            disabled
            onChange={() => undefined}
          />
          <Field
            label="Venture name"
            value={locked ? e.document.venture : d.venture}
            disabled={locked}
            onChange={(v) => edit.setDocument({ ...d, venture: v })}
          />
          {portal.program.config.questions.map((q) => (
            <Field
              key={q.id}
              label={q.label + (q.required ? " *" : " (optional)")}
              value={(locked ? e.document : d).answers[q.id] ?? ""}
              multiline
              disabled={locked}
              onChange={(v) =>
                edit.setDocument({ ...d, answers: { ...d.answers, [q.id]: v } })
              }
            />
          ))}
          <Field
            label="Pitch video link (optional)"
            value={locked ? e.document.videoUrl : d.videoUrl}
            disabled={locked}
            onChange={(v) => edit.setDocument({ ...d, videoUrl: v })}
            help="Paste a complete https:// link that your judges can open. Check the sharing permissions on your video."
          />
          <Field
            label="Pitch deck link (optional)"
            value={locked ? e.document.deckUrl : d.deckUrl}
            disabled={locked}
            onChange={(v) => edit.setDocument({ ...d, deckUrl: v })}
          />
          {!locked ? (
            <div className="rounded-xl bg-primary/10 p-4">
              <h2 className="font-semibold">Ready for the judges?</h2>
              <p className="my-3 text-sm text-muted-foreground">
                Review your answers and check that your links open. Once
                submitted, you can still view your pitch here.
              </p>
              <Button
                disabled={
                  busy ||
                  edit.state.status === "saving" ||
                  edit.state.status === "conflict"
                }
                onClick={() => void submit()}
              >
                {busy ? "Submitting…" : "Submit application"}
              </Button>
            </div>
          ) : null}
        </div>
      </Panel>
      {e.feedbackReleased ? (
        <Panel>
          <PanelHeader
            title="Your results and feedback"
            description={`Decision: ${e.decision.replaceAll("-", " ")}`}
          />
          <div className="space-y-4 p-5">
            {portal.feedback.map((f, i) => (
              <div key={i} className="rounded-xl border border-hairline p-4">
                <p className="text-xs font-bold uppercase text-muted-foreground">
                  {f.round} round
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
                  {f.feedback}
                </p>
              </div>
            ))}
            {["finalist", "winner"].includes(e.decision) ? (
              <div className="space-y-4">
                <ExternalLink href={portal.sharedSlidesUrl}>
                  Open the shared competition slideshow
                </ExternalLink>
                <FinalistSlides entry={e} access={access} />
              </div>
            ) : null}
            {e.decision === "winner" ? (
              <div className="space-y-3 rounded-xl bg-primary/10 p-4">
                <p className="font-semibold">
                  Award:{" "}
                  {(e.award.amountCents / 100).toLocaleString(undefined, {
                    style: "currency",
                    currency: "USD",
                  })}
                </p>
                <ExternalLink href={portal.paymentFormUrl}>
                  Open the secure payment form
                </ExternalLink>
                <p className="text-sm">
                  Form: {e.award.formStatus}. Payment:{" "}
                  {e.award.paid ? "Recorded as paid" : "Pending"}.
                </p>
              </div>
            ) : null}
          </div>
        </Panel>
      ) : locked ? (
        <Panel className="p-5">
          <h2 className="font-semibold">What happens next?</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {portal.program.config.confirmationMessage ||
              "Your application is with the competition team. Your decision and feedback will appear here when released. Keep your private link to come back."}
          </p>
        </Panel>
      ) : null}
      <Survey role="founder" id={e.id} access={access} initial={e.survey} />
    </div>
  );
}
export function JudgeCompetition({ id }: { id: string }) {
  const adapter = useData(),
    access = accessToken();
  const [selected, setSelected] = useState("");
  const query = useQuery({
    queryKey: ["competition-judge", adapter.cacheScope, id, access, selected],
    queryFn: () =>
      adapter.competitions.judge(id, access, selected || undefined),
    refetchInterval: 15000,
  });
  if (query.isLoading)
    return (
      <Frame>
        <LoadingRows />
      </Frame>
    );
  if (query.isError || !query.data)
    return (
      <Frame>
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </Frame>
    );
  const p = query.data;
  const review = p.reviewDetails;
  return (
    <Frame>
      <PageHeader
        title={p.title}
        description={`Welcome, ${p.judge.name}. These are your assigned pitches.`}
      />
      <Panel>
        <PanelHeader
          title="Your judging guide"
          description="Your scores remain independent of other judges."
        />
        <div className="space-y-4 p-5">
          <p className="whitespace-pre-wrap text-sm leading-6">
            {p.instructions}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">{p.judge.rounds.map(round=><div key={round} className="rounded-xl border border-hairline bg-muted/30 p-4"><h3 className="text-sm font-bold">{round==="virtual"?"Virtual review window":"Live judging window"}</h3><p className="mt-2 text-sm leading-6">{p.windows[round].startsAt&&p.windows[round].endsAt?`${formatInZone(p.windows[round].startsAt,p.timeZone,"dayMonthYearTime")} to ${formatInZone(p.windows[round].endsAt,p.timeZone,"dayMonthYearTime")}`:"Your organizer will share the schedule here."}</p><p className="mt-1 text-xs text-muted-foreground">{p.timeZone.replaceAll("_"," ")}</p></div>)}</div>
          {p.agenda ? (
            <details>
              <summary className="cursor-pointer text-sm font-semibold">
                Live competition agenda and welcome details
              </summary>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6">
                {p.agenda}
              </p>
            </details>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {p.reviews.map((r) => (
              <button
                key={r.id}
                className={`rounded-xl border p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${r.id === selected ? "border-primary bg-primary/10" : "border-hairline"}`}
                disabled={!!r.submittedAt&&r.conflict}
                onClick={() => setSelected(r.id)}
              >
                <strong className="block">
                  {p.entries.find((e) => e.id === r.entryId)?.document
                    .venture ?? "Pitch"}
                </strong>
                <span className="mt-1 block text-sm text-muted-foreground">
                  {r.round} ·{" "}
                  {r.conflict
                    ? "Conflict declared"
                    : r.submittedAt
                      ? "Submitted"
                      : "Needs review"}
                </span>
              </button>
            ))}
          </div>
          {!p.reviews.length ? (
            <p className="text-sm text-muted-foreground">
              Your organizer has not assigned a pitch yet. Your assignments will
              appear here automatically.
            </p>
          ) : null}
        </div>
      </Panel>
      {review ? (
        <JudgeReviewEditor
          key={review.id}
          portal={p}
          review={review}
          access={access}
          reload={() => void query.refetch()}
        />
      ) : null}
      <Survey role="judge" id={id} access={access} initial={p.judge.survey} />
    </Frame>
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
  const adapter = useData();
  const e = p.entryDetails!;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const window = p.windows[r.round];
  const open = isWindowOpen(window.startsAt, window.endsAt);
  const locked = !!r.submittedAt || !open;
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
  return (
    <Panel>
      <PanelHeader
        title={e.document.venture}
        description={`${r.round} scorecard · ${r.submittedAt ? "Submitted" : open ? "Review in progress" : "Review window closed"}`}
      />
      <div className="space-y-5 p-5">
        <DraftBar
          {...edit}
          record={{ document: r.document, revision: r.revision }}
          history={r.history}
          restore={locked ? undefined : edit.setDocument}
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-4">
          <ExternalLink href={e.document.videoUrl}>
            Watch pitch video
          </ExternalLink>
          <ExternalLink href={e.document.deckUrl}>Open pitch deck</ExternalLink>
          <ExternalLink href={e.document.slidesUrl}>
            Open live slides
          </ExternalLink>
        </div>
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            Read the application
          </summary>
          <div className="mt-4 space-y-3">
            {p.questions.map((q) => (
              <div key={q.id}>
                <h3 className="text-sm font-bold">{q.label}</h3>
                <p className="mt-2 whitespace-pre-wrap rounded-xl bg-muted/40 p-3 text-sm leading-6">
                  {e.document.answers[q.id] || "No answer"}
                </p>
              </div>
            ))}
          </div>
        </details>
        <Toggle
          label="I have a conflict of interest and cannot review this pitch."
          checked={d.conflict}
          disabled={locked}
          onChange={(v) => edit.setDocument({ ...d, conflict: v })}
        />
        {!d.conflict
          ? r.rubric.map((c) => (
              <div key={c.id} className="rounded-xl border border-hairline p-4">
                <label
                  htmlFor={`score-${r.id}-${c.id}`}
                  className="text-sm font-bold"
                >
                  {c.label}{" "}
                  <span className="font-normal text-muted-foreground">
                    · weight {c.weight}
                  </span>
                </label>
                <p className="my-2 text-sm text-muted-foreground">
                  {c.description}
                </p>
                <select
                  id={`score-${r.id}-${c.id}`}
                  className={inputClass}
                  disabled={locked}
                  value={d.scores[c.id] ?? ""}
                  onChange={(e) =>
                    edit.setDocument({
                      ...d,
                      scores: { ...d.scores, [c.id]: Number(e.target.value) },
                    })
                  }
                >
                  <option value="" disabled>
                    Choose a score
                  </option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} / 5
                    </option>
                  ))}
                </select>
              </div>
            ))
          : null}
        <Field
          label="Constructive feedback for the founder"
          value={d.feedback}
          multiline
          disabled={locked}
          onChange={(v) => edit.setDocument({ ...d, feedback: v })}
          help="This is shared only when the organizer releases results."
        />
        <Field
          label="Private notes for the organizer"
          value={d.privateNotes}
          multiline
          disabled={locked}
          onChange={(v) => edit.setDocument({ ...d, privateNotes: v })}
        />
        {!locked ? (
          <Button
            disabled={busy || edit.state.status === "saving"}
            onClick={async () => {
              if (
                !confirm(
                  d.conflict
                    ? "Report this conflict to the organizer?"
                    : "Submit and lock your completed scorecard?",
                )
              )
                return;
              setError("");
              setBusy(true);
              try {
                if (!(await edit.flush()))
                  throw new Error(
                    "Resolve the save message before submitting.",
                  );
                await adapter.competitions.saveReview(
                  p.judge.id,
                  access,
                  r.id,
                  edit.current().revision,
                  edit.current().document,
                  true,
                );
                reload();
              } catch (err) {
                setError(
                  err instanceof Error
                    ? err.message
                    : "Could not submit the review.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy
              ? "Submitting…"
              : d.conflict
                ? "Report conflict"
                : "Submit scorecard"}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            {r.submittedAt
              ? "Your submitted review is locked."
              : "Contact the organizer if you need the review window reopened."}
          </p>
        )}
      </div>
    </Panel>
  );
}
function Survey({
  role,
  id,
  access,
  initial,
}: {
  role: "founder" | "judge";
  id: string;
  access: string;
  initial: string;
}) {
  const adapter = useData();
  const [text, setText] = useState(
    () =>
      localStorage.getItem(`beebizy:competition-survey:${role}:${id}`) ??
      initial,
  );
  const [message, setMessage] = useState("");
  return (
    <Panel>
      <PanelHeader
        title="Help improve the next competition"
        description="Share feedback about the application or judging experience."
      />
      <div className="space-y-4 p-5">
        <Field
          label="Your experience and suggestions"
          value={text}
          multiline
          onChange={(v) => {
            setText(v);
            localStorage.setItem(`beebizy:competition-survey:${role}:${id}`, v);
          }}
        />
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await adapter.competitions.survey(role, id, access, text);
              setMessage("Feedback saved. Thank you!");
            } catch (e) {
              setMessage(
                e instanceof Error
                  ? e.message
                  : "Could not save feedback. Your device copy is preserved.",
              );
            }
          }}
        >
          Share feedback
        </Button>
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {message}
        </p>
      </div>
    </Panel>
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
  const edit = useCompetitionDraft<string>(
    `beebizy:finalist-slides:${adapter.cacheScope}:${e.id}`,
    { document: e.document.slidesUrl, revision: e.revision },
    async (revision, link) => {
      const saved = await adapter.competitions.saveSlides(
        e.id,
        access,
        link,
        revision,
      );
      return { document: saved.document.slidesUrl, revision: saved.revision };
    },
    (value) => {
      if (typeof value !== "string")
        throw new Error("The recovered slide link is not valid.");
      return value;
    },
    adapter.kind === "memory",
  );
  return (
    <div className="space-y-3">
      <Field
        label="Your finished finalist slide link"
        value={edit.document}
        onChange={edit.setDocument}
      />
      <DraftBar
        {...edit}
        record={{ document: e.document.slidesUrl, revision: e.revision }}
      />
    </div>
  );
}
