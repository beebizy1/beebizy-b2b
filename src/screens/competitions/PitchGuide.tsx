import { useState } from "react";
import {
  CalendarDays,
  Check,
  ChevronDown,
  Link2,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { competitionInvitePath, type ProfileRole } from "@/data/pitchProfiles";
import type { PublicCompetition } from "@/data/competitions";

function PitchArt({ judge }: { judge: boolean }) {
  return (
    <svg
      className="bp-art"
      viewBox="0 0 390 146"
      fill="none"
      aria-hidden="true"
      stroke="#181928"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g strokeWidth="1.5" stroke="#c1c5d1">
        <path
          d="M11 61h71c0-10-10-12-16-10C60 29 31 31 28 50c-7-1-14 3-17 11Z"
          fill="white"
        />
        <path
          d="M298 114h85c-2-13-13-16-23-13-3-28-41-28-46-1-8-1-14 5-16 14Z"
          fill="white"
        />
      </g>
      <path
        className="bp-trail"
        strokeDasharray="5 7"
        strokeWidth="2"
        d="M3 112C52 146 150 92 122 70c-31-25-47 67 16 52 30-7 37-21 62-37"
      />
      <g className="bp-float">
        {judge ? (
          <g transform="rotate(10 245 74)">
            <rect
              x="202"
              y="19"
              width="92"
              height="116"
              rx="10"
              fill="#191c2c"
            />
            <rect
              x="198"
              y="14"
              width="92"
              height="116"
              rx="10"
              fill="#ffdc39"
            />
            <rect x="208" y="25" width="72" height="95" rx="3" fill="white" />
            <path d="M224 33V17h11a9 9 0 0 1 18 0h11v16Z" fill="#ffe05c" />
            {[52, 76, 100].map((y) => (
              <g key={y} transform={`translate(216 ${y})`}>
                <path d="m0 0 5 5 9-11M24 0h29" />
              </g>
            ))}
            <path
              fill="#ffdc39"
              d="m284 49 8 14 16 2-11 12 2 16-15-7-14 7 2-16-11-12 16-2Z"
            />
          </g>
        ) : (
          <g>
            <path d="M167 55 325 13l-48 114-42-33-31 22-1-44Z" fill="#181928" />
            <path d="M162 50 321 9l-48 113-41-33-31 23 1-44Z" fill="#ffdc39" />
            <path d="m202 68 119-59-97 73-23 30Z" fill="#fff" />
            <path d="m224 82 8 7-31 23Z" fill="#e6a918" />
            <path d="m224 82 49 40M264 98l5 4 10-23" strokeWidth="2" />
          </g>
        )}
      </g>
      <path
        fill="#ffdc39"
        d="m126 13 4 13 12 4-12 4-4 13-4-13-12-4 12-4ZM349 38l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z"
      />
      <path d="M177 108v13m-6-7h12M76 82v9m-4-5h8" strokeWidth="2" />
    </svg>
  );
}

export function CompetitionInfo({
  program,
  judge,
}: {
  program: PublicCompetition;
  judge: boolean;
}) {
  const { config, accepting } = program;
  const upcoming = !accepting && Date.parse(config.opensAt) > Date.now();
  const date = upcoming ? config.opensAt : config.closesAt;
  return (
    <div className="bp-program">
      <strong>{config.title}</strong>
      {!judge && (
        <p>
          <CalendarDays size={15} aria-hidden="true" />
          {date && (upcoming || accepting)
            ? (upcoming ? "Opens " : "Apply by ") +
              new Date(date).toLocaleString("en-US", {
                timeZone: config.timeZone,
                month: "short",
                day: "numeric",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
                timeZoneName: "short",
              })
            : "Applications are closed"}
        </p>
      )}
    </div>
  );
}

export function PitchGuide({
  judge,
  step,
  login,
  program,
}: {
  judge: boolean;
  step: number;
  login: boolean;
  program?: PublicCompetition;
}) {
  const [expanded, setExpanded] = useState<number | null>(null);
  const steps = [
    [
      login ? "Sign in" : "Create an account",
      "Use the email your organizer knows. If you choose email and password, check your inbox for a verification code.",
    ],
    [
      judge ? "Add your expertise" : "Introduce your startup",
      judge
        ? "Add your name, affiliation and areas of expertise. You can include a short bio."
        : "Add your name, startup and industry. Your profile is reusable across competitions.",
    ],
    [
      judge ? "Review assigned pitches" : "Submit your pitch",
      judge
        ? "Open the organizer’s link and request access. After approval, open your workspace to score pitches and give feedback."
        : "Open the organizer’s link to start a draft. Review your answers before submitting, then return here for results.",
    ],
  ];
  return (
    <aside className="bp-guide">
      {step === 0 && <PitchArt judge={judge} />}
      <h1>
        {step === 0
          ? login
            ? "Welcome back"
            : judge
              ? "Join as a judge"
              : "Pitch your startup"
          : step === 1
            ? judge
              ? "Judge profile"
              : "Startup profile"
            : judge
              ? "My judging"
              : "My applications"}
        <span>.</span>
      </h1>
      {program && <CompetitionInfo program={program} judge={judge} />}
      <p className="bp-intro">
        {step === 0
          ? login
            ? "Use the same email you used to create your profile."
            : judge
              ? "Use your invited email to connect with the panel and find your assigned pitches."
              : "Create one profile to apply, track your pitch and read feedback from judges."
          : step === 1
            ? "Fill in the three required fields. Your draft saves as you type."
            : judge
              ? "Check your access requests and open your assigned reviews."
              : "Continue a draft or check for feedback from the judges."}
      </p>
      <ol aria-label="How BuzzPitch works" className="bp-steps">
        {steps.map(([title, body], i) => (
          <li key={title} aria-current={i === step ? "step" : undefined}>
            <button
              type="button"
              onClick={() => setExpanded(expanded === i ? null : i)}
              aria-expanded={expanded === i}
              aria-controls={"bp-step-" + i}
            >
              <span>{i < step ? <Check size={15} /> : i + 1}</span>
              {title}
              <ChevronDown size={16} />
            </button>
            <p id={"bp-step-" + i} hidden={expanded !== i}>
              {body}
            </p>
          </li>
        ))}
      </ol>
    </aside>
  );
}

export function InviteEntry({ role }: { role: ProfileRole }) {
  const [error, setError] = useState(false);
  return (
    <form
      className="bp-invite"
      onSubmit={(event) => {
        event.preventDefault();
        const path = competitionInvitePath(
          String(new FormData(event.currentTarget).get("invite")),
          role,
          location.origin,
        );
        if (path) location.assign(path);
        else setError(true);
      }}
    >
      <label htmlFor="bp-invite">
        <Link2 size={18} />
        Have a competition link?
      </label>
      <p>Paste the link from your organizer to see the next step.</p>
      <div className="flex gap-2">
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          id="bp-invite"
          name="invite"
          required
          placeholder="Paste invitation link"
          className="min-w-0 flex-1 border border-input bg-surface px-3"
          onChange={() => setError(false)}
          aria-invalid={error}
          aria-describedby={error ? "bp-link-error" : undefined}
        />
        <Button type="submit">
          Open <ArrowRight />
        </Button>
      </div>
      {error && (
        <p id="bp-link-error" role="alert">
          Use the full BuzzPitch {role} invitation or public competition link
          from your organizer.
        </p>
      )}
    </form>
  );
}
