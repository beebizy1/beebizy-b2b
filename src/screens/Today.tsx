import { useMemo } from "react";
import { Link } from "wouter";
import { MapPin, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorNotice, PageHeader, Panel, PanelHeader, LoadingRows } from "@/components/primitives";
import { usePreferences } from "@/app/preferences";
import { useAccountExperience } from "@/app/useAccountExperience";
import { useEvents } from "@/data/hooks";
import { eventLocationLabel } from "./events/calendar";
import type { Event, UserSettings } from "@/data/entities";
import { formatInZone } from "@/lib/datetime";
import OutstandingTasks from "./OutstandingTasks";
import { useWorkspaceProfile } from "@/app/useWorkspaceProfile";
import SantaClaraDashboard from "./SantaClaraDashboard";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

/** Events starting within the next thirty days, soonest first. */
function upcomingWithin30Days(events: Event[]): Event[] {
  const now = Date.now();
  return events
    .filter((event) => {
      const at = new Date(event.date).getTime();
      return at >= now && at <= now + THIRTY_DAYS_MS && event.status !== "cancelled";
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

function countBy(events: Event[], key: (event: Event) => string): Array<[string, number]> {
  const map = new Map<string, number>();
  for (const event of events) {
    const bucket = key(event);
    map.set(bucket, (map.get(bucket) ?? 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function BreakdownList({
  rows,
  empty,
  icon: Icon,
}: {
  rows: Array<[string, number]>;
  empty: string;
  icon?: typeof MapPin;
}) {
  if (rows.length === 0) {
    return <p className="px-5 py-8 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="space-y-4 p-5">
      {rows.map(([label, count]) => (
        <li key={label} className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2">
            {Icon ? (
              <Icon className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
            ) : (
              <span className="size-3 shrink-0 rounded-full bg-primary" aria-hidden="true" />
            )}
            <span className="truncate font-medium text-foreground">{label}</span>
          </span>
          <span data-numeric className="shrink-0 font-mono text-muted-foreground">
            {count}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The heading an event sits under, for each thing the preference can group by. */
const GROUP_LABEL: Record<UserSettings["homeGrouping"], { title: string; of: (event: Event) => string }> = {
  location: { title: "venue", of: (event) => eventLocationLabel(event) },
  category: { title: "category", of: (event) => event.category || "Uncategorised" },
  status: { title: "status", of: (event) => event.status },
};

/** Groups in the order the events already appear, so the soonest group stays first. */
function groupEvents(
  events: Event[],
  by: UserSettings["homeGrouping"],
): Array<[string, Event[]]> {
  const groups = new Map<string, Event[]>();
  for (const event of events) {
    const key = GROUP_LABEL[by].of(event);
    const bucket = groups.get(key);
    if (bucket) bucket.push(event);
    else groups.set(key, [event]);
  }
  return [...groups.entries()];
}

function PortfolioDashboard() {
  const { timeZone, grouping } = usePreferences();
  const { data: events, isLoading: eventsLoading, isError, error, refetch } = useEvents();
  const { eventTabs } = useWorkspaceProfile();
  const checklistEnabled = eventTabs === null || eventTabs.includes("checklist");

  const all = useMemo(() => events ?? [], [events]);
  const upcoming = useMemo(() => upcomingWithin30Days(all), [all]);
  const upcomingGroups = useMemo(() => groupEvents(upcoming, grouping), [upcoming, grouping]);
  const byCategory = useMemo(() => countBy(all, (event) => event.category || "Uncategorised"), [all]);
  const byLocation = useMemo(
    () => countBy(all.filter((event) => event.locationId !== null), eventLocationLabel),
    [all],
  );

  return (
    <div className="space-y-8">
      <PageHeader
        title="Dashboard"
        description="Track open tasks and upcoming events across your workspace."
        actions={
          <Button asChild>
            <Link href="/app/events/new">
              <Plus className="size-4" aria-hidden="true" />
              Create event
            </Link>
          </Button>
        }
      />

      {isError ? <ErrorNotice error={error} title="Couldn't load events" onRetry={() => void refetch()} /> : null}

      {checklistEnabled && !isError && (eventsLoading
        ? <LoadingRows rows={2} className="p-4" />
        : <OutstandingTasks events={all} />)}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title="Upcoming Events (Next 30 Days)"
            description={upcomingGroups.length > 1 ? `Grouped by ${GROUP_LABEL[grouping].title}` : undefined}
          />
          {eventsLoading ? (
            <div className="space-y-4 p-5">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : upcoming.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">
              No upcoming events in the next 30 days.
            </p>
          ) : (
            <div className="space-y-5 p-5">
              {upcomingGroups.map(([groupName, groupEventList]) => (
                <div key={groupName} className="space-y-2">
                  {/* Only worth a heading when there is more than one group to tell apart. */}
                  {upcomingGroups.length > 1 ? (
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {groupName}
                    </p>
                  ) : null}
                  <div className="space-y-3">
              {groupEventList.map((event) => (
                <Link
                  key={event.id}
                  href={`/app/events/${event.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-card p-4 transition-colors hover:border-primary/50 hover:bg-accent"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">{event.title}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {formatInZone(event.date, event.timeZone ?? timeZone, "dayMonthYear")} • {eventLocationLabel(event)}
                    </p>
                  </div>
                  <span
                    data-numeric
                    className="shrink-0 rounded-md bg-primary/10 px-2 py-1 text-sm font-medium text-primary-text"
                  >
                    {event.registrationCount} / {event.capacity ?? "∞"} registered
                  </span>
                </Link>
              ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <div className="space-y-8">
          <Panel>
            <PanelHeader title="Events by Category" />
            {eventsLoading ? (
              <Skeleton className="m-5 h-40" />
            ) : (
              <BreakdownList rows={byCategory} empty="No categories found." />
            )}
          </Panel>

          <Panel>
            <PanelHeader title="Events by Location" />
            {eventsLoading ? (
              <Skeleton className="m-5 h-40" />
            ) : (
              <BreakdownList rows={byLocation} empty="No events linked to locations." icon={MapPin} />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

export default function Today() {
  const { experience } = useAccountExperience();
  return experience === "santa-clara" ? <SantaClaraDashboard /> : <PortfolioDashboard />;
}
