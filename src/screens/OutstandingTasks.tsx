import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { usePreferences } from "@/app/preferences";
import { eventSectionHref } from "@/app/shell/nav";
import { ErrorNotice, LoadingRows, Panel, PanelHeader } from "@/components/primitives";
import { Button } from "@/components/ui/button";
import type { Event, OpenTask } from "@/data/entities";
import { useOpenTasks, useUpdateChecklistItem } from "@/data/hooks";
import { toast } from "@/hooks/use-toast";

const DASHBOARD_TASK_LIMIT = 3;

function TaskDeadline({ dueDate }: { dueDate: OpenTask["dueDate"] }) {
  const { daysUntil, date } = usePreferences();
  const days = daysUntil(dueDate);
  if (!dueDate || days === null) return <span className="text-muted-foreground">No due date</span>;
  if (days < 0) return <time dateTime={dueDate} className="font-semibold text-danger-text">{Math.abs(days)} {days === -1 ? "day" : "days"} overdue</time>;
  const label = days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due ${date(dueDate, "dayMonthYear")}`;
  return <time dateTime={dueDate} className="font-medium text-foreground">{label}</time>;
}

export default function OutstandingTasks({ events }: { events: Event[] }) {
  const { data, isLoading, isError, error, refetch } = useOpenTasks();
  const update = useUpdateChecklistItem();
  const [expanded, setExpanded] = useState(false);
  const [lastDone, setLastDone] = useState<OpenTask | null>(null);
  const tasks = useMemo(() => {
    const eventIds = new Set(events.map(event => event.id));
    return (data ?? []).filter(task => eventIds.has(task.eventId)).sort((a, b) => {
      if (!a.dueDate) return b.dueDate ? 1 : 0;
      if (!b.dueDate) return -1;
      return Date.parse(a.dueDate) - Date.parse(b.dueDate);
    });
  }, [data, events]);

  function setDone(task: OpenTask, completed: boolean) {
    update.mutate({ eventId: task.eventId, id: task.id, patch: { completed } }, {
      onSuccess: () => setLastDone(completed ? task : null),
      onError: (cause) => toast({ title: "Couldn’t update task", description: cause.message }),
    });
  }

  const visible = expanded ? tasks : tasks.slice(0, DASHBOARD_TASK_LIMIT);
  return (
    <Panel aria-label="Outstanding tasks">
      <PanelHeader title={<span className="inline-flex items-center gap-2">Outstanding tasks
        {!isLoading && !isError && <span className="rounded-md bg-surface-sunken px-2 py-0.5 text-sm text-foreground tabular-nums">{tasks.length}</span>}
      </span>} />
      {isError ? <ErrorNotice error={error} title="Couldn’t load outstanding tasks" onRetry={() => void refetch()} />
        : isLoading ? <LoadingRows rows={2} className="p-4" />
        : tasks.length === 0 ? <p className="px-5 py-6 text-sm">You’re all caught up. No open tasks for your active events.</p> : (
          <ul id="dashboard-tasks" className="grid gap-3 p-4 lg:grid-cols-3">
            {visible.map(task => (
              <li key={task.id} className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-hairline bg-card p-4 shadow-xs">
                <div className="min-w-0 space-y-1">
                  <Link href={`${eventSectionHref(task.eventId, "plan")}?task=${encodeURIComponent(task.id)}`}
                    className="block rounded-sm font-semibold text-foreground underline decoration-hairline underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-ring [overflow-wrap:anywhere]">
                    {task.title}
                  </Link>
                  <p className="flex flex-col gap-1 pt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    <span>{task.eventTitle}</span>
                    <span>{task.assignedTo ? `Assigned to ${task.assignedTo}` : "Unassigned"}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-3 text-sm">
                  <TaskDeadline dueDate={task.dueDate} />
                  <Button type="button" variant="outline" className="min-h-11 shrink-0"
                    data-studio-action="complete_task" aria-label={`Mark done: ${task.title}`} disabled={update.isPending}
                    onClick={() => setDone(task, true)}>
                    <Check aria-hidden="true" />Mark done
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      <div aria-live="polite" aria-atomic="true">
        {lastDone && <div className="flex items-center justify-between gap-3 border-t border-hairline bg-success-tint px-5 py-1.5 text-sm text-success-text">
          <span>Completed: {lastDone.title}</span>
          <Button type="button" variant="ghost" className="min-h-11" disabled={update.isPending} onClick={() => setDone(lastDone, false)}>Undo</Button>
        </div>}
      </div>
      {!isError && tasks.length > DASHBOARD_TASK_LIMIT && (
        <div className="border-t border-hairline px-4 py-1">
          <Button variant="ghost" className="min-h-11" aria-expanded={expanded} aria-controls="dashboard-tasks"
            onClick={() => setExpanded(value => !value)}>
            {expanded ? "Show fewer tasks" : `Show all ${tasks.length} tasks`}
            {expanded ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
          </Button>
        </div>
      )}
    </Panel>
  );
}
