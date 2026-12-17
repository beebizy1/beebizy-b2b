import { useState } from "react";
import {
  applicationRefresh,
  applicationTiming,
} from "@/data/applicationWindow";
import { SignIn, SignUp, useAuth, useClerk } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ArrowUpRight,
  RefreshCw,
  Clock3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice, LoadingRows } from "@/components/primitives";
import { useSession } from "@/app/session";
import { clerkAppearance } from "@/app/clerkAppearance";
import { useData } from "@/data/provider";
import { createClient } from "@/data/http/adapter";
import {
  profileDocument,
  completeProfile,
  profilePath,
  profileRole,
  type ProfileRole,
  type ProfileHome,
  type ProfileRecord,
  type Profile,
} from "@/data/pitchProfiles";
import {
  competitionErrorMessage,
  type PublicCompetition,
} from "@/data/competitions";
import { useCompetitionDraft } from "@/hooks/useCompetitionDraft";
import { CompetitionFrame } from "./CompetitionLayout";
import { FounderCompetition } from "./FounderCompetition";
import { JudgeCompetition } from "./JudgeCompetition";
import { PitchGuide, InviteEntry } from "./PitchGuide";
import "./pitchAccount.css";
import { DraftBar } from "./Fields";
import "@/pages/login.css";

type Props = { role: ProfileRole; token?: string; workId?: string };
const panel = "rounded-2xl border border-hairline bg-card p-5 sm:p-8";

export default function PitchAccount({
  role,
  token,
  workId,
}: {
  role: string;
  token?: string;
  workId?: string;
}) {
  const { status } = useSession();
  const parsed = profileRole.safeParse(role);
  if (
    !parsed.success ||
    (token && !/^[a-f0-9]{64}$/.test(token)) ||
    (workId && !/^[a-f0-9-]{36}$/.test(workId))
  )
    return (
      <CompetitionFrame>
        <h1>Check your BuzzPitch link</h1>
      </CompetitionFrame>
    );
  if (status === "loading") return <LoadingRows />;
  if (status === "demo")
    return (
      <CompetitionFrame>
        <h1>Open BuzzPitch outside demo mode to create a profile.</h1>
        <a href="/login">Go to sign in</a>
      </CompetitionFrame>
    );
  return (
    <AccountPage
      key={role + token + workId}
      role={parsed.data}
      token={token}
      workId={workId}
    />
  );
}

