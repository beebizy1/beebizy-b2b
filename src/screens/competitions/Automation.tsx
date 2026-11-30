import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Panel,
  PanelHeader,
  ErrorNotice,
  LoadingRows,
} from "@/components/primitives";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import {
  automationApproved,
  automationRecoverySchema,
  planCompetitionAutomation,
  type AutomationDocument,
  type AutomationRecord,
} from "@/data/competitionAutomation";
import type { CompetitionSnapshot } from "@/data/competitions";
import { DraftBar, Field, Toggle, inputClass } from "./Fields";

export default function Automation({
  snapshot,
  refresh,
  goTo,
}: {
  snapshot: CompetitionSnapshot;
  refresh: () => void;
  goTo: (destination: "Setup" | "Judges" | "Messages") => void;
}) {
  const adapter = useData();
  const query = useQuery({
    queryKey: [
      "competition-automation",
      adapter.cacheScope,
      snapshot.program.id,
    ],
    queryFn: () => adapter.competitions.automation(snapshot.program.id),
    refetchInterval: (query) => {
      const r = query.state.data;
      return r &&
        (r.running ||
          (r.queuedAt && (!r.lastRunAt || r.queuedAt > r.lastRunAt)))
        ? 3000
        : 15000;
    },
  });
  if (query.isLoading) return <LoadingRows />;
  if (query.isError || !query.data)
    return (
      <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
    );
  return (
    <AutomationEditor
      key={`${adapter.cacheScope}:${snapshot.program.id}`}
      snapshot={snapshot}
      record={query.data}
      goTo={goTo}
      refresh={async () => {
        await query.refetch();
        refresh();
      }}
    />
  );
}
function AutomationEditor({
  snapshot: s,
  record: r,
  goTo,
  refresh,
}: {
  snapshot: CompetitionSnapshot;
  record: AutomationRecord;
  refresh: () => Promise<void>;
  goTo: (destination: "Setup" | "Judges" | "Messages") => void;
}) {
  const adapter = useData(),
    repo = adapter.competitions;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [consentVersion, setConsentVersion] = useState<string | null>(null);
  const edit = useCompetitionDraft(
    `beebizy:competition-automation:${adapter.cacheScope}:${s.program.id}`,
    { document: r.document, revision: r.revision },
    async (revision, document) => {
      const saved = await repo.saveAutomation(s.program.id, revision, document);
      refresh();
      return { document: saved.document, revision: saved.revision };
    },
    (value) => automationRecoverySchema.parse(value),
    adapter.kind === "memory",
    true,
  );
  const consentKey = `${edit.state.revision}:${s.program.revision}`;
  const consent =
    consentVersion === consentKey &&
    !edit.state.dirty &&
    edit.state.revision === r.revision;
  const setConsent = (checked: boolean) =>
    setConsentVersion(checked ? consentKey : null);
  const d = edit.document;
  const approved =
    automationApproved(r, s.program.revision) &&
    !edit.state.dirty &&
    edit.state.revision === r.revision;
  const savedRulesActive = automationApproved(r, s.program.revision);
  const preview = planCompetitionAutomation(s, d);
  async function navigate(destination: "Setup" | "Judges" | "Messages") {
    setBusy(true);
    setError("");
    try {
      if (!(await edit.flush()))
        throw new Error("Resolve the draft save message before continuing.");
      goTo(destination);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save this plan.",
      );
    } finally {
      setBusy(false);
    }
  }
  function set<K extends keyof AutomationDocument>(
    key: K,
    value: AutomationDocument[K],
  ) {
    setConsent(false);
    edit.setDocument({ ...d, [key]: value });
  }
  async function action(kind: "approve" | "pause" | "run") {
    setBusy(true);
    setError("");
    try {
      if (kind !== "pause" && !(await edit.flush()))
        throw new Error("Resolve the save message before continuing.");
      const saved =
        kind === "approve"
          ? await repo.approveAutomation(
              s.program.id,
              edit.current().revision,
              s.program.revision,
              consent,
            )
          : kind === "pause"
            ? await repo.pauseAutomation(s.program.id)
            : await repo.runAutomation(s.program.id);
      if (kind === "approve")
        edit.loadSaved({ document: saved.document, revision: saved.revision });
      setConsent(false);
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not update this workflow. Your saved plan is preserved.",
      );
    } finally {
      setBusy(false);
    }
  }
  const status =
    r.revision !== edit.state.revision
      ? "Saved rules changed"
      : !r.enabled
        ? "Off"
        : edit.state.dirty && savedRulesActive
          ? "Editing rules"
          : !approved
            ? "Review changes"
            : r.running
              ? "Working"
              : r.lastError || r.lastResult?.attention.length
                ? "Needs attention"
                : r.queuedAt && (!r.lastRunAt || r.queuedAt > r.lastRunAt)
                  ? "Queued"
                  : "On";
  return (
    <div className="comp-automation-layout">
      <Panel>
        <PanelHeader
          title="Let Beebizy handle the routine work"
          description="Choose the rules, review what they do, then approve them once. Saved changes need fresh approval."
        />
        <div className="space-y-4 p-5">
          <p role="status" className="text-lg font-bold">
            Workflow: {status}
          </p>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            {r.revision !== edit.state.revision
              ? "Another window saved newer rules. Your device draft is preserved. Load the saved version before editing or running this workflow."
              : !r.enabled
                ? "Your plan can be edited safely while the workflow is off."
                : !approved
                  ? savedRulesActive
                    ? "The last approved rules remain active until these edits are saved. Choose Pause workflow to stop new work immediately."
                    : "Automatic work is paused until an organizer approves the current saved rules and competition settings."
                  : adapter.kind === "memory"
                    ? "Your approved demo rules are ready. Choose Check now to try them."
                    : "New submissions queue a check automatically. A background check also runs about every 15 minutes, even when nobody has Beebizy open."}
          </p>
          {adapter.kind === "memory" ? (
            <p className="rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm">
              Demo only: choose Check now to run the saved rules in this
              browser. No background service or email delivery runs in demo
              mode.
            </p>
          ) : null}
          {r.lastRunAt ? (
            <p className="text-xs text-muted-foreground">
              Last completed check: {new Date(r.lastRunAt).toLocaleString()}
            </p>
          ) : null}
          {r.lastResult ? (
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <span>
                {r.lastResult.assignments}{" "}
                {r.lastResult.assignments === 1 ? "assignment" : "assignments"}{" "}
                prepared
              </span>
              <span>
                {r.lastResult.drafts} reminder{" "}
                {r.lastResult.drafts === 1 ? "draft" : "drafts"} prepared
              </span>
              <span>
                {r.lastResult.sent}{" "}
                {r.lastResult.sent === 1 ? "reminder" : "reminders"} sent to the
                email service
              </span>
            </div>
          ) : null}
          {r.lastError ? (
            <p role="alert" className="text-sm text-destructive">
              {r.lastError}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {!(
            (s.program.config.virtualStartsAt &&
              s.program.config.virtualEndsAt) ||
            (s.program.config.liveStartsAt && s.program.config.liveEndsAt)
          ) ? (
            <Button
              variant="outline"
              disabled={busy || edit.state.status === "saving"}
              onClick={() => void navigate("Setup")}
            >
              Set judging dates
            </Button>
          ) : null}
          {r.lastResult?.attention.map((message) => (
            <p key={message} className="text-sm text-warning-text">
              {message}
            </p>
          ))}
          <div className="flex flex-wrap gap-2">
            {r.lastRunAt ? (
              <Button
                variant="outline"
                disabled={busy || edit.state.status === "saving"}
                onClick={() => void navigate("Messages")}
              >
                Open Messages
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={busy || !approved || r.running}
              onClick={() => void action("run")}
            >
              {busy ? "Working…" : "Check now"}
            </Button>
            <Button
              variant="ghost"
              disabled={busy || !r.enabled}
              onClick={() => void action("pause")}
            >
              Pause workflow
            </Button>
          </div>
        </div>
      </Panel>
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        <DraftBar
          {...edit}
          record={{ document: r.document, revision: r.revision }}
          history={r.history}
          restore={(document) => {
            setConsent(false);
            edit.setDocument(document);
          }}
        />
        <Panel>
          <PanelHeader
            title="1. Choose the judges and workload"
            description="Assignments begin when the judging window opens. Only submitted pitches qualify; live judging also requires an organizer-selected finalist."
          />
          <div className="space-y-5 p-5">
            <Toggle
              label="Assign pitches automatically to the selected judges"
              checked={d.autoAssign}
              onChange={(value) => set("autoAssign", value)}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Virtual reviews per pitch"
                type="number"
                value={String(d.virtualReviews)}
                onChange={(value) => set("virtualReviews", Number(value))}
              />
              <Field
                label="Live reviews per finalist"
                type="number"
                value={String(d.liveReviews)}
                onChange={(value) => set("liveReviews", Number(value))}
              />
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              Choose 1 to 5 reviews. Beebizy balances the workload and excludes
              self-review, known conflicts, revoked judges and duplicate
              assignments. Selected judges receive access to their assigned
              applications.
            </p>
            {!s.judges.length ? (
              <div className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Add judges in the Judges section first. Nobody is selected
                  automatically.
                </p>
                <Button
                  variant="outline"
                  disabled={busy || edit.state.status === "saving"}
                  onClick={() => void navigate("Judges")}
                >
                  Add your judges
                </Button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {s.judges.map((j) => (
                  <Toggle
                    key={j.id}
                    label={`${j.name} · ${j.rounds.join(" / ")}${j.active ? "" : " · revoked"}`}
                    disabled={!j.active && !d.judgeIds.includes(j.id)}
                    checked={d.judgeIds.includes(j.id)}
                    onChange={(checked) =>
                      set(
                        "judgeIds",
                        checked
                          ? [...d.judgeIds, j.id]
                          : d.judgeIds.filter((id) => id !== j.id),
                      )
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </Panel>
        <Panel>
          <PanelHeader
            title="2. Choose how reminders work"
            description="One deadline reminder per selected judge and round, only while assigned reviews are unfinished."
          />
          <div className="space-y-4 p-5">
            <label className="block space-y-2 text-sm font-semibold">
              Reminder policy
              <select
                className={inputClass}
                value={d.reminderMode}
                onChange={(event) =>
                  set(
                    "reminderMode",
                    event.target.value as AutomationDocument["reminderMode"],
                  )
                }
              >
                <option value="draft">Prepare drafts for review</option>
                <option value="send">
                  Send approved reminders automatically
                </option>
                <option value="off">No reminders</option>
              </select>
            </label>
            <Field
              label="Hours before the review deadline"
              type="number"
              value={String(d.reminderHours)}
              onChange={(value) => set("reminderHours", Number(value))}
              help="Choose 6 to 168 hours. Reminders stop when the review window closes."
            />
            <Field
              label="Reminder subject"
              value={d.reminderSubject}
              onChange={(value) => set("reminderSubject", value)}
            />
            <Field
              label="Reminder message"
              multiline
              value={d.reminderText}
              onChange={(value) => set("reminderText", value)}
              help="Use {{name}}, {{competition}}, {{round}} and {{deadline}}. The judge's original invitation contains their private link."
            />
            <p className="text-xs leading-5 text-muted-foreground">
              The draft policy sends nothing. Automatic sending uses only this
              template and selected judge pool. Two unsuccessful attempts stop
              for review. Results and award payments are never sent or released
              by this workflow.
            </p>
          </div>
        </Panel>
        <Panel>
          <PanelHeader
            title="3. Review and enable"
            description="Review the saved plan before authorizing assignments or emails."
          />
          <div className="space-y-4 p-5">
            <p className="text-sm">
              Due now: {preview.assignments.length}{" "}
              {preview.assignments.length === 1 ? "assignment" : "assignments"}{" "}
              and {preview.reminders.length} reminder{" "}
              {preview.reminders.length === 1 ? "candidate" : "candidates"}.
              Larger batches continue in follow-up checks. Already-prepared
              reminders stay in Messages and are not duplicated.
            </p>
            {preview.assignments.slice(0, 5).map((a) => (
              <p
                key={`${a.entryId}:${a.judgeId}:${a.round}`}
                className="text-sm text-muted-foreground"
              >
                {s.entrySummaries.find((e) => e.id === a.entryId)?.document
                  .venture || "Pitch"}{" "}
                → {s.judges.find((j) => j.id === a.judgeId)?.name} · {a.round}
              </p>
            ))}
            {preview.reminders.slice(0, 5).map((m) => (
              <details
                key={m.id}
                className="rounded-xl border border-hairline p-3"
              >
                <summary className="cursor-pointer text-sm font-semibold">
                  {m.to} · {m.subject}
                </summary>
                <p className="mt-3 whitespace-pre-wrap text-sm leading-6">
                  {m.text}
                </p>
              </details>
            ))}
            {!preview.assignments.length && !preview.reminders.length ? (
              <p className="text-sm text-muted-foreground">
                Nothing is due now. The workflow waits for submitted pitches and
                the configured judging windows.
              </p>
            ) : null}
            {preview.attention.map((message) => (
              <p key={message} className="text-sm text-warning-text">
                {message}
              </p>
            ))}
            <Toggle
              label={
                d.reminderMode === "send"
                  ? "I approve assigning submissions to the selected judges and automatically sending the reminder template above to selected judges with unfinished reviews."
                  : "I approve these assignment rules and reminder-draft policy for the selected judges. This policy does not send reminder emails."
              }
              disabled={
                busy ||
                edit.state.dirty ||
                edit.state.status === "saving" ||
                edit.state.revision !== r.revision
              }
              checked={consent}
              onChange={setConsent}
            />
            <Button
              disabled={busy || !consent || edit.state.status === "saving"}
              onClick={() => void action("approve")}
            >
              {busy
                ? "Saving…"
                : r.enabled
                  ? "Approve saved changes"
                  : "Approve and enable workflow"}
            </Button>
          </div>
        </Panel>
      </fieldset>
    </div>
  );
}
