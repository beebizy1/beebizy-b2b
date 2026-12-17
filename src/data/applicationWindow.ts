import { isWindowOpen, type PublicCompetition } from "./competitions";

type WindowInfo = Pick<PublicCompetition, "accepting" | "checkedAt"> & {
  config: Pick<
    PublicCompetition["config"],
    "opensAt" | "closesAt" | "timeZone"
  >;
};

export function organizerTiming(config: WindowInfo["config"]) {
  const checkedAt = Date.now();
  return applicationTiming({
    config,
    checkedAt,
    accepting: isWindowOpen(config.opensAt, config.closesAt, checkedAt),
  });
}

// Only the server can grant access. A timer asks it for a fresh decision.
export function applicationTiming({
  accepting,
  checkedAt = Date.now(),
  config,
}: WindowInfo) {
  const opens = Date.parse(config.opensAt);
  const closes = Date.parse(config.closesAt);
  const valid =
    Number.isFinite(opens) && Number.isFinite(closes) && opens < closes;
  const phase = accepting
    ? "open"
    : !valid
      ? "unscheduled"
      : checkedAt < opens
        ? "upcoming"
        : checkedAt >= closes
          ? "ended"
          : "unavailable";
  const format = (at: number) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: config.timeZone,
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(at);
  const label =
    phase === "open"
      ? valid
        ? "Apply by " + format(closes)
        : "Applications are open"
      : phase === "upcoming"
        ? "Applications open " + format(opens)
        : phase === "ended"
          ? "Applications closed " + format(closes)
          : phase === "unscheduled"
            ? "Application dates have not been announced"
            : "Applications are unavailable";
  const hint =
    phase === "open"
      ? "You can start your application now."
      : phase === "upcoming"
        ? "Return to this link when applications open."
        : phase === "ended"
          ? "The deadline has passed. Contact the organizer if you need an extension."
          : "Ask the organizer to confirm the application dates.";
  return { phase, label, hint };
}

export function applicationRefresh(
  program: WindowInfo | undefined,
  updatedAt: number,
) {
  if (!program) return false;
  const now = Date.now();
  const checkedAt = program.checkedAt ?? updatedAt;
  const next = Date.parse(
    program.accepting ? program.config.closesAt : program.config.opensAt,
  );
  // A changed or extended deadline should also reach already-open tabs.
  const regular = 60_000;
  if (!Number.isFinite(next) || next <= checkedAt) return regular;
  const remaining = next - checkedAt - Math.max(0, now - updatedAt);
  return Math.min(regular, Math.max(1000, remaining + 100));
}