function AccountPage({ role, token, workId }: Props) {
  const { user } = useSession();
  const { getToken } = useAuth();
  const { signOut } = useClerk();
  const adapter = useData();
  const signup = profilePath(role, token) + (workId ? "/work/" + workId : "");
  const signin = signup + "?signin=1";
  const judge = role === "judge";
  const [editing, setEditing] = useState(false);
  const isLogin =
    new URLSearchParams(location.search).has("signin") || !!workId;
  const program = useQuery({
    queryKey: ["pitch-profile-program", token],
    queryFn: () => adapter.competitions.publicProgram(token!),
    enabled: !!token,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) =>
      judge
        ? false
        : state.error && state.data
          ? 30000
          : applicationRefresh(state.data, state.dataUpdatedAt),
    retry: false,
  });
  const client = createClient({
    getToken: () => getToken(),
    cacheScope: adapter.cacheScope,
  });
  const path = "/buzzpitch/" + role;
  const home = useQuery({
    queryKey: ["pitch-account", user?.uid, role, program.data?.id],
    queryFn: () => client.get<ProfileHome>(path),
    enabled: !!user && !workId && (!token || !!program.data),
    retry: false,
    refetchInterval: 30000,
  });
  if (token && program.isLoading) return <LoadingRows />;
  if (token && program.isError && !program.data)
    return (
      <CompetitionFrame>
        <ErrorNotice
          error={program.error}
          onRetry={() => void program.refetch()}
        />
      </CompetitionFrame>
    );
  const signOutButton = (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void signOut({ redirectUrl: profilePath(role, token) })}
    >
      Sign out
    </Button>
  );
  if (user && workId)
    return (
      <>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-5 py-3">
          <a
            className="flex items-center gap-2 text-sm font-semibold"
            href={profilePath(role)}
          >
            <ArrowLeft size={16} />
            My BuzzPitch profile
          </a>
          {signOutButton}
        </div>
        {judge ? (
          <JudgeCompetition id={workId} account />
        ) : (
          <FounderCompetition id={workId} account />
        )}
      </>
    );
  const step = !user ? 0 : home.data?.profile.saved && !editing ? 2 : 1;
  const alternate = profilePath(judge ? "startup" : "judge", token);
  const mode = isLogin ? "?signin=1" : "";
  const appearance = {
    ...clerkAppearance,
    elements: {
      ...clerkAppearance.elements,
      headerSubtitle: "hidden",
      footerActionLink: "!text-foreground !underline font-bold",
      rootBox: "max-w-full",
      cardBox: "max-w-full",
    },
  };
  return (
    <div className="competition-experience bp-page">
      <header className="bp-header">
        <div className="bp-brand">
          <img
            src="/beebizy-logo.png?v=20261212"
            width="38"
            height="38"
            alt="Beebizy"
          />
          BuzzPitch
        </div>
        {!user ? (
          <>
            {!workId && (
              <nav aria-label="Choose your role">
                {(["startup", "judge"] as const).map((r) => (
                  <a
                    key={r}
                    aria-current={r === role ? "page" : undefined}
                    href={(r === role ? signup : alternate) + mode}
                  >
                    {r === "judge" ? "Judge" : "Startup"}
                  </a>
                ))}
              </nav>
            )}
            {!workId && (
              <a className="bp-auth-link" href={isLogin ? signup : signin}>
                {isLogin ? "Sign up" : "Sign in"} <ArrowUpRight size={16} />
              </a>
            )}
          </>
        ) : (
          <div className="bp-user">
            <span>{home.data?.email ?? user.email}</span>
            {signOutButton}
          </div>
        )}
      </header>
      <main className="bp-main" data-step={step} id="competition-main">
        <PitchGuide
          key={step}
          step={step}
          judge={judge}
          login={isLogin}
          program={program.data}
        />
        <div className="bp-content">
          {!user ? (
            <div className="beebizy-sign-in flex justify-center">
              {isLogin ? (
                <SignIn
                  routing="hash"
                  appearance={appearance}
                  signUpUrl={profilePath(role, token)}
                  forceRedirectUrl={signup}
                  signUpForceRedirectUrl={profilePath(role, token)}
                />
              ) : (
                <SignUp
                  routing="hash"
                  appearance={appearance}
                  signInUrl={signin}
                  forceRedirectUrl={signup}
                  signInForceRedirectUrl={signup}
                />
              )}
            </div>
          ) : home.isError && !home.data ? (
            <ErrorNotice
              error={home.error}
              onRetry={() => void home.refetch()}
            />
          ) : home.data ? (
            <AccountDetails
              key={user.uid + role}
              role={role}
              home={home.data}
              editing={editing}
              setEditing={setEditing}
              client={client}
              competition={program.data}
              refresh={async () => {
                await Promise.all([home.refetch(), token && program.refetch()]);
              }}
            />
          ) : (
            <LoadingRows />
          )}
        </div>
      </main>
      <footer className="bp-footer">
        <span>BuzzPitch by Beebizy</span>
        <span>Keep your private links and verification codes safe.</span>
      </footer>
    </div>
  );
}

