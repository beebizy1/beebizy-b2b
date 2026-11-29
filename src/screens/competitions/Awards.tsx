import { Panel, PanelHeader } from "@/components/primitives";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import {
  awardRecoverySchema,
  type CompetitionSnapshot,
  type CompetitionEntrySummary,
} from "@/data/competitions";
import { Field, Toggle, DraftBar, inputClass } from "./Fields";
import { dateInput, dateValue } from "./helpers";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
export default function Awards({
  snapshot: s,
  busy,
  act,
}: {
  snapshot: CompetitionSnapshot;
  busy: boolean;
  act: (f: () => Promise<unknown>) => Promise<void>;
}) {
  return (
    <Panel>
      <PanelHeader
        title="Award payments"
        description="Request and approve forms, then record payments made by your organization. Beebizy does not transfer award funds."
      />
      <div className="divide-y divide-hairline">
        {!s.entrySummaries.some((e) => e.decision === "winner") ? (
          <p className="p-6 text-sm text-muted-foreground">
            Choose winners in Applications to begin tracking their awards.
          </p>
        ) : (
          s.entrySummaries
            .filter((e) => e.decision === "winner")
            .map((e) => (
              <AwardEditor
                key={e.id}
                entry={e}
                programId={s.program.id}
                busy={busy}
                act={act}
              />
            ))
        )}
      </div>
    </Panel>
  );
}
function AwardEditor({
  entry: e,
  programId,
  busy,
  act,
}: {
  entry: CompetitionEntrySummary;
  programId: string;
  busy: boolean;
  act: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const adapter = useData();
  const [showHistory, setShowHistory] = useState(false);
  const history = useQuery({
    queryKey: [
      "competition-award-history",
      adapter.cacheScope,
      programId,
      e.id,
    ],
    queryFn: () => adapter.competitions.get(programId, { entryId: e.id }),
    enabled: showHistory,
  });
  const a = e.award;
  const edit = useCompetitionDraft(
    `beebizy:award:${adapter.cacheScope}:${e.id}`,
    { document: a, revision: e.revision },
    async (revision, doc) => {
      const result = await adapter.competitions.updateEntry(programId, e.id, {
        revision,
        award: doc,
      });
      return { document: result.award, revision: result.revision };
    },
    (value) => awardRecoverySchema.parse(value),
    adapter.kind === "memory",
  );
  const d = edit.document;
  return (
    <div className="space-y-4 p-5">
      <h3 className="text-lg font-bold">
        {e.document.venture} · {e.document.name}
      </h3>
      <DraftBar
        {...edit}
        record={{ document: a, revision: e.revision }}
        history={history.data?.entries[0]?.awardHistory}
        restore={(doc) => {
          if (
            !doc.paid ||
            confirm(
              "Restore a record marked paid? Only continue if this payment was completed outside Beebizy. No money will be transferred.",
            )
          )
            edit.setDocument(doc);
        }}
      />
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setShowHistory(true);
          if (showHistory) void history.refetch();
        }}
      >
        Load previous award versions
      </Button>
      {history.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load award history. Try again.
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Award amount"
          type="number"
          value={String(d.amountCents / 100)}
          onChange={(v) =>
            edit.setDocument({ ...d, amountCents: Math.round(Number(v) * 100) })
          }
        />
        <label className="space-y-2 text-sm font-semibold">
          Payment form
          <select
            className={inputClass}
            value={d.formStatus}
            onChange={(v) =>
              edit.setDocument({
                ...d,
                formStatus: v.target.value as typeof d.formStatus,
              })
            }
          >
            {["not-requested", "requested", "received", "approved"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <Field
          label="Payment date"
          type="datetime-local"
          value={dateInput(d.paidAt)}
          onChange={(v) => edit.setDocument({ ...d, paidAt: dateValue(v) })}
        />
        <Field
          label="Paid by"
          value={d.paidBy}
          onChange={(v) => edit.setDocument({ ...d, paidBy: v })}
        />
        <Field
          label="Payment reference"
          value={d.reference}
          onChange={(v) => edit.setDocument({ ...d, reference: v })}
        />
      </div>
      <Toggle
        label="The payment was completed outside Beebizy. Form approval, date, payer and reference are required."
        checked={d.paid}
        onChange={(v) => {
          if (
            !v ||
            confirm(
              "Record this externally completed payment as paid? No money will be transferred.",
            )
          )
            edit.setDocument({ ...d, paid: v });
        }}
      />
      <Button
        variant="outline"
        disabled={busy || edit.state.status === "saving"}
        onClick={() =>
          void act(async () => {
            if (!(await edit.flush()))
              throw new Error("Resolve the save message before continuing.");
          })
        }
      >
        Confirm saved award record
      </Button>
    </div>
  );
}
