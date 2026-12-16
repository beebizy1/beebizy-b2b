import { useState } from "react";
import { SignIn, SignUp, useAuth, useClerk } from "@clerk/react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Gavel,
  Rocket,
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
import { CompetitionFrame, Journey } from "./CompetitionLayout";
import { FounderCompetition } from "./FounderCompetition";
import { JudgeCompetition } from "./JudgeCompetition";
import { DraftBar, Field } from "./Fields";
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
  const isLogin =
    new URLSearchParams(location.search).has("signin") || !!workId;
  const program = useQuery({
    queryKey: ["pitch-profile-program", token],
    queryFn: () => adapter.competitions.publicProgram(token!),
    enabled: !!token,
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
  if (token && program.isError)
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
  const Icon = judge ? Gavel : Rocket;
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
    <CompetitionFrame
      role={judge ? "Judge" : "Startup"}
      organization="BuzzPitch"
    >
      <div className="grid items-start gap-8 md:grid-cols-[minmax(0,1fr)_minmax(390px,1.15fr)] md:gap-14 md:pt-8">
        <div className="min-w-0">
          <div className="mb-6 inline-flex rounded-2xl bg-primary p-3 text-primary-foreground">
            <Icon size={27} />
          </div>
          {program.data && (
            <p className="comp-eyebrow mb-3">{program.data.config.title}</p>
          )}
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            {judge ? "Judge profile" : "Startup profile"}
          </h1>
          <p className="mt-4 max-w-md text-base leading-7 text-muted-foreground">
            {judge
              ? "Introduce your expertise. Once the organizer approves you, your assigned pitches and scorecards appear here."
              : "Save your venture details once. Come back here to finish applications, submit your pitch and see released feedback."}
          </p>
          <Journey
            stages={
              judge
                ? ["Account", "Profile", "Reviews"]
                : ["Account", "Profile", "Applications"]
            }
            current={!user ? 0 : home.data?.profile.saved ? 2 : 1}
          />
          {user && (
            <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
              <span className="break-all">
                {home.data?.email ?? user.email}
              </span>
              {signOutButton}
            </div>
          )}
        </div>
        <div className="min-w-0">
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
          ) : home.isError ? (
            <ErrorNotice
              error={home.error}
              onRetry={() => void home.refetch()}
            />
          ) : home.data ? (
            <AccountDetails
              key={user.uid + role}
              role={role}
              home={home.data}
              client={client}
              competition={program.data}
              refresh={async () => {
                await home.refetch();
              }}
            />
          ) : (
            <LoadingRows />
          )}
        </div>
      </div>
    </CompetitionFrame>
  );
}

function AccountDetails({
  home,
  role,
  client,
  competition,
  refresh,
}: {
  home: ProfileHome;
  role: ProfileRole;
  client: ReturnType<typeof createClient>;
  competition?: PublicCompetition;
  refresh: () => Promise<void>;
}) {
  const adapter = useData();
  const [editing, setEditing] = useState(!home.profile.saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
  const current = home.activity.find((a) => a.programId === competition?.id);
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
        <form
          className={panel}
          onSubmit={(event) => {
            event.preventDefault();
            void action(async () => {
              completeProfile.parse(edit.current().document);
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
            });
          }}
        >
          <fieldset disabled={busy} className="space-y-5">
            <h2 className="text-xl font-bold">
              {judge ? "Your experience" : "Your venture"}
            </h2>
            {fields.map(([key, label]) => (
              <Field
                key={key}
                label={label}
                value={d[key]}
                multiline={key === "bio"}
                onChange={(value) => edit.setDocument({ ...d, [key]: value })}
              />
            ))}
            <DraftBar
              {...edit}
              record={home.profile}
              history={home.profile.history}
              restore={edit.setDocument}
            />
            <Button
              className="w-full"
              disabled={
                busy ||
                edit.state.status === "saving" ||
                edit.state.status === "conflict"
              }
            >
              {busy ? "Saving…" : saved ? "Save profile" : "Create profile"}{" "}
              <ArrowRight size={16} className="ml-2" />
            </Button>
          </fieldset>
        </form>
      ) : (
        <>
          <div className={panel + " space-y-3 break-words"}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-medium">
                <CheckCircle2 size={17} />
                Profile saved
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditing(true)}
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
              <h2 className="text-xl font-bold">{competition.config.title}</h2>
              <p className="text-sm leading-6">
                {judge
                  ? "Share this profile and your verified email with this competition’s organizers for review."
                  : competition.accepting
                    ? "We’ll use your name, verified email and startup name to start a draft. You can review everything before submitting."
                    : "Applications are currently closed."}
              </p>
              <Button
                disabled={busy || (!judge && !competition.accepting)}
                onClick={() =>
                  void action(async () => {
                    const result = await client.post<{ id: string | null }>(
                      path + "/join",
                      { token: competition.publicToken },
                    );
                    if (result.id) location.assign(path + "/work/" + result.id);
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
            </div>
          )}
          <div className={panel + " space-y-4"}>
            <h2 className="text-xl font-bold">
              {judge ? "My judging" : "My applications"}
            </h2>
            {home.activity.map((a) => (
              <a
                key={a.id}
                className="flex items-center justify-between gap-4 border-t py-4"
                href={path + "/work/" + a.id}
              >
                <span>
                  <strong>{a.title}</strong>
                  <span className="mt-1 block text-sm text-muted-foreground">
                    {a.status}
                  </span>
                </span>
                <ArrowRight size={20} />
              </a>
            ))}
            {requests.map((r) => (
              <div key={r.programId} className="space-y-1 border-t pt-4">
                <strong>{r.title}</strong>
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
            {!home.activity.length && !requests.length && (
              <p className="text-sm text-muted-foreground">
                {competition
                  ? "Your workspace will appear here when available."
                  : "Open a competition link from the organizer with this account to get started."}
              </p>
            )}
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              Refresh
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
