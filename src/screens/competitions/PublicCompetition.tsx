import { profilePath } from "@/data/pitchProfiles";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowRight, CalendarDays, LockKeyhole, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNotice, LoadingRows } from "@/components/primitives";
import { useData } from "@/data/provider";
import {
  applicationTiming,
  applicationRefresh,
} from "@/data/applicationWindow";
import { Field } from "./Fields";
import { CompetitionFrame, Journey } from "./CompetitionLayout";
export { FounderCompetition } from "./FounderCompetition";
export { JudgeCompetition } from "./JudgeCompetition";

export default function PublicCompetition({ token }: { token: string }) {
  const adapter = useData(),
    repo = adapter.competitions;
  const query = useQuery({
    queryKey: ["public-competition", adapter.cacheScope, token],
    queryFn: () => repo.publicProgram(token),
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) =>
      state.error && state.data
        ? 30000
        : applicationRefresh(state.data, state.dataUpdatedAt),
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
      <CompetitionFrame>
        <LoadingRows />
      </CompetitionFrame>
    );
  if (!query.data)
    return (
      <CompetitionFrame>
        <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
      </CompetitionFrame>
    );
  const p = query.data;
  const timing = applicationTiming(p);
  return (
    <CompetitionFrame
      organization={p.config.organization}
      role="Founder applications"
    >
      <div className="comp-landing-grid">
        <section className="comp-landing-story">
          <p className="comp-eyebrow">
            {p.config.organization || "Your next opportunity"}
          </p>
          <h1>{p.config.title}</h1>
          <p className="comp-landing-description">
            {p.config.description ||
              "Turn your idea into a pitch. Share your venture with the competition team and get thoughtful feedback from independent judges."}
          </p>
          <div className="comp-deadline" role="status">
            <CalendarDays size={17} />
            {timing.label}
          </div>
          <p className="comp-note mt-2">
            {p.config.timeZone.replaceAll("_", " ")}
          </p>
          <div className="comp-instructions">
            <h2>A clear path from idea to feedback</h2>
            <Journey stages={["Apply", "Judging", "Results"]} current={0} />
            <p>
              {p.config.founderInstructions ||
                "Tell us what you are building, share your pitch material, then review and submit. You can save your progress and return before the deadline."}
            </p>
          </div>
        </section>
        <section
          className="comp-landing-form"
          aria-label="Start your application"
        >
          {p.accepting ? (
            <>
              <FileText size={25} className="mb-5" aria-hidden="true" />
              <h2>Your pitch starts here</h2>
              {adapter.kind === "postgres" && (
                <Button asChild className="my-3 w-full">
                  <a href={profilePath("startup", token)}>
                    Continue with a startup profile
                  </a>
                </Button>
              )}
              <p>
                Start with your name and email as a guest. You can finish the
                application at your own pace before the deadline.
              </p>
              <form
                onSubmit={async (event) => {
                  event.preventDefault();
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
                    void query.refetch();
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
                <Field
                  label="Your name"
                  value={name}
                  onChange={(value) => {
                    setName(value);
                    localStorage.setItem(
                      `beebizy:pitch-start:${token}:name`,
                      value,
                    );
                  }}
                />
                <Field
                  label="Email address"
                  type="email"
                  value={email}
                  onChange={(value) => {
                    setEmail(value);
                    localStorage.setItem(
                      `beebizy:pitch-start:${token}:email`,
                      value,
                    );
                  }}
                />
                {error ? (
                  <p role="alert" className="text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
                <Button disabled={busy || !name.trim() || !email.trim()}>
                  {busy ? "Starting…" : "Start application"}
                  <ArrowRight size={16} className="ml-2" />
                </Button>
                <p className="comp-note flex items-start gap-2">
                  <LockKeyhole size={15} className="mt-1 shrink-0" />
                  No Studio account needed. Your next screen gives you a private
                  link to save and return.
                </p>
              </form>
            </>
          ) : (
            <>
              <CalendarDays size={28} className="mb-5" />
              <h2>
                {timing.phase === "upcoming"
                  ? "Get ready to apply"
                  : timing.phase === "ended"
                    ? "This round has ended"
                    : "Check the application dates"}
              </h2>
              <p>{timing.hint}</p>
              {adapter.kind === "postgres" && timing.phase === "upcoming" && (
                <Button asChild className="my-3 w-full">
                  <a href={profilePath("startup", token)}>
                    Set up your startup profile
                  </a>
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="mt-3 w-full"
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                {query.isFetching ? "Checking…" : "Check availability"}
              </Button>
              <p className="comp-note">
                Already started? Use your saved private application link to view
                your work.
              </p>
            </>
          )}
        </section>
      </div>
    </CompetitionFrame>
  );
}
