import { useState } from "react";
import { Panel, PanelHeader } from "@/components/primitives";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import {
  competitionSurveySchema,
  type CompetitionSurveyDraft,
} from "@/data/competitions";
import { DraftBar, Field } from "./Fields";

export default function Survey({
  role,
  id,
  access,
  initial,
}: {
  role: "founder" | "judge";
  id: string;
  access: string;
  initial: CompetitionSurveyDraft;
}) {
  const adapter = useData();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const edit = useCompetitionDraft(
    `beebizy:competition-survey:${adapter.cacheScope}:${role}:${id}`,
    initial,
    (revision, document) =>
      adapter.competitions.saveSurveyDraft(
        role,
        id,
        access,
        revision,
        document,
      ),
    (v) => competitionSurveySchema.parse(v),
    adapter.kind === "memory",
  );
  return (
    <Panel>
      <PanelHeader
        title="Help improve the next competition"
        description="Your draft saves privately. Share it with the organizer when you are ready."
      />
      <fieldset disabled={busy} className="space-y-4 p-5">
        <DraftBar
          {...edit}
          record={initial}
          history={initial.history}
          restore={edit.setDocument}
        />
        <Field
          label="Your experience and suggestions"
          value={edit.document.text}
          multiline
          onChange={(text) => {
            setMessage("");
            edit.setDocument({ text });
          }}
        />
        <Button
          variant="outline"
          disabled={busy || edit.state.status === "saving"}
          onClick={async () => {
            setBusy(true);
            setMessage("");
            try {
              if (!(await edit.flush()))
                throw new Error(
                  "Resolve the draft save message before sharing.",
                );
              const saved = await adapter.competitions.survey(
                role,
                id,
                access,
                edit.current().document.text,
                edit.current().revision,
              );
              edit.loadSaved(saved);
              setMessage("Feedback shared with the organizer. Thank you!");
            } catch (error) {
              setMessage(
                error instanceof Error
                  ? error.message
                  : "Could not share feedback. Your draft is preserved.",
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Sharing…" : "Share feedback"}
        </Button>
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {message}
        </p>
      </fieldset>
    </Panel>
  );
}