function AccountDetails({
  home,
  role,
  client,
  competition,
  refresh,
  editing,
  setEditing,
}: {
  editing: boolean;
  setEditing: (value: boolean) => void;
  home: ProfileHome;
  role: ProfileRole;
  client: ReturnType<typeof createClient>;
  competition?: PublicCompetition;
  refresh: () => Promise<void>;
}) {
  const adapter = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const path = "/buzzpitch/" + role;
  const judge = role === "judge";
  const edit = useCompetitionDraft<Profile>(
    `beebizy:buzzpitch:${adapter.cacheScope}:${role}`,
    { revision: home.profile.revision, document: home.profile.document },
    async (revision, document) =>
      client.put<ProfileRecord>(path, { revision, document, confirm: false }),
    (value) => profileDocument.parse(value),
    false,
    true,
  );
  const d = edit.document;
  const saved = home.profile.saved;
  const filled = [d.name, d.organization, d.focus].filter((value) =>
    value.trim(),
  ).length;
  const prompts = judge
    ? [
        "Alex Lee",
        "Company or university",
        "Fundraising, go-to-market strategy",
        "Share your experience with the organizer…",
      ]
    : [
        "Alex Lee",
        "Your company’s name",
        "Education technology",
        "Who do you help and what problem do you solve?",
      ];
  const current = home.activity.find((a) => a.programId === competition?.id);
  const timing =
    competition && !judge ? applicationTiming(competition) : undefined;
  const requests = home.requests ?? [];
  const requested = requests.some((r) => r.programId === competition?.id);
  async function action(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(competitionErrorMessage(e));
      await refresh();
    } finally {
      setBusy(false);
    }
  }
  const fields: [keyof Profile, string][] = [
    ["name", "Full name"],
    ["organization", judge ? "Organization or affiliation" : "Startup name"],
    ["focus", judge ? "Areas of expertise" : "Industry or focus"],
    [
      "bio",
      judge
        ? "Professional background (optional)"
        : "What does your startup do? (optional)",
    ],
  ];
  return (
    <div className="space-y-5">
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {editing || !saved ? (
        <div className={panel}>
          <form
            id="bp-profile"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (
                busy ||
                edit.state.status === "saving" ||
                edit.state.status === "conflict"
              )
                return;
              const validation = completeProfile.safeParse(
                edit.current().document,
              );
              if (!validation.success) {
                setShowErrors(true);
                document
                  .getElementById(
                    "bp-" + String(validation.error.issues[0].path[0]),
                  )
                  ?.focus();
                return;
              }
              void action(async () => {
                if (!(await edit.flush()))
                  throw new Error(
                    "Wait for your draft to finish saving and try again.",
                  );
                const { document, revision } = edit.current();
                const result = await client.put<ProfileRecord>(path, {
                  document,
                  revision,
                  confirm: true,
                });
                edit.loadSaved({
                  revision: result.revision,
                  document: result.document,
                });
                await refresh();
                setEditing(false);
                setShowErrors(false);
              });
            }}
          >
            <fieldset disabled={busy} className="space-y-5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xl font-bold">
                    {judge ? "Your experience" : "Your venture"}
                  </h2>
                  <span className="text-xs font-semibold" role="status">
                    {filled} of 3 complete
                  </span>
                </div>
                <div className="bp-meter">
                  <span style={{ width: (filled / 3) * 100 + "%" }} />
                </div>
              </div>
              {fields.map(([key, label], i) => {
                const invalid = showErrors && key !== "bio" && !d[key].trim();
                const props = {
                  value: d[key],
                  id: "bp-" + key,
                  placeholder: prompts[i],
                  maxLength: profileDocument.shape[key].maxLength ?? undefined,
                  required: key !== "bio",
                  "aria-invalid": invalid,
                  "aria-describedby": invalid ? "bp-error-" + key : undefined,
                  onChange: (
                    event: React.ChangeEvent<
                      HTMLInputElement | HTMLTextAreaElement
                    >,
                  ) =>
                    edit.setDocument({
                      ...edit.current().document,
                      [key]: event.target.value,
                    }),
                };
                return (
                  <div className="bp-field" key={key}>
                    <label htmlFor={props.id}>{label}</label>
                    {key === "bio" ? (
                      <textarea {...props} rows={3} />
                    ) : (
                      <input
                        {...props}
                        autoComplete={
                          key === "name"
                            ? "name"
                            : key === "organization"
                              ? "organization"
                              : "off"
                        }
                      />
                    )}
                    {invalid && (
                      <p role="alert" id={"bp-error-" + key}>
                        Enter your {label.toLowerCase()}.
                      </p>
                    )}
                    {key === "bio" && (
                      <small>
                        {d.bio.length} / {props.maxLength}
                      </small>
                    )}
                  </div>
                );
              })}
            </fieldset>
          </form>
          <fieldset disabled={busy} className="mt-4 space-y-4">
            <DraftBar
              {...edit}
              record={home.profile}
              history={home.profile.history}
              restore={edit.setDocument}
            />
            <Button
              form="bp-profile"
              type="submit"
              className="w-full min-h-12"
              disabled={
                busy ||
                edit.state.status === "saving" ||
                edit.state.status === "conflict"
              }
            >
              {busy ? "Saving…" : saved ? "Save profile" : "Create profile"}{" "}
              <ArrowRight size={16} className="ml-2" />
            </Button>
            {saved && (
              <Button
                className="w-full"
                variant="ghost"
                type="button"
                onClick={() => setEditing(false)}
              >
                Back to saved profile
              </Button>
            )}
          </fieldset>
        </div>
      ) : (
        <>
          <div className={panel + " bp-confirmed space-y-3 break-words"}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-medium">
                <CheckCircle2 size={17} />
                Profile saved
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setShowErrors(false);
                  setEditing(true);
                }}
              >
                Edit profile
              </Button>
            </div>
            <h2 className="text-2xl font-bold">
              {judge ? saved.name : saved.organization}
            </h2>
            <p>
              {judge ? saved.organization : saved.name} · {saved.focus}
            </p>
            {saved.bio && (
              <p className="text-sm leading-6 text-muted-foreground">
                {saved.bio}
              </p>
            )}
            {JSON.stringify(d) !== JSON.stringify(saved) && (
              <p className="text-sm">
                You have unfinished edits. Choose Edit profile to resume.
              </p>
            )}
          </div>
          {competition && !current && !requested && (
            <div className={panel + " space-y-4"}>
              <h2 className="text-xl font-bold">
                {judge ? "Join the judging panel" : "Your application"}
              </h2>
              <p className="font-semibold">{competition.config.title}</p>
              <p role="status" className="text-sm leading-6">
                {judge ? (
                  "Share this profile and your verified email with this competition’s organizers for review."
                ) : competition.accepting ? (
                  "We’ll use your name, verified email and startup name to start a draft. You can review everything before submitting."
                ) : (
                  <>
                    {timing?.label}. {timing?.hint}
                  </>
                )}
              </p>
              {!judge && !competition.accepting ? (
                <Button
                  type="button"
                  className="w-full min-h-12"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void action(refresh)}
                >
                  <RefreshCw className={busy ? "animate-spin" : ""} /> Check
                  availability
                </Button>
              ) : (
                <Button
                  className="w-full min-h-12"
                  disabled={busy}
                  onClick={() =>
                    void action(async () => {
                      const result = await client.post<{ id: string | null }>(
                        path + "/join",
                        { token: competition.publicToken },
                      );
                      if (result.id)
                        location.assign(path + "/work/" + result.id);
                      else await refresh();
                    })
                  }
                >
                  {busy
                    ? "Please wait…"
                    : judge
                      ? "Request judge access"
                      : "Start application"}
                </Button>
              )}
            </div>
          )}
          {(home.activity.length > 0 || requests.length > 0) && (
            <div className={panel + " space-y-4"}>
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold">Competitions</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void action(refresh)}
                >
                  <RefreshCw className={busy ? "animate-spin" : ""} /> Refresh
                </Button>
              </div>
              {home.activity.map((a) => (
                <a
                  key={a.id}
                  className="bp-activity flex items-center justify-between gap-4 border-t py-4"
                  href={path + "/work/" + a.id}
                >
                  <span>
                    <strong>{a.title}</strong>
                    <span className="mt-1 block text-sm text-muted-foreground">
                      {a.status === "Application draft"
                        ? "Continue application"
                        : a.status === "Judge workspace"
                          ? "Open judge workspace"
                          : a.status}
                    </span>
                  </span>
                  <ArrowRight size={20} />
                </a>
              ))}
              {requests.map((r) => (
                <div key={r.programId} className="space-y-1 border-t pt-4">
                  <strong>{r.title}</strong>
                  {!r.revoked && (
                    <p className="flex items-center gap-2 text-sm">
                      <Clock3 size={15} /> Awaiting approval
                    </p>
                  )}
                  <p
                    role="status"
                    className="text-sm leading-6 text-muted-foreground"
                  >
                    {r.revoked
                      ? "Judge access ended. Contact the organizer if you need access again."
                      : "Your request is with the organizer. Once approved, you can open your judge workspace here."}
                  </p>
                </div>
              ))}
            </div>
          )}
          {!competition && (
            <div className={panel}>
              <InviteEntry role={role} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
