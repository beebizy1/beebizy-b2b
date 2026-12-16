import { useAuth } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import { createClient } from "@/data/http/adapter";
import type { JudgeRequest } from "@/data/pitchProfiles";
import { useState } from "react";
import { Copy } from "lucide-react";
import { Panel, PanelHeader } from "@/components/primitives";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import type {
  CompetitionSnapshot,
  CompetitionRound,
} from "@/data/competitions";
import {
  Field,
  Toggle,
  ExternalLink,
  inputClass,
  EditorDraftStatus,
} from "./Fields";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
import { CompetitionConfirmation } from "./CompetitionLayout";
export default function Judges({
  snapshot: s,
  busy,
  act,
}: {
  snapshot: CompetitionSnapshot;
  busy: boolean;
  act: (f: () => Promise<unknown>) => Promise<void>;
}) {
  const adapter = useData();
  const repo = adapter.competitions;
  const recovery = usePrivateEditorDraft(`competition-judge-${s.program.id}`, {
    name: "",
    email: "",
    virtual: "true",
    live: "false",
    conflicts: "[]",
  });
  const draft = recovery.draft;
  const name = draft.name ?? "",
    email = draft.email ?? "",
    virtual = draft.virtual === "true",
    live = draft.live === "true";
  let conflicts: string[] = [];
  try {
    conflicts = JSON.parse(draft.conflicts ?? "[]");
  } catch {
    /* Invalid device draft is retained for review. */
  }
  const setName = (name: string) => recovery.setDraft({ ...draft, name });
  const setEmail = (email: string) => recovery.setDraft({ ...draft, email });
  const setVirtual = (v: boolean) =>
    recovery.setDraft({ ...draft, virtual: String(v) });
  const setLive = (v: boolean) =>
    recovery.setDraft({ ...draft, live: String(v) });
  const setConflicts = (v: string[]) =>
    recovery.setDraft({ ...draft, conflicts: JSON.stringify(v) });
  const [link, setLink] = useState("");
  const [revoke, setRevoke] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [entry, setEntry] = useState("");
  const [judge, setJudge] = useState("");
  const [round, setRound] = useState<CompetitionRound>("virtual");
  return (
    <div className="comp-judges-layout">
      {adapter.kind === "postgres" && (
        <JudgeRequests
          snapshot={s}
          busy={busy}
          choose={(request) => {
            if (
              (name || email || conflicts.length) &&
              !window.confirm(
                "Replace the judge details in the invitation form with this request?",
              )
            )
              return;
            recovery.setDraft({
              name: request.name,
              email: request.email,
              virtual: "true",
              live: "false",
              conflicts: "[]",
            });
            setLink("");
            document
              .getElementById("judge-invite-fields")
              ?.scrollIntoView({ block: "center" });
          }}
        />
      )}
      <Panel>
        <PanelHeader
          title="Invite a judge"
          description="Create a private link and an invitation draft. Review and send it in Messages."
        />
        <div id="judge-invite-fields" className="space-y-4 p-5">
          <EditorDraftStatus
            state={recovery.state}
            recovery={recovery.recovery}
          />
          <Field label="Judge name" value={name} onChange={setName} />
          <Field
            label="Judge email"
            type="email"
            value={email}
            onChange={setEmail}
          />
          <Toggle
            label="Virtual judging"
            checked={virtual}
            onChange={setVirtual}
          />
          <Toggle label="Live judging" checked={live} onChange={setLive} />
          <details>
            <summary className="cursor-pointer text-sm font-semibold">
              Declare conflicts of interest
            </summary>
            <div className="mt-3 space-y-2">
              {s.entrySummaries.map((e) => (
                <Toggle
                  key={e.id}
                  label={e.document.venture || e.document.name}
                  checked={conflicts.includes(e.id)}
                  onChange={(on) =>
                    setConflicts(
                      on
                        ? [...conflicts, e.id]
                        : conflicts.filter((x) => x !== e.id),
                    )
                  }
                />
              ))}
            </div>
          </details>
          <Button
            disabled={
              busy || !name.trim() || !email.trim() || (!virtual && !live)
            }
            onClick={() =>
              void act(async () => {
                const result = await repo.addJudge(s.program.id, {
                  name,
                  email,
                  rounds: [
                    ...(virtual ? ["virtual" as const] : []),
                    ...(live ? ["live" as const] : []),
                  ],
                  conflicts,
                });
                setLink(location.origin + result.path);
                recovery.setDraft({ ...draft, name: "", email: "" });
              })
            }
          >
            Approve and create judge link
          </Button>
          {link ? (
            <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/10 p-4">
              <p className="text-sm font-semibold">
                Your private judge link is ready.
              </p>
              <details>
                <summary className="cursor-pointer text-xs">
                  View the link address
                </summary>
                <p className="mt-2 break-all text-xs">{link}</p>
              </details>
              <Button
                variant="outline"
                onClick={() =>
                  void act(() => navigator.clipboard.writeText(link))
                }
              >
                <Copy className="mr-2 size-4" />
                Copy private judge link
              </Button>
              <ExternalLink href={link}>Open judge view</ExternalLink>
            </div>
          ) : null}
        </div>
      </Panel>
      <Panel>
        <PanelHeader
          title="Assign a pitch"
          description="Only submitted pitches can be assigned. Live assignments require an approved finalist."
        />
        <div className="space-y-4 p-5">
          <label className="block space-y-2 text-sm font-semibold">
            Round
            <select
              className={inputClass}
              value={round}
              onChange={(e) => setRound(e.target.value as CompetitionRound)}
            >
              <option value="virtual">Virtual</option>
              <option value="live">Live</option>
            </select>
          </label>
          <label className="block space-y-2 text-sm font-semibold">
            Pitch
            <select
              className={inputClass}
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
            >
              <option value="">Choose a pitch</option>
              {s.entrySummaries
                .filter(
                  (e) =>
                    e.submittedAt &&
                    (round === "virtual" ||
                      ["finalist", "winner"].includes(e.decision)),
                )
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.document.venture}
                  </option>
                ))}
            </select>
          </label>
          <label className="block space-y-2 text-sm font-semibold">
            Judge
            <select
              className={inputClass}
              value={judge}
              onChange={(e) => setJudge(e.target.value)}
            >
              <option value="">Choose a judge</option>
              {s.judges
                .filter(
                  (j) =>
                    j.active &&
                    j.rounds.includes(round) &&
                    !j.conflicts.includes(entry),
                )
                .map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.name}
                  </option>
                ))}
            </select>
          </label>
          <Button
            disabled={busy || !entry || !judge}
            onClick={() =>
              void act(() => repo.assign(s.program.id, entry, judge, round))
            }
          >
            Assign pitch
          </Button>
        </div>
      </Panel>
      <Panel className="lg:col-span-2">
        <PanelHeader
          title="Judge team"
          description="Review progress updates automatically. Revoking a judge disables their private link."
        />
        <div className="divide-y divide-hairline">
          {!s.judges.length ? (
            <p className="p-5 text-sm text-muted-foreground">
              Add your first judge above.
            </p>
          ) : (
            s.judges.map((j) => {
              const r = s.reviews.filter((r) => r.judgeId === j.id);
              return (
                <div
                  key={j.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-5"
                >
                  <div>
                    <p className="font-semibold">
                      {j.name} {!j.active ? "(access revoked)" : ""}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {j.email} · {j.rounds.join(" / ")} ·{" "}
                      {r.filter((r) => r.submittedAt).length}/{r.length}{" "}
                      complete
                    </p>
                    {j.survey ? (
                      <p className="mt-2 text-sm">Judge feedback: {j.survey}</p>
                    ) : null}
                  </div>
                  {j.active ? (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setRevoke({ id: j.id, name: j.name })}
                    >
                      Revoke access
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const grant = await repo.addJudge(s.program.id, {
                            name: j.name,
                            email: j.email,
                            rounds: j.rounds,
                            conflicts: j.conflicts,
                          });
                          setLink(location.origin + grant.path);
                        })
                      }
                    >
                      Create replacement link
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </Panel>
      <CompetitionConfirmation
        open={!!revoke}
        onClose={() => setRevoke(null)}
        title={
          revoke ? `Revoke ${revoke.name}'s access?` : "Revoke judge access?"
        }
        description="Their private judging link will stop working. Submitted reviews stay on record. You can create a replacement link later."
        action="Revoke judge access"
        onConfirm={() => {
          if (revoke) void act(() => repo.revokeJudge(s.program.id, revoke.id));
        }}
      />
    </div>
  );
}

function JudgeRequests({
  snapshot,
  busy,
  choose,
}: {
  snapshot: CompetitionSnapshot;
  busy: boolean;
  choose: (request: JudgeRequest) => void;
}) {
  const { getToken } = useAuth();
  const { cacheScope } = useData();
  const id = snapshot.program.id;
  const requests = useQuery({
    queryKey: ["judge-requests", cacheScope, id],
    queryFn: () =>
      createClient({ getToken: () => getToken(), cacheScope }).get<
        JudgeRequest[]
      >("/competitions/" + id + "/judge-requests"),
    refetchInterval: 15000,
  });
  const pending = requests.data?.filter(
    (r) => !snapshot.judges.some((j) => j.email.toLowerCase() === r.email),
  );
  if (requests.isError)
    return (
      <div className="lg:col-span-2" role="alert">
        Could not load judge requests.{" "}
        <button onClick={() => void requests.refetch()}>Retry</button>
      </div>
    );
  if (!pending?.length) return null;
  return (
    <Panel className="lg:col-span-2">
      <PanelHeader
        title="Judge requests"
        description="Review each profile, select the rounds and check conflicts before granting access."
      />
      {pending.map((r) => (
        <div
          key={r.email}
          className="flex flex-wrap items-center justify-between gap-3 border-t p-5"
        >
          <div className="min-w-0 max-w-2xl space-y-1 break-words text-sm">
            <strong>
              {r.name} · {r.organization}
            </strong>
            <p>{r.email}</p>
            <p>{r.focus}</p>
            <p className="text-muted-foreground">{r.bio}</p>
          </div>
          <Button disabled={busy} variant="outline" onClick={() => choose(r)}>
            Review request
          </Button>
        </div>
      ))}
    </Panel>
  );
}
