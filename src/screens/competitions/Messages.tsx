import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Panel, PanelHeader, ErrorNotice } from "@/components/primitives";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import type { CompetitionSnapshot } from "@/data/competitions";
import { Field, Toggle, inputClass, EditorDraftStatus } from "./Fields";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
const messageTemplates = {
  "Submission instructions": {
    audience: "founders",
    subject: "How to submit to {{competition}}",
    text: "Hi {{name}},\n\nHere are the submission instructions for {{competition}}.\n\n[Add your portal link, required materials and deadline here.]\n\nThank you!",
  },
  "Virtual judging instructions": {
    audience: "virtual-judges",
    subject: "Your virtual judging guide: {{competition}}",
    text: "Hi {{name}},\n\nThank you for reviewing pitches for {{competition}}. Open your private judge link to see your assigned pitches, the rubric and your review deadline.\n\n[Add the reviewing instructions and private link delivery details here.]",
  },
  "Judge reminder": {
    audience: "virtual-judges",
    subject: "Reminder: your reviews for {{competition}}",
    text: "Hi {{name}},\n\nA quick reminder to finish your assigned reviews for {{competition}} by the review deadline. Please let us know if you have a conflict or need help.",
  },
  "Results and feedback": {
    audience: "founders",
    subject: "Your results: {{competition}}",
    text: "Hi {{name}},\n\nThank you for sharing your venture with {{competition}}. Your decision and released judge feedback are available through your private application link.\n\n[Add any next steps here. Release results in Applications before sending.]",
  },
  "Live judge welcome packet": {
    audience: "live-judges",
    subject: "Welcome to live judging: {{competition}}",
    text: "Hi {{name}},\n\nWe look forward to welcoming you to {{competition}}.\n\n[Add your agenda, arrival details, judging instructions and contact person here.]\n\nUse your private judge link for the live-round scorecards.",
  },
  "Finalist slideshow": {
    audience: "finalists",
    subject: "Your finalist slides for {{competition}}",
    text: "Hi {{name}},\n\nCongratulations on reaching the next round of {{competition}}.\n\n[Add the shared slideshow link and slide-editing deadline here.]\n\nYou can also add your finished slide link to your private application.",
  },
  "Award payment form": {
    audience: "winners",
    subject: "Award payment steps: {{competition}}",
    text: "Hi {{name}},\n\nCongratulations on your award at {{competition}}!\n\n[Add the secure organization payment-form link and return instructions here.]\n\nPlease use the secure form for banking or tax information.",
  },
  "Feedback request": {
    audience: "founders",
    subject: "How was your experience with {{competition}}?",
    text: "Hi {{name}},\n\nThank you for participating in {{competition}}. Please open your private application link and leave feedback about the experience. Your comments will help us improve the next competition.",
  },
} as const;
export default function Messages({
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
  const [fallbackBatchId] = useState(() => crypto.randomUUID());
  const recovery = usePrivateEditorDraft(
    `competition-message-${s.program.id}`,
    {
      batchId: fallbackBatchId,
      template: "Results and feedback",
      audience: "founders",
      subject: messageTemplates["Results and feedback"].subject,
      text: messageTemplates["Results and feedback"].text,
    },
  );
  const draft = recovery.draft;
  const template = (
    draft.template in messageTemplates ? draft.template : "Results and feedback"
  ) as keyof typeof messageTemplates;
  const audience = (draft.audience ?? "founders") as
    | "founders"
    | "finalists"
    | "winners"
    | "virtual-judges"
    | "live-judges";
  const subject = draft.subject ?? "",
    text = draft.text ?? "";
  const setAudience = (audience: string) =>
    recovery.setDraft({ ...draft, audience, batchId: crypto.randomUUID() });
  const setSubject = (subject: string) =>
    recovery.setDraft({ ...draft, subject, batchId: crypto.randomUUID() });
  const setText = (text: string) =>
    recovery.setDraft({ ...draft, text, batchId: crypto.randomUUID() });
  const [consent, setConsent] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [messageOffset, setMessageOffset] = useState(0);
  const mailQuery = useQuery({
    queryKey: [
      "competition-message-page",
      adapter.cacheScope,
      s.program.id,
      messageOffset,
    ],
    queryFn: () => repo.get(s.program.id, { messagesOffset: messageOffset }),
    refetchInterval: 15000,
  });
  const pageMessages = mailQuery.data?.messages ?? [];
  const unsent = pageMessages.filter(
    (m) => m.status === "draft" || m.status === "failed" || m.canRetry,
  );
  const chosen = unsent.filter((m) => selected.includes(m.id)).slice(0, 50);
  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          title="Prepare a message"
          description="Choose a starting point, replace the bracketed instructions, then preview every recipient before sending."
        />
        <div className="space-y-4 p-5">
          <EditorDraftStatus
            state={recovery.state}
            recovery={recovery.recovery}
          />
          <label className="block space-y-2 text-sm font-semibold">
            Message type
            <select
              className={inputClass}
              value={template}
              onChange={(e) => {
                const k = e.target.value as keyof typeof messageTemplates;
                recovery.setDraft({
                  batchId: crypto.randomUUID(),
                  template: k,
                  audience: messageTemplates[k].audience,
                  subject: messageTemplates[k].subject,
                  text: messageTemplates[k].text,
                });
                setConsent(false);
              }}
            >
              {Object.keys(messageTemplates).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-2 text-sm font-semibold">
            Send to
            <select
              className={inputClass}
              value={audience}
              onChange={(e) => setAudience(e.target.value as typeof audience)}
            >
              {[
                "founders",
                "finalists",
                "winners",
                "virtual-judges",
                "live-judges",
              ].map((a) => (
                <option key={a} value={a}>
                  {a.replaceAll("-", " ")}
                </option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              recovery.setDraft({ ...draft, batchId: crypto.randomUUID() });
              setSelected([]);
              setConsent(false);
            }}
          >
            Start another mailing with this text
          </Button>
          <Field label="Email subject" value={subject} onChange={setSubject} />
          <Field
            label="Email message"
            value={text}
            multiline
            onChange={setText}
            help="Use {{name}} and {{competition}} to personalize each draft. No message is sent while editing."
          />
          <Button
            disabled={
              busy || !subject.trim() || !text.trim() || /\[Add\b/.test(text)
            }
            onClick={() =>
              void act(async () => {
                const previews = await repo.draftMessages(s.program.id, {
                  requestId: draft.batchId || fallbackBatchId,
                  audience,
                  subject,
                  text,
                });
                if (!previews.length)
                  throw new Error(
                    "No matching founders or judges are in this audience yet.",
                  );
                setSelected(previews.map((m) => m.id));
                setMessageOffset(0);
                await mailQuery.refetch();
                setConsent(false);
              })
            }
          >
            Prepare recipient previews
          </Button>
          {/\[Add\b/.test(text) ? (
            <p className="text-xs text-muted-foreground">
              Replace the [Add…] instructions before preparing this message.
            </p>
          ) : null}
        </div>
      </Panel>
      <Panel>
        <PanelHeader
          title="Review and send"
          description={`${unsent.length} ${unsent.length === 1 ? "message" : "messages"} waiting. Send up to 50 at a time; already sent messages are never sent again by this action.`}
        />
        <div className="space-y-4 p-5">
          {!pageMessages.length ? (
            <p className="text-sm text-muted-foreground">
              Your recipient previews will appear here.
            </p>
          ) : (
            pageMessages.map((m) => (
              <div key={m.id} className="space-y-2">
                {["draft", "failed"].includes(m.status) || m.canRetry ? (
                  <Toggle
                    label={`Include ${m.to}: ${m.subject}`}
                    disabled={busy}
                    checked={selected.includes(m.id)}
                    onChange={(v) => {
                      setSelected(
                        v
                          ? [...selected, m.id]
                          : selected.filter((id) => id !== m.id),
                      );
                      setConsent(false);
                    }}
                  />
                ) : null}
                <details className="rounded-xl border border-hairline p-4">
                  <summary className="cursor-pointer text-sm font-semibold">
                    {m.to} · {m.subject} · {m.status}
                  </summary>
                  <p className="mt-3 whitespace-pre-wrap text-sm leading-6">
                    {m.text}
                  </p>
                  {m.canRetry ? (
                    <p className="mt-3 text-sm text-warning-text">
                      This earlier attempt was not confirmed. Review delivery
                      before retrying; the same provider request ID will be
                      used.
                    </p>
                  ) : null}
                  {m.error ? (
                    <p className="mt-3 text-sm text-destructive">{m.error}</p>
                  ) : null}
                </details>
              </div>
            ))
          )}
          {mailQuery.isError ? (
            <ErrorNotice
              error={mailQuery.error}
              onRetry={() => void mailQuery.refetch()}
            />
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!messageOffset}
              onClick={() => {
                setMessageOffset(Math.max(0, messageOffset - 50));
                setConsent(false);
                setSelected([]);
              }}
            >
              Previous messages
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!mailQuery.data?.hasMoreMessages}
              onClick={() => {
                setMessageOffset(messageOffset + 50);
                setConsent(false);
                setSelected([]);
              }}
            >
              More messages
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void mailQuery.refetch()}
            >
              Refresh messages
            </Button>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!unsent.length}
            onClick={() => {
              setSelected(unsent.map((m) => m.id));
              setConsent(false);
            }}
          >
            Select waiting messages
          </Button>
          <Toggle
            label="I reviewed these recipients and messages and approve sending them."
            disabled={busy}
            checked={consent}
            onChange={setConsent}
          />
          <Button
            disabled={busy || !consent || !chosen.length}
            onClick={() =>
              void act(async () => {
                await repo.sendMessages(
                  s.program.id,
                  chosen.map((m) => m.id),
                  true,
                );
                setConsent(false);
              })
            }
          >
            {busy
              ? "Sending…"
              : `Send ${chosen.length} reviewed ${chosen.length === 1 ? "message" : "messages"}`}
          </Button>
        </div>
      </Panel>
    </div>
  );
}
