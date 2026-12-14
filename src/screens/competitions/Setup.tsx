import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { COMMON_TIME_ZONES, formatInZone } from "@/lib/datetime";
import { Panel, PanelHeader } from "@/components/primitives";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import {
  competitionConfigRecoverySchema,
  competitionConfigSchema,
  competitionMaterialsSchema,
  criterionSchema,
  competitionErrorMessage,
  competitionMilestones,
  scuTrackQuestion,
  scuTracks,
  type CompetitionConfig,
  type CompetitionSnapshot,
} from "@/data/competitions";
import { Field, Toggle, DraftBar, ExternalLink, inputClass } from "./Fields";
import { dateInput, dateValue } from "./helpers";
import { Button } from "@/components/ui/button";
import { useData } from "@/data/provider";
export type SetupTab =
  "Basics" | "Schedule" | "Rubrics" | "Instructions" | "Questions";
export default function Setup({
  snapshot,
  refetch,
  initialTab = "Basics",
}: {
  snapshot: CompetitionSnapshot;
  refetch: () => void;
  initialTab?: SetupTab;
}) {
  const adapter = useData(),
    p = snapshot.program;
  const [tab, setTab] = useState<string>(initialTab);
  const [materialsError, setMaterialsError] = useState("");
  const [copied, setCopied] = useState(false);
  const [publicationBusy, setPublicationBusy] = useState(false);
  const [publicationError, setPublicationError] = useState("");
  const edit = useCompetitionDraft<CompetitionConfig>(
    `beebizy:competition:${adapter.cacheScope}:${p.id}`,
    { document: p.config, revision: p.revision },
    async (revision, config) => {
      const saved = await adapter.competitions.save(p.id, revision, config);
      refetch();
      return { document: saved.config, revision: saved.revision };
    },
    (value) => competitionConfigRecoverySchema.parse(value),
    adapter.kind === "memory",
  );
  const c = edit.document;
  function set<K extends keyof CompetitionConfig>(
    key: K,
    value: CompetitionConfig[K],
  ) {
    edit.setDocument({ ...c, [key]: value });
  }
  return (
    <div className="space-y-5">
      <fieldset
        disabled={publicationBusy}
        className="m-0 min-w-0 space-y-5 border-0 p-0"
        aria-label="Competition settings"
      >
        <DraftBar
          {...edit}
          record={{ document: p.config, revision: p.revision }}
          history={p.history}
          restore={(doc) =>
            edit.setDocument({
              ...doc,
              published: edit.current().document.published,
            })
          }
        />
        <Panel>
          <PanelHeader
            title={
              tab === "Basics"
                ? "Competition details"
                : tab === "Schedule"
                  ? "Set the rhythm"
                  : tab === "Questions"
                    ? "What should founders share?"
                    : tab === "Rubrics"
                      ? "Define a fair scorecard"
                      : "Guide every participant"
            }
            description={
              tab === "Basics"
                ? "Give your competition a name, a home and a clear introduction."
                : tab === "Schedule"
                  ? "Choose when applications and judging are open. You can plan before dates are confirmed."
                  : tab === "Questions"
                    ? "Ask only what your team needs to understand each venture."
                    : tab === "Rubrics"
                      ? "Set the criteria and weights before judging begins. Starting criteria are editable examples."
                      : "Write the instructions and next steps that founders and judges will see."
            }
          />
          <div className="comp-settings-tabs">
            {["Basics", "Schedule", "Questions", "Rubrics", "Instructions"].map(
              (t) => (
                <Button
                  key={t}
                  size="sm"
                  variant="ghost"
                  aria-current={t === tab ? "page" : undefined}
                  onClick={() => setTab(t)}
                >
                  {t}
                </Button>
              ),
            )}
          </div>
          <div className="space-y-5 p-5">
            {tab === "Basics" ? (
              <>
                {p.revision === 1 &&
                  !c.published &&
                  !snapshot.entrySummaries.length && (
                    <label className="block space-y-2 text-sm font-semibold">
                      Import questions and scorecards
                      <span className="block font-normal text-muted-foreground">
                        Choose a competition materials JSON file to replace the
                        starter questions and rubrics in this new draft.
                      </span>
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={async (event) => {
                          const file = event.currentTarget.files?.[0];
                          if (!file) return;
                          try {
                            if (file.size > 500000)
                              throw new Error(
                                "Choose a file smaller than 500 KB.",
                              );
                            const materials = competitionMaterialsSchema.parse(
                              JSON.parse(await file.text()),
                            );
                            const merged = competitionConfigSchema.parse({
                              ...edit.current().document,
                              ...materials,
                            });
                            edit.setDocument(merged);
                            setMaterialsError("");
                            setTab(merged.season ? "Schedule" : "Rubrics");
                          } catch (error) {
                            setMaterialsError(competitionErrorMessage(error));
                          }
                        }}
                      />
                      {materialsError && (
                        <span className="block text-destructive" role="alert">
                          {materialsError}
                        </span>
                      )}
                    </label>
                  )}
                <Field
                  label="Competition name"
                  value={c.title}
                  onChange={(v) => set("title", v)}
                />
                <Field
                  label="Organization name"
                  value={c.organization}
                  onChange={(v) => set("organization", v)}
                />
                <Field
                  label="About this competition"
                  value={c.description}
                  multiline
                  onChange={(v) => set("description", v)}
                />
                <label className="block space-y-2 text-sm font-semibold">
                  Event time zone
                  <select
                    className={inputClass}
                    value={c.timeZone}
                    onChange={(e) => set("timeZone", e.target.value)}
                  >
                    {!COMMON_TIME_ZONES.some((z) => z === c.timeZone) ? (
                      <option value={c.timeZone}>{c.timeZone}</option>
                    ) : null}
                    {COMMON_TIME_ZONES.map((zone) => (
                      <option key={zone} value={zone}>
                        {zone
                          .replaceAll("_", " ")
                          .split("/")
                          .reverse()
                          .join(" · ")}
                      </option>
                    ))}
                  </select>
                  <span className="block text-xs font-normal leading-5 text-muted-foreground">
                    Choose the time zone your competition follows. All schedule
                    fields use this time zone.
                  </span>
                </label>
              </>
            ) : tab === "Schedule" ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Dates are optional while planning. Choose submission dates
                  before publishing. Review windows are enforced when a judge
                  saves or submits.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {(
                    [
                      ["opensAt", "Submissions open"],
                      ["closesAt", "Submissions close"],
                      ["virtualStartsAt", "Virtual judging starts"],
                      ["virtualEndsAt", "Virtual judging ends"],
                      ["liveStartsAt", "Live judging starts"],
                      ["liveEndsAt", "Live judging ends"],
                    ] as const
                  ).map(([key, label]) => (
                    <Field
                      key={key}
                      label={label}
                      type="datetime-local"
                      value={dateInput(c[key], c.timeZone)}
                      onChange={(v) => set(key, dateValue(v, c.timeZone))}
                    />
                  ))}
                </div>
                <Button
                  variant="outline"
                  disabled={!c.virtualStartsAt}
                  onClick={() =>
                    set(
                      "virtualEndsAt",
                      new Date(
                        Date.parse(c.virtualStartsAt) + 7 * 86400000,
                      ).toISOString(),
                    )
                  }
                >
                  Give virtual judges one week
                </Button>
                <div className="space-y-2 rounded-xl bg-muted/50 p-4">
                  {competitionMilestones(c).map((m) => (
                    <p
                      key={m.label}
                      className="flex flex-wrap justify-between gap-2 text-sm"
                    >
                      <span>{m.label}</span>
                      <strong>
                        {m.at
                          ? formatInZone(m.at, c.timeZone, "dayMonthYearTime")
                          : "Choose a date when ready"}
                      </strong>
                    </p>
                  ))}
                </div>
              </>
            ) : tab === "Questions" ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Questions lock after the first application so founders see a
                  consistent form.
                </p>
                {c.questions.map((q, i) =>
                  q.id === scuTrackQuestion ? (
                    <div key={q.id} className="space-y-1 rounded-xl border p-4">
                      <h3 className="font-semibold">{q.label}</h3>
                      <p className="text-sm">{scuTracks.join(" · ")}</p>
                    </div>
                  ) : (
                    <div
                      key={q.id}
                      className="space-y-3 rounded-xl border border-hairline p-4"
                    >
                      <Field
                        label={`Question ${i + 1}`}
                        value={q.label}
                        disabled={snapshot.entrySummaries.length > 0}
                        onChange={(v) =>
                          set(
                            "questions",
                            c.questions.map((x) =>
                              x.id === q.id ? { ...x, label: v } : x,
                            ),
                          )
                        }
                      />
                      <Toggle
                        label="Required answer"
                        checked={q.required}
                        disabled={snapshot.entrySummaries.length > 0}
                        onChange={(v) =>
                          set(
                            "questions",
                            c.questions.map((x) =>
                              x.id === q.id ? { ...x, required: v } : x,
                            ),
                          )
                        }
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={
                          snapshot.entrySummaries.length > 0 ||
                          c.questions.length === 1
                        }
                        onClick={() =>
                          set(
                            "questions",
                            c.questions.filter((x) => x.id !== q.id),
                          )
                        }
                      >
                        Remove question
                      </Button>
                    </div>
                  ),
                )}
                <Button
                  variant="outline"
                  disabled={snapshot.entrySummaries.length > 0}
                  onClick={() =>
                    set("questions", [
                      ...c.questions,
                      {
                        id: crypto.randomUUID(),
                        label: "New question",
                        required: false,
                      },
                    ])
                  }
                >
                  Add question
                </Button>
              </>
            ) : tab === "Rubrics" ? (
              <>
                {materialsError && <p role="alert">{materialsError}</p>}
                {(
                  [
                    "virtualRubric",
                    "liveRubric",
                    "highSchoolLiveRubric",
                  ] as const
                ).map((key) => {
                  const rubric = c[key];
                  if (!rubric) return null;
                  const round = key === "virtualRubric" ? "virtual" : "live";
                  const title =
                    key === "highSchoolLiveRubric"
                      ? "High-school live"
                      : key === "liveRubric" && c.highSchoolLiveRubric
                        ? "Non-high-school live"
                        : round;
                  const locked = snapshot.reviews.some(
                    (r) => r.round === round,
                  );
                  return (
                    <div key={key} className="space-y-4">
                      <h3 className="text-base font-bold capitalize">
                        {title} judging rubric {locked ? "(locked)" : ""}
                      </h3>
                      <p className="text-xs text-muted-foreground">
                        Judges score each item from{" "}
                        {rubric.some((r) => r.minimum === 0) ? "0" : "1"} to 5.
                        Weights determine its share of the total. Rubrics lock
                        when assignments start.
                      </p>
                      {!rubric.length && (
                        <label className="block space-y-2 text-sm font-semibold">
                          Import the {title.toLowerCase()} scorecard
                          <input
                            className="block"
                            disabled={locked}
                            type="file"
                            accept=".json,application/json"
                            onChange={async (event) => {
                              const file = event.currentTarget.files?.[0];
                              if (!file) return;
                              try {
                                if (file.size > 500000)
                                  throw new Error(
                                    "Choose a file smaller than 500 KB.",
                                  );
                                const criteria = criterionSchema
                                  .array()
                                  .min(1)
                                  .max(20)
                                  .parse(JSON.parse(await file.text()));
                                const next = competitionConfigSchema.parse({
                                  ...edit.current().document,
                                  [key]: criteria,
                                });
                                edit.setDocument(next);
                                setMaterialsError("");
                              } catch (error) {
                                setMaterialsError(
                                  competitionErrorMessage(error),
                                );
                              }
                            }}
                          />
                        </label>
                      )}
                      {rubric.some((r) => r.weight === 0) && (
                        <p role="status">
                          Enter the approved weights before scoring can begin.
                        </p>
                      )}
                      {rubric.map((r, i) => (
                        <div
                          key={r.id}
                          className="grid gap-3 rounded-xl border border-hairline p-4 sm:grid-cols-[1fr_100px]"
                        >
                          <Field
                            label={`Criterion ${i + 1}`}
                            value={r.label}
                            disabled={locked}
                            onChange={(v) =>
                              set(
                                key,
                                rubric.map((x) =>
                                  x.id === r.id ? { ...x, label: v } : x,
                                ),
                              )
                            }
                          />
                          <Field
                            label="Weight"
                            type="number"
                            value={String(r.weight)}
                            disabled={locked}
                            onChange={(v) =>
                              set(
                                key,
                                rubric.map((x) =>
                                  x.id === r.id
                                    ? { ...x, weight: Number(v) }
                                    : x,
                                ),
                              )
                            }
                          />
                          <div className="sm:col-span-2">
                            <Field
                              label="What judges should consider"
                              value={r.description}
                              disabled={locked}
                              onChange={(v) =>
                                set(
                                  key,
                                  rubric.map((x) =>
                                    x.id === r.id
                                      ? { ...x, description: v }
                                      : x,
                                  ),
                                )
                              }
                            />
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={locked || rubric.length === 1}
                            onClick={() =>
                              set(
                                key,
                                rubric.filter((x) => x.id !== r.id),
                              )
                            }
                          >
                            Remove criterion
                          </Button>
                        </div>
                      ))}
                      <Button
                        variant="outline"
                        disabled={locked}
                        onClick={() =>
                          set(key, [
                            ...rubric,
                            {
                              id: crypto.randomUUID(),
                              label: "New criterion",
                              description: "",
                              weight: c.highSchoolLiveRubric ? 0 : 25,
                            },
                          ])
                        }
                      >
                        Add criterion
                      </Button>
                    </div>
                  );
                })}
              </>
            ) : (
              <>
                <Field
                  label="Founder submission instructions"
                  value={c.founderInstructions}
                  multiline
                  onChange={(v) => set("founderInstructions", v)}
                />
                <Field
                  label="Virtual and live judge instructions"
                  value={c.judgeInstructions}
                  multiline
                  onChange={(v) => set("judgeInstructions", v)}
                />
                <Field
                  label="Live competition agenda / welcome packet"
                  value={c.liveAgenda}
                  multiline
                  onChange={(v) => set("liveAgenda", v)}
                />
                <Field
                  label="Submission confirmation and next steps"
                  value={c.confirmationMessage}
                  multiline
                  onChange={(v) => set("confirmationMessage", v)}
                />
                <Toggle
                  label="Email this confirmation when a founder submits. Uses your configured Beebizy email sender."
                  checked={c.confirmationsEnabled}
                  onChange={(v) => set("confirmationsEnabled", v)}
                />
                <Field
                  label="Shared finalist slideshow link"
                  value={c.sharedSlidesUrl}
                  onChange={(v) => set("sharedSlidesUrl", v)}
                  help="Use a shared presentation link with the permissions you want finalists to have."
                />
                <Field
                  label="Secure award-payment form link"
                  value={c.paymentFormUrl}
                  onChange={(v) => set("paymentFormUrl", v)}
                  help="Use your organization's secure finance form. Do not collect bank or tax details in an application."
                />
              </>
            )}
          </div>
        </Panel>
      </fieldset>
      <Panel>
        <PanelHeader
          title="Share the application portal"
          description="Publishing is your approval to make this form available during its submission window."
        />
        <div className="space-y-4 p-5">
          {publicationError ? (
            <p role="alert" className="text-sm text-destructive">
              {publicationError}
            </p>
          ) : null}
          <p className="text-sm">
            {p.config.published
              ? "Published. Opening and closing dates control when applications are accepted."
              : "Your portal is private until you publish it."}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={publicationBusy || edit.state.status === "saving"}
              onClick={async () => {
                setPublicationBusy(true);
                setPublicationError("");
                try {
                  if (!(await edit.flush()))
                    throw new Error(
                      "Resolve the draft save message before publishing or unpublishing.",
                    );
                  const current = edit.current();
                  const config = competitionConfigSchema.parse({
                    ...current.document,
                    published: !p.config.published,
                  });
                  const saved = await adapter.competitions.save(
                    p.id,
                    current.revision,
                    config,
                  );
                  edit.loadSaved({
                    document: saved.config,
                    revision: saved.revision,
                  });
                  refetch();
                } catch (error) {
                  setPublicationError(competitionErrorMessage(error));
                } finally {
                  setPublicationBusy(false);
                }
              }}
            >
              {publicationBusy
                ? "Updating portal…"
                : p.config.published
                  ? "Unpublish portal"
                  : "Publish application portal"}
            </Button>
            <Button
              variant="outline"
              disabled={!p.config.published}
              onClick={async () => {
                await navigator.clipboard.writeText(
                  `${location.origin}/pitch/${p.publicToken}`,
                );
                setCopied(true);
              }}
            >
              {copied ? (
                <Check className="mr-2 size-4" />
              ) : (
                <Copy className="mr-2 size-4" />
              )}
              {copied ? "Link copied" : "Copy application link"}
            </Button>
            <ExternalLink
              href={p.config.published ? `/pitch/${p.publicToken}` : ""}
            >
              Open application portal
            </ExternalLink>
          </div>
        </div>
      </Panel>
    </div>
  );
}
