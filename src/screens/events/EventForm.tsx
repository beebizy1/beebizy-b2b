/**
 * Create and edit an event.
 *
 * One form for both, because the fields are identical and the old build maintained two
 * 400-line pages that had already drifted apart. On create you can also start from a
 * template, which copies its checklist, run of show and budget in one write.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { ArrowLeft, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { ErrorNotice, LoadingRows, Panel, PanelHeader, PageHeader } from "@/components/primitives";
import {
  useCreateEvent,
  useCreateEventFromTemplate,
  useEvent,
  useLocations,
  useShareAuction,
  useSettings,
  useTemplates,
  useUpdateEvent,
} from "@/data/hooks";
import { EVENT_CATEGORIES, EVENT_STATUSES, type EventDraft, type EventStatus } from "@/data/entities";
import { useAccountExperience } from "@/app/useAccountExperience";
import type { AccountExperience } from "@/data/accountExperience";
import { eventDetailsReturnTarget, eventLaunchStepHref, type EventLaunchStepId } from "@/data/eventLaunchGuide";
import EventSetup, { setupHref, useSetupSteps } from "./EventSetup";
import EventLaunchContextBar from "./EventLaunchContextBar";
import { useEventLaunchProgress } from "./useEventLaunchProgress";
import {
  COMMON_TIME_ZONES,
  fromDateTimeLocalInputInZone,
  localTimeZone,
  toDateTimeLocalInputInZone,
} from "@/lib/datetime";

const NO_VENUE = "__none__";
const NO_TEMPLATE = "__blank__";

function defaultStart(): string {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  date.setHours(9, 0, 0, 0);
  return toDateTimeLocalInputInZone(date.toISOString(), localTimeZone());
}

interface FormState {
  experience: AccountExperience;
  title: string;
  description: string;
  start: string;
  end: string;
  timeZone: string;
  locationId: string;
  freeTextVenue: string;
  capacity: string;
  statusOverride?: EventStatus;
  category: string;
  templateId: string;
}

const EMPTY: FormState = {
  experience: "standard",
  title: "",
  description: "",
  start: defaultStart(),
  end: "",
  timeZone: localTimeZone(),
  locationId: NO_VENUE,
  freeTextVenue: "",
  capacity: "",
  category: "Summit",
  templateId: NO_TEMPLATE,
};

export default function EventForm({ id }: { id?: string }) {
  const isEdit = Boolean(id);
  const [, navigate] = useLocation();
  const search = useSearch();
  const { experience, canSwitchExperience } = useAccountExperience();
  const { data: locations } = useLocations();
  const { data: templates } = useTemplates();
  const { data: settings, isLoading: loadingSettings } = useSettings();
  const { data: existing, isLoading, isError, error } = useEvent(id ?? "", 15_000);

  const createEvent = useCreateEvent();
  const createFromTemplate = useCreateEventFromTemplate();
  const updateEvent = useUpdateEvent();
  const shareAuction = useShareAuction();

  const [form, setForm] = useState<FormState>(() => ({ ...EMPTY, experience }));
  // Follow the saved status as the event refreshes, keeping the other fields local.
  const savedStatus = existing?.status ?? "draft";
  const status = existing?.shareToken && form.statusOverride === "draft"
    ? savedStatus
    : form.statusOverride ?? savedStatus;
  const [touched, setTouched] = useState(false);
  const [fundraiserHasAuction, setFundraiserHasAuction] = useState<boolean | null>(null);
  const launchProgress = useEventLaunchProgress(existing);
  const setup = experience === "standard" && (!isEdit || new URLSearchParams(search).get("guide") === "1");
  const steps = useSetupSteps(Boolean(fundraiserHasAuction && form.category === "Fundraiser"));
  const confirming = setup && isEdit && new URLSearchParams(search).get("step") === "confirm";
  const currentStep = confirming ? "confirm" : "edit";
  const next = steps[steps.findIndex(step => step.id === currentStep) + 1];
  const zoneChanged = useRef(false);
  const loadedId = useRef<string | null>(null);
  const returnTarget = isEdit && id
    ? eventDetailsReturnTarget(id, search)
    : { href: "/app/events", label: "All events" as const };
  const guidedLaunchEdit = isEdit && returnTarget.label === "Back to launch guide";

  useEffect(() => {
    if (!existing || loadedId.current === existing.id) return;
    if (!existing.timeZone && loadingSettings) return;
    loadedId.current = existing.id;
    setForm({
      experience: existing.experience ?? "standard",
      title: existing.title,
      description: existing.description ?? "",
      start: toDateTimeLocalInputInZone(existing.date, existing.timeZone ?? settings?.timeZone ?? localTimeZone()),
      end: toDateTimeLocalInputInZone(existing.endDate, existing.timeZone ?? settings?.timeZone ?? localTimeZone()),
      timeZone: existing.timeZone ?? settings?.timeZone ?? localTimeZone(),
      locationId: existing.locationId ?? NO_VENUE,
      freeTextVenue: existing.locationId ? "" : (existing.location ?? ""),
      capacity: existing.capacity === null ? "" : String(existing.capacity),
      category: existing.category,
      templateId: NO_TEMPLATE,
    });
    setFundraiserHasAuction(existing.category === "Fundraiser" && existing.auctionPublicToken ? true : null);
  }, [existing, settings?.timeZone, loadingSettings]);

  useEffect(() => {
    if (!isEdit && !zoneChanged.current && settings?.timeZone) setForm((current) => ({ ...current, timeZone: settings.timeZone }));
  }, [isEdit, settings?.timeZone]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const timeZoneOptions = useMemo(
    () => [...new Set([form.timeZone, ...COMMON_TIME_ZONES])],
    [form.timeZone],
  );

  const problems = useMemo(() => {
    const found: Partial<Record<keyof FormState, string>> = {};
    if (!form.title.trim()) found.title = "Give the event a name.";
    if (!form.start) found.start = "Pick a start date and time.";
    else if (!fromDateTimeLocalInputInZone(form.start, form.timeZone)) found.start = "Choose a valid local time in this event's time zone.";
    if (form.end && !fromDateTimeLocalInputInZone(form.end, form.timeZone)) found.end = "Choose a valid local end time in this event's time zone.";
    if (form.end && form.start && form.end < form.start) {
      found.end = "The end can't be before the start.";
    }
    if (form.capacity.trim() !== "") {
      const parsed = Number.parseInt(form.capacity, 10);
      if (!Number.isFinite(parsed) || parsed < 0) found.capacity = "Capacity must be a whole number.";
    }
    return found;
  }, [form]);

  const submit = () => {
    setTouched(true);
    if (Object.keys(problems).length > 0 || (!confirming && form.category === "Fundraiser" && fundraiserHasAuction === null)) return;

    const startIso = fromDateTimeLocalInputInZone(form.start, form.timeZone);
    if (!startIso) return;

    const draft: EventDraft = {
      experience: form.experience,
      title: form.title.trim(),
      description: form.description.trim() || null,
      date: startIso,
      endDate: fromDateTimeLocalInputInZone(form.end, form.timeZone),
      timeZone: form.timeZone,
      locationId: form.locationId === NO_VENUE ? null : form.locationId,
      location: form.locationId === NO_VENUE ? form.freeTextVenue.trim() || null : null,
      capacity: form.capacity.trim() === "" ? null : Number.parseInt(form.capacity, 10),
      status,
      category: form.category,
    };

    if (isEdit && id) {
      const { status: selectedStatus, ...details } = draft;
      updateEvent.mutate(
        { id, patch: confirming ? {
          date: draft.date, endDate: draft.endDate, timeZone: draft.timeZone,
          location: draft.location, locationId: draft.locationId,
        } : selectedStatus === savedStatus ? details : draft },
        {
          onSuccess: async () => {
            if (!confirming && form.category === "Fundraiser" && fundraiserHasAuction && !existing?.auctionPublicToken) {
              try {
                await shareAuction.mutateAsync(id);
              } catch (linkError) {
                toast({ title: "Event saved, but the donor link needs another try", description: linkError instanceof Error ? linkError.message : "Open Fundraising to create it." });
              }
            }
            toast({ title: "Saved", description: `“${draft.title}” is up to date.` });
            if (setup) return navigate(next ? setupHref(id, next) : "/app");
            navigate(form.category === "Fundraiser" && fundraiserHasAuction
              ? `/app/events/${id}/fundraising?setup=auction`
              : returnTarget.href);
          },
          onError: (mutationError) => toast({ title: "Couldn't save", description: mutationError.message }),
        },
      );
      return;
    }

    const onCreated = async (created: { id: string; title: string }) => {
      const auctionSetup = form.category === "Fundraiser" && fundraiserHasAuction;
      if (auctionSetup) {
        try {
          await shareAuction.mutateAsync(created.id);
        } catch (linkError) {
          toast({ title: "Event created, but the donor link needs another try", description: linkError instanceof Error ? linkError.message : "Open Fundraising to create it." });
        }
      }
      if (!setup) toast({
        title: "Event created",
        description: auctionSetup
          ? `Next, add auction items or copy the donor link for “${created.title}”.`
          : created.title,
      });
      if (setup && next) return navigate(setupHref(created.id, next));
      if (experience === "santa-clara" && !auctionSetup) return navigate(`/app/events/${created.id}`);
      navigate(auctionSetup ? `/app/events/${created.id}/fundraising?setup=auction` : `/app/events/${created.id}/share`);
    };

    if (form.templateId !== NO_TEMPLATE) {
      createFromTemplate.mutate(
        { templateId: form.templateId, draft },
        {
          onSuccess: onCreated,
          onError: (mutationError) => toast({ title: "Couldn't create", description: mutationError.message }),
        },
      );
      return;
    }

    createEvent.mutate(draft, {
      onSuccess: onCreated,
      onError: (mutationError) => toast({ title: "Couldn't create", description: mutationError.message }),
    });
  };

  const saving = createEvent.isPending || createFromTemplate.isPending || updateEvent.isPending || shareAuction.isPending;
  const showProblem = (key: keyof FormState) => (touched ? problems[key] : undefined);
  const selectLaunchStep = (step: EventLaunchStepId) => {
    if (!id || !launchProgress.unlocked[step]) return;
    navigate(eventLaunchStepHref(id, step));
  };

  if (isEdit && (isLoading || (existing && !existing.timeZone && loadingSettings))) return <LoadingRows rows={5} />;
  if (isEdit && isError && !existing) return <ErrorNotice error={error} title="Couldn't load this event" />;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {setup ? <EventSetup steps={steps} current={currentStep} eventId={id} title={existing?.title ?? ""} /> : guidedLaunchEdit && existing ? (
        <EventLaunchContextBar
          activeStep={1}
          eventTitle={existing.title}
          backHref={returnTarget.href}
          completion={launchProgress.completion}
          unlocked={launchProgress.unlocked}
          onStepSelect={selectLaunchStep}
        />
      ) : (
        <>
          <Link
            href={returnTarget.href}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            {returnTarget.label}
          </Link>
          <PageHeader
            title={isEdit ? (existing?.title ?? "Edit event") : "Plan an event"}
            description={
              isEdit
                ? "Changes apply immediately. Moving the venue updates the event's venue snapshot."
                : "Start blank, or from a template that brings its checklist, run of show and budget with it."
            }
          />
        </>
      )}

      <Panel>
        <PanelHeader
          title={confirming ? "Check the details guests will see" : guidedLaunchEdit ? "Step 1. Event details" : "Details"}
          description={guidedLaunchEdit ? "Set the basics, then save to return to the checklist and continue." : undefined}
        />
        <form
          className="space-y-5 p-5"
          onSubmit={(formEvent) => {
            formEvent.preventDefault();
            submit();
          }}
        >
          {!isEdit ? (
            <div className="space-y-1.5">
              <Label htmlFor="template">Start from</Label>
              <Select value={form.templateId} onValueChange={(value) => set("templateId", value)}>
                <SelectTrigger id="template">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_TEMPLATE}>Blank event</SelectItem>
                  {(templates ?? []).map((template) => (
                    <SelectItem key={template.id} value={template.id}>
                      {template.name} · {template.checklistCount} tasks, {template.budgetCount} budget lines
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {!confirming && <>
          {canSwitchExperience ? (
            <div className="space-y-1.5">
              <Label htmlFor="event-experience">Workspace view</Label>
              <Select value={form.experience} onValueChange={(value) => set("experience", value as AccountExperience)}>
                <SelectTrigger id="event-experience"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Full Beebizy</SelectItem>
                  <SelectItem value="santa-clara">Santa Clara</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Controls which customer dashboard can see this event.</p>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="title">Name</Label>
            <Input
              id="title"
              value={form.title}
              onChange={(inputEvent) => set("title", inputEvent.target.value)}
              placeholder="Global Sales Kickoff 2027"
              aria-invalid={Boolean(showProblem("title"))}
            />
            {showProblem("title") ? <p className="text-xs text-danger-text">{problems.title}</p> : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              value={form.description}
              onChange={(inputEvent) => set("description", inputEvent.target.value)}
              placeholder="What is this event, and what does a good outcome look like?"
              rows={3}
            />
          </div>

          </>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="start">Starts</Label>
              <Input
                id="start"
                type="datetime-local"
                value={form.start}
                onChange={(inputEvent) => set("start", inputEvent.target.value)}
                aria-invalid={Boolean(showProblem("start"))}
              />
              {showProblem("start") ? <p className="text-xs text-danger-text">{problems.start}</p> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="end">Ends (optional)</Label>
              <Input
                id="end"
                type="datetime-local"
                value={form.end}
                onChange={(inputEvent) => set("end", inputEvent.target.value)}
                aria-invalid={Boolean(showProblem("end"))}
              />
              {showProblem("end") ? <p className="text-xs text-danger-text">{problems.end}</p> : null}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Add an end date on a later day to organize the run of show as Day 1, Day 2, and beyond.
          </p>

          <div className="space-y-1.5">
            <Label htmlFor="event-time-zone">Event time zone</Label>
            <select id="event-time-zone" className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm"
              value={form.timeZone} onChange={event => {
                zoneChanged.current = true;
                set("timeZone", event.target.value);
              }}>
              {timeZoneOptions.map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">Public pages, invitations, and event-day schedules use this event's zone, even when the planner works somewhere else.</p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="venue">Venue</Label>
            <select id="venue" className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm"
              value={form.locationId} onChange={event => set("locationId", event.target.value)}>
              <option value={NO_VENUE}>Enter a venue below</option>
              {form.locationId !== NO_VENUE && !locations?.some(item => item.id === form.locationId) &&
                <option value={form.locationId}>{existing?.location ?? "Current venue"}</option>}
              {(locations ?? []).map(location => (
                <option key={location.id} value={location.id}>
                  {location.name}{location.city ? ` · ${location.city}` : ""}
                </option>
              ))}
            </select>
            {form.locationId === NO_VENUE ? (
              <Input
                value={form.freeTextVenue}
                onChange={(inputEvent) => set("freeTextVenue", inputEvent.target.value)}
                placeholder="Venue name and address, or leave blank for now"
                aria-label="Venue name and address"
                className="mt-2"
              />
            ) : null}
          </div>

          {!confirming && <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="category">Category</Label>
              <Select value={form.category} onValueChange={(value) => {
                if (!value) return;
                set("category", value);
                if (value !== "Fundraiser") setFundraiserHasAuction(null);
              }}>
                <SelectTrigger id="category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EVENT_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                      {category}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="status">Status</Label>
              <select
                id="status"
                value={status}
                aria-describedby="event-status-help"
                className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm"
                onChange={event => {
                  const choice = event.target.value as EventStatus;
                  set("statusOverride", choice === savedStatus ? undefined : choice);
                }}
              >
                {EVENT_STATUSES.filter(value => value !== "draft" || !existing?.shareToken).map(value => (
                  <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>
                ))}
              </select>
              <p id="event-status-help" role="status" className="text-xs leading-5 text-muted-foreground">
                {status !== savedStatus ? "Save to apply this status."
                  : status === "draft" ? "Updates automatically when you publish the registration page."
                  : status === "published" && existing?.shareToken ? "Your registration page is live."
                  : status === "published" ? "Publish the registration page to get a guest link."
                  : "Registration is closed."}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="capacity">Capacity</Label>
              <Input
                id="capacity"
                value={form.capacity}
                onChange={(inputEvent) => set("capacity", inputEvent.target.value)}
                placeholder="Leave blank for none"
                inputMode="numeric"
                aria-invalid={Boolean(showProblem("capacity"))}
              />
              {showProblem("capacity") ? <p className="text-xs text-danger-text">{problems.capacity}</p> : null}
            </div>
          </div>

          {form.category === "Fundraiser" ? (
            <fieldset className="rounded-xl border border-primary/25 bg-primary-muted/25 p-4">
              <legend className="px-1 text-sm font-semibold text-foreground">Will this fundraiser include an auction?</legend>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">You can add auction items and share a donor link after saving the event.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" variant={fundraiserHasAuction === true ? "default" : "outline"} onClick={() => setFundraiserHasAuction(true)}>Yes, set up an auction</Button>
                <Button type="button" variant={fundraiserHasAuction === false ? "default" : "outline"} onClick={() => setFundraiserHasAuction(false)}>No auction</Button>
              </div>
              {touched && fundraiserHasAuction === null ? <p className="mt-2 text-xs text-danger-text">Choose whether this fundraiser includes an auction.</p> : null}
            </fieldset>
          ) : null}

          </>}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-hairline pt-4">
            <Button asChild variant="outline" type="button">
              <Link href={returnTarget.href}>Cancel</Link>
            </Button>
            <Button type="submit" data-studio-action={isEdit ? "save_event" : "create_event"} disabled={saving}>
              <Save className="mr-1.5 size-4" />
              {confirming ? "Confirm venue and date" : isEdit ? "Save changes" : "Create event"}
            </Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
