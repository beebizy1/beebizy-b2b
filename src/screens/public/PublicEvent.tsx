/**
 * The public face of a shared event: the agenda page and the ticket checkout.
 *
 * These render outside the app shell — no sidebar, no session — because the people using
 * them are guests, not organizers. They only ever read what the Share section promises
 * is visible: title, description, when, where, capacity, run of show, tickets on sale.
 */

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link } from "wouter";
import { ArrowRight, CalendarDays, CalendarPlus, Check, ExternalLink, Gavel, HeartHandshake, MapPin, Minus, Plus, Ticket, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorNotice, LoadingRows, Panel, PanelHeader, Pill } from "@/components/primitives";
import { BrandLogo } from "@/components/BrandLogo";
import { LinkedText } from "@/components/LinkedText";
import { pageAtApparelCutoff } from "@/data/eventOperations";
import { useEventByShareToken, usePublicRegistration, usePublicTicketOrderStatus, usePublicVolunteerSignup, usePurchaseTickets } from "@/data/hooks";
import { formatMoney } from "@/data/money";
import { formatClockTime, formatInZone, timeZoneLabel } from "@/lib/datetime";
import { SCHOOL_GRADES, type Event, type PublicEventPayload, type PublicRegistrationResult, type SchoolGrade } from "@/data/entities";
import { normalizeAuctionPageSettings } from "@/data/auctionSettings";
import { eventDayOptions, formatEventDayLabel } from "@/data/eventDays";
import { normalizeRegistrationPage, registrationPageTemplate, publicRegistrationHref, footerBannerImage, rsvpConfirmationCopy } from "@/data/registrationPage";
import { recoverPublicRsvpDraft } from "@/data/publicRegistrationIdentity";
import { preparePublicRsvpParty } from "@/data/publicRsvpParty";
import AdditionalRsvpGuests, { RsvpQuestions } from "./AdditionalRsvpGuests";

export function PublicFrame({ children, event, shared, wide = false, token, invitationToken = null, activeInfoPageId = null }: { children: React.ReactNode; event?: Event; shared?: PublicEventPayload; wide?: boolean; token?: string; invitationToken?: string | null; activeInfoPageId?: string | null }) {
  const settings = normalizeRegistrationPage(event?.registrationPage);
  const template = registrationPageTemplate(settings.template);
  const style = { backgroundColor: shared?.conferencePublished ? "#FFFFFF" : template.background } as CSSProperties;
  const eventPath = token ? invitationAwarePath(`/e/${token}`, invitationToken) : null;
  const sectionPath = (hash: string) => eventPath ? `${eventPath}${hash}` : hash;
  const conferencePath = shared?.conferencePublished && token ? `/conference/${encodeURIComponent(token)}` : null;
  const hasAgenda = Boolean(shared?.agenda.length || settings.agendaIntroduction);
  const hasSponsors = Boolean(shared?.sponsors.length);
  const agendaHref = hasAgenda ? sectionPath("#agenda") : conferencePath && `${conferencePath}?section=agenda`;
  const sponsorsHref = hasSponsors ? sectionPath("#sponsors") : conferencePath && `${conferencePath}?section=sponsors`;
  return (
    <div className="min-h-dvh" style={style}>
      <header className="border-b border-black/5 bg-white/85 backdrop-blur">
        <div className={cn("mx-auto px-6", wide ? "max-w-7xl" : "max-w-4xl")}>
          <div className="flex items-center justify-between py-5">{shared?.conferenceLogo?<img src={shared.conferenceLogo} alt={event?.title||'Event logo'} className="h-10 max-w-40 object-contain"/>:<BrandLogo size="sm" />}{event && wide ? <Button asChild size="sm"><a href={sectionPath("#register")}>Register</a></Button> : event ? <span className="text-xs font-semibold uppercase tracking-[0.15em]" style={{ color: settings.accentColor }}>Registration</span> : null}</div>
          {event && wide && token ? <nav aria-label="Event page" className="flex gap-2 overflow-x-auto pb-4 text-sm font-semibold text-slate-700"><Link href={eventPath!} className={cn("shrink-0 rounded-full px-3 py-1.5 hover:bg-black/5 hover:text-slate-950", activeInfoPageId === null && "bg-black/5 text-slate-950")}>Event</Link>{settings.infoPages.map((page) => <Link key={page.id} href={invitationAwarePath(`/e/${token}/info/${encodeURIComponent(page.id)}`, invitationToken)} className={cn("shrink-0 rounded-full px-3 py-1.5 hover:bg-black/5 hover:text-slate-950", activeInfoPageId === page.id && "bg-black/5 text-slate-950")}>{page.navLabel}</Link>)}{settings.showAgenda && agendaHref ? <a href={agendaHref} className="shrink-0 rounded-full px-3 py-1.5 hover:bg-black/5 hover:text-slate-950">Agenda</a> : null}{settings.showSpeakers && settings.speakers.length > 0 ? <a href={sectionPath("#speakers")} className="shrink-0 rounded-full px-3 py-1.5 hover:bg-black/5 hover:text-slate-950">Speakers</a> : null}{settings.showSponsors && sponsorsHref ? <a href={sponsorsHref} className="shrink-0 rounded-full px-3 py-1.5 hover:bg-black/5 hover:text-slate-950">Sponsors</a> : null}</nav> : null}
        </div>
      </header>
      <main className={wide ? "" : "mx-auto max-w-4xl px-6 py-10"}>{children}</main>
      <footer className={cn("mx-auto px-6 pb-10", wide ? "max-w-7xl pt-8" : "max-w-4xl")}>
        <p className="text-xs text-muted-foreground">Event page powered by Beebizy.</p>
      </footer>
    </div>
  );
}

function EventNotFound() {
  return (
    <PublicFrame>
      <Panel>
        <EmptyState
          icon={CalendarDays}
          title="This link isn't active"
          description="The organizer may have turned sharing off, or the event may have been deleted."
        />
      </Panel>
    </PublicFrame>
  );
}

function invitationAwarePath(path: string, invitationToken: string | null): string {
  if (!invitationToken) return path;
  const query = new URLSearchParams({ invite: invitationToken });
  return `${path}?${query}`;
}

function RegistrationButton({ href, label }: { href: string; label: string }) {
  const content = <>{label}<ArrowRight className="ml-1.5 size-4" aria-hidden="true" /></>;
  return <Button asChild size="lg" className="font-black text-slate-950">{href.includes("#register") ? <a href={href}>{content}</a> : <Link href={href}>{content}</Link>}</Button>;
}

function EventHeading({ event, timeZone, token, registrationLabel, invitationToken }: { event: Event; timeZone: string; token: string; registrationLabel: string; invitationToken: string | null }) {
  const settings = normalizeRegistrationPage(event.registrationPage);
  const registerHref = publicRegistrationHref(token, settings, invitationToken, registrationLabel !== "RSVP");
  const calendarStart = new Date(event.date).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const calendarEnd = new Date(event.endDate ?? new Date(new Date(event.date).getTime() + 2 * 60 * 60_000)).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const calendarUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(settings.headline || event.title)}&dates=${calendarStart}/${calendarEnd}&details=${encodeURIComponent(settings.welcomeMessage || event.description || "")}&location=${encodeURIComponent(event.location ?? "")}&ctz=${encodeURIComponent(timeZone)}`;
  return (
    <section className={cn("relative isolate min-h-[34rem] overflow-hidden bg-[#17130a] text-white", settings.heroImageUrl && settings.heroImageDisplay === "banner" && "bg-cover bg-center")} style={settings.heroImageUrl && settings.heroImageDisplay === "banner" ? { backgroundImage: `url(${settings.heroImageUrl})` } : undefined} aria-label={`${event.title} invitation`}>
      <div className="absolute inset-0 -z-10 bg-black/55" aria-hidden="true" />
      <div className="mx-auto flex min-h-[34rem] max-w-7xl items-center px-6 py-16 sm:py-24">
        <div className="max-w-2xl">
          {settings.heroImageUrl && settings.heroImageDisplay === "logo" ? <span className="mb-8 inline-flex rounded-2xl bg-white p-4 shadow-lg"><img src={settings.heroImageUrl} alt="Event logo" className="max-h-24 max-w-56 object-contain" /></span> : null}
          <p className="text-xs font-black uppercase tracking-[0.2em]" style={{ color: settings.accentColor }}>You&apos;re invited</p>
          <h1 className="mt-5 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl">{settings.headline || event.title}</h1>
          <dl className="mt-8 space-y-3 text-sm font-semibold sm:text-base">
            <div className="flex items-center gap-3"><CalendarDays className="size-5 shrink-0" style={{ color: settings.accentColor }} aria-hidden="true" /><dt className="sr-only">When</dt><dd>{formatInZone(event.date, timeZone, "full")} {timeZoneLabel(timeZone, new Date(event.date))}{event.endDate ? ` to ${formatInZone(event.endDate, timeZone, "full")} ${timeZoneLabel(timeZone, new Date(event.endDate))}` : ""}</dd></div>
            {event.locationRecord || event.location ? <div className="flex items-center gap-3"><MapPin className="size-5 shrink-0" style={{ color: settings.accentColor }} aria-hidden="true" /><dt className="sr-only">Where</dt><dd>{event.locationRecord ? [event.locationRecord.name, event.locationRecord.city].filter(Boolean).join(", ") : event.location}</dd></div> : null}
          </dl>
          <div className="mt-8 flex flex-col gap-3 sm:w-fit sm:min-w-80">
            <RegistrationButton href={registerHref} label={registrationLabel} />
            <Button asChild size="lg" variant="outline" className="border-white/70 bg-black/20 text-white hover:bg-white hover:text-slate-950"><a href={calendarUrl} target="_blank" rel="noopener noreferrer"><CalendarPlus className="mr-1.5 size-4" aria-hidden="true" />Add to calendar</a></Button>
          </div>
        </div>
      </div>
    </section>
  );
}

export function PublicEventPage({ token }: { token: string }) {
  // One request, and it needs no session: the agenda and the ticket types arrive with the
  // event. Fetching them through the ordinary hooks would have asked a guest for a token
  // they don't have.
  const { data: shared, isLoading, isError, error, refetch } = useEventByShareToken(token);
  const event = shared?.event ?? null;
  const agenda = shared?.agenda;
  const tickets = shared?.tickets;
  const sponsors = shared?.sponsors ?? [];
  const volunteerNeeds = shared?.volunteerNeeds ?? [];
  const timeZone = shared?.timeZone ?? "UTC";
  const invitationToken = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("invite");

  if (isLoading) {
    return (
      <PublicFrame>
        <LoadingRows rows={5} />
      </PublicFrame>
    );
  }
  if (isError && !shared) {
    return (
      <PublicFrame>
        <ErrorNotice error={error} title="Couldn't load this event" onRetry={() => void refetch()} />
      </PublicFrame>
    );
  }
  if (!event) return <EventNotFound />;
  const registrationPage = normalizeRegistrationPage(event.registrationPage);
  const footerImage = footerBannerImage(registrationPage);
  const footerBackdrop = Boolean(footerImage && (registrationPage.footerImageSource === "custom" || registrationPage.heroImageDisplay === "banner"));
  const auctionPage = normalizeAuctionPageSettings(event.auctionPage);
  const bidderExperienceOpen = Boolean(event.auctionPublicToken) && (auctionPage.registrationOpen || auctionPage.catalogPublished);

  const maxScheduledDay = Math.max(1, ...(agenda ?? []).map((cue) => cue.dayNumber));
  const eventDays = eventDayOptions(event.date, event.endDate, timeZone, maxScheduledDay);

  const onSale = (tickets ?? []).filter(
    (ticket) => ticket.isActive && (ticket.quantityTotal === 0 || ticket.quantitySold < ticket.quantityTotal),
  );
  const registrationHref = publicRegistrationHref(token, registrationPage, invitationToken, onSale.length > 0);

  return (
    <PublicFrame event={event} wide shared={shared ?? undefined} token={token} invitationToken={invitationToken}>
      <EventHeading event={event} timeZone={timeZone} token={token} registrationLabel={onSale.length > 0 || registrationPage.paymentUrl ? "View registration" : "RSVP"} invitationToken={invitationToken} />
      <div className="mx-auto max-w-7xl space-y-6 px-6 py-12 md:py-16">
        <section id="about" className="grid gap-8 border-b border-black/10 pb-12 md:grid-cols-[minmax(0,1fr)_minmax(18rem,0.65fr)] md:pb-16">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em]" style={{ color: registrationPage.accentColor }}>About the event</p>
            <h2 className="mt-4 max-w-2xl text-3xl font-extrabold leading-tight tracking-tight text-slate-950 sm:text-5xl">{registrationPage.aboutHeading || "About the event"}</h2>
            {registrationPage.aboutBody || registrationPage.welcomeMessage || event.description ? <p className="whitespace-pre-line mt-5 max-w-2xl text-base leading-7 text-slate-600 sm:text-lg"><LinkedText text={registrationPage.aboutBody || registrationPage.welcomeMessage || event.description || ""} /></p> : null}
          </div>
          <div className="space-y-5 self-center">
            <dl className="divide-y divide-black/10 border-y border-black/10 text-sm text-slate-700">
              <div className="flex gap-4 py-4"><CalendarDays className="mt-0.5 size-5 shrink-0" style={{ color: registrationPage.accentColor }} aria-hidden="true" /><div><dt className="text-xs font-bold uppercase tracking-wider text-slate-500">Date and time</dt><dd className="mt-1 font-semibold">{formatInZone(event.date, timeZone, "full")} {timeZoneLabel(timeZone, new Date(event.date))}</dd></div></div>
              {event.location ? <div className="flex gap-4 py-4"><MapPin className="mt-0.5 size-5 shrink-0" style={{ color: registrationPage.accentColor }} aria-hidden="true" /><div><dt className="text-xs font-bold uppercase tracking-wider text-slate-500">Location</dt><dd className="mt-1 font-semibold">{event.location}</dd></div></div> : null}
              {event.capacity ? <div className="flex gap-4 py-4"><Users className="mt-0.5 size-5 shrink-0" style={{ color: registrationPage.accentColor }} aria-hidden="true" /><div><dt className="text-xs font-bold uppercase tracking-wider text-slate-500">Capacity</dt><dd className="mt-1 font-semibold">{event.capacity} guests</dd></div></div> : null}
            </dl>
          </div>
        </section>

        {onSale.length > 0 ? (
          <Panel className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Tickets are on sale</p>
                <p className="text-xs text-muted-foreground">
                  From {formatMoney(Math.min(...onSale.map((ticket) => ticket.priceCents)))}
                </p>
              </div>
              <Button asChild>
                {registrationPage.paymentUrl ? (
                  <a href={registrationPage.paymentUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="mr-1.5 size-4" />Buy tickets
                  </a>
                ) : (
                  <Link href={`/e/${token}/tickets`}>
                    <Ticket className="mr-1.5 size-4" />Get tickets
                  </Link>
                )}
              </Button>
            </div>
          </Panel>
        ) : null}

        {registrationPage.paymentUrl && onSale.length === 0 ? (
          <Panel className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">Payment required</p>
                <p className="text-xs text-muted-foreground">Registration is tracked here. Payment opens in the organizer's secure checkout.</p>
              </div>
              <Button asChild variant="outline">
                <a href={registrationPage.paymentUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-1.5 size-4" />Continue to payment
                </a>
              </Button>
            </div>
          </Panel>
        ) : null}

        {bidderExperienceOpen && event.auctionPublicToken ? (
          <Panel className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">{auctionPage.catalogPublished ? "Auction and mobile bidding" : "Bidder registration is open"}</p>
                <p className="text-xs text-muted-foreground">{auctionPage.catalogPublished ? "Browse auction items, save favorites, get a paddle, and bid from your phone." : "Get your paddle now. Auction items will appear here when the organizer publishes the catalog."}</p>
              </div>
              <Button asChild>
                <Link href={`/auction/${event.auctionPublicToken}`}>
                  <Gavel className="mr-1.5 size-4" />{auctionPage.catalogPublished ? "Open auction" : "Get a bidder paddle"}
                </Link>
              </Button>
            </div>
          </Panel>
        ) : null}

        <Panel id="register" className="p-6 sm:p-8" style={shared?.conferencePublished ? { backgroundColor: "#FFFCF3" } : undefined}>
          <p className="text-xs font-black uppercase tracking-[0.18em]" style={{ color: registrationPage.accentColor }}>Reserve your place</p>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-foreground">Register for this event</h2>
          <p className="mt-2 text-sm text-muted-foreground">Choose the guest type that best describes you. No Beebizy account is required.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            {registrationPage.registrationTypes.map((segment) => (
              <Button key={segment} asChild size="lg">
                <Link href={invitationAwarePath(`/e/${token}/register/${encodeURIComponent(segment)}`, invitationToken)}>{segment}<ArrowRight className="ml-1.5 size-4" aria-hidden="true" /></Link>
              </Button>
            ))}
          </div>
        </Panel>

        {registrationPage.showVolunteerSignup && volunteerNeeds.length > 0 ? (
          <Panel className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><p className="text-sm font-semibold text-foreground">Volunteer schedule</p><p className="text-xs text-muted-foreground">See every planned shift and {volunteerNeeds.reduce((sum, need) => sum + (need.signupOpen ? need.openCount : 0), 0)} positions currently open for signup.</p></div>
              <Button asChild><Link href={`/e/${token}/volunteer`}><HeartHandshake className="mr-1.5 size-4" />View schedule</Link></Button>
            </div>
          </Panel>
        ) : null}

        {registrationPage.showAgenda && ((agenda ?? []).length > 0 || Boolean(registrationPage.agendaIntroduction)) ? (
          <section id="agenda">
          <Panel>
            <PanelHeader title="Agenda" description={`Times shown in ${timeZoneLabel(timeZone, new Date(event.date))}, the venue\u2019s zone`} />
            {registrationPage.agendaIntroduction ? <p className="whitespace-pre-line border-t border-hairline px-5 py-4 text-sm leading-6 text-muted-foreground"><LinkedText text={registrationPage.agendaIntroduction} /></p> : null}
            {eventDays.map((day) => {
              const dayAgenda = (agenda ?? []).filter((cue) => cue.dayNumber === day.dayNumber);
              if (dayAgenda.length === 0) return null;
              return (
                <section key={day.dayNumber}>
                  {eventDays.length > 1 ? (
                    <div className="border-b border-hairline bg-surface-sunken px-5 py-2 text-xs font-semibold text-foreground">
                      {formatEventDayLabel(day)}
                    </div>
                  ) : null}
                  <ol className="divide-y divide-hairline">
                    {dayAgenda.map((cue) => (
                      <li key={cue.id} className="flex items-baseline gap-4 px-5 py-3">
                        <span data-numeric className="w-[4.5rem] shrink-0 font-mono text-xs font-semibold text-foreground">
                          {formatClockTime(cue.startTime)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-foreground">{cue.title}</span>
                          {cue.description ? (
                            <span className="block text-xs text-muted-foreground">{cue.description}</span>
                          ) : null}
                        </span>
                        {cue.duration ? (
                          <span data-numeric className="shrink-0 text-xs text-muted-foreground">
                            {cue.duration}m
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                </section>
              );
            })}
            {(agenda ?? []).length === 0 ? <p className="border-t border-hairline px-5 py-4 text-sm text-muted-foreground">Detailed times will appear here when the schedule is ready.</p> : null}
          </Panel>
          </section>
        ) : null}

        {registrationPage.showSpeakers && registrationPage.speakers.length > 0 ? (
          <section id="speakers" className="border-t border-black/10 pt-12 md:pt-16">
            <p className="text-xs font-black uppercase tracking-[0.18em]" style={{ color: registrationPage.accentColor }}>Featured speakers</p>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">Meet the people taking the stage</h2>
            <div className="mt-8 grid gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
              {registrationPage.speakers.map((speaker) => (
                <article key={speaker.id}>
                  {speaker.photoUrl ? <img src={speaker.photoUrl} alt={speaker.name} className="aspect-[4/3] w-full rounded-2xl object-cover" /> : <div className="grid aspect-[4/3] w-full place-items-center rounded-2xl bg-black/5"><Users className="size-10 text-slate-400" aria-hidden="true" /></div>}
                  <h3 className="mt-4 font-bold text-slate-950">{speaker.name}</h3>
                  {speaker.title ? <p className="mt-1 text-sm text-slate-600">{speaker.title}</p> : null}
                  {speaker.organization ? <p className="text-sm text-slate-500">{speaker.organization}</p> : null}
                  {speaker.bio ? <p className="mt-3 text-sm leading-6 text-slate-600">{speaker.bio}</p> : null}
                </article>
              ))}
            </div>
          </section>
        ) : null}

        {registrationPage.showSponsors && sponsors.length > 0 ? (
          <section id="sponsors" className="border-t border-black/10 pt-12 md:pt-16">
            <p className="text-xs font-black uppercase tracking-[0.18em]" style={{ color: registrationPage.accentColor }}>Sponsors</p>
            <h2 className="mt-3 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">Thank you to our sponsors</h2>
            <div className="mt-8 flex flex-wrap items-center gap-x-12 gap-y-8">
              {sponsors.map((sponsor) => sponsor.logoUrl ? <img key={sponsor.companyName} src={sponsor.logoUrl} alt={sponsor.companyName} className="h-12 w-40 object-contain grayscale" /> : <span key={sponsor.companyName} className="text-lg font-bold text-slate-500">{sponsor.companyName}</span>)}
            </div>
          </section>
        ) : null}

        <section aria-label="Bottom RSVP banner" className={cn("relative isolate overflow-hidden rounded-3xl bg-[#17130a] text-white", footerBackdrop && "bg-cover bg-center")} style={footerBackdrop ? { backgroundImage: `url(${footerImage})` } : undefined}>
          <div className="absolute inset-0 -z-10 bg-black/60" aria-hidden="true" />
          <div className="flex flex-col gap-7 px-7 py-12 sm:flex-row sm:items-center sm:justify-between sm:px-10">
            <div>{footerImage && !footerBackdrop ? <img src={footerImage} alt="Event logo" className="mb-4 max-h-16 max-w-40 rounded-lg bg-white object-contain p-2" /> : null}<p className="text-xs font-black uppercase tracking-[0.18em]" style={{ color: registrationPage.accentColor }}>Be part of it</p><h2 className="mt-3 max-w-xl text-3xl font-extrabold tracking-tight sm:text-4xl">{registrationPage.headline || event.title}</h2></div>
            <RegistrationButton href={registrationHref} label={onSale.length > 0 || registrationPage.paymentUrl ? "View registration" : "RSVP"} />
          </div>
        </section>
      </div>
    </PublicFrame>
  );
}

export function PublicEventInfoPage({ token, pageId }: { token: string; pageId: string }) {
  const { data: shared, isLoading, isError, error, refetch } = useEventByShareToken(token);
  const event = shared?.event ?? null;
  const invitationToken = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("invite");
  if (isLoading) return <PublicFrame><LoadingRows rows={4} /></PublicFrame>;
  if (isError && !shared) return <PublicFrame><ErrorNotice error={error} title="Couldn't load this event" onRetry={() => void refetch()} /></PublicFrame>;
  if (!event) return <EventNotFound />;
  const settings = normalizeRegistrationPage(event.registrationPage);
  const page = settings.infoPages.find((candidate) => candidate.id === decodeURIComponent(pageId));
  if (!page) return <EventNotFound />;
  return (
    <PublicFrame event={event} wide shared={shared ?? undefined} token={token} invitationToken={invitationToken} activeInfoPageId={page.id}>
      <div className="mx-auto max-w-4xl px-6 py-12 md:py-20">
        <Link href={invitationAwarePath(`/e/${token}`, invitationToken)} className="text-sm font-semibold text-slate-600 hover:text-slate-950">← Back to {event.title}</Link>
        <p className="mt-10 text-xs font-black uppercase tracking-[0.18em]" style={{ color: settings.accentColor }}>{page.navLabel}</p>
        <h1 className="mt-3 text-4xl font-extrabold leading-tight tracking-tight text-slate-950 sm:text-6xl">{page.title}</h1>
        <div className="whitespace-pre-line mt-8 rounded-3xl border border-black/10 bg-white p-6 text-base leading-8 text-slate-700 shadow-sm sm:p-10 sm:text-lg"><LinkedText text={page.body || "More details will be added here soon."} /></div>
        <div className="mt-8"><Button asChild size="lg"><Link href={`${invitationAwarePath(`/e/${token}`, invitationToken)}#register`}>RSVP for this event<ArrowRight className="ml-1.5 size-4" aria-hidden="true" /></Link></Button></div>
      </div>
    </PublicFrame>
  );
}

export function PublicRegistrationPage({ token, segment }: { token: string; segment: string }) {
  const { data: shared, isLoading, isError, error: loadError, refetch } = useEventByShareToken(token);
  const register = usePublicRegistration();
  const invitationToken = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("invite");
  const recoveryKey = `beebizy:rsvp:${token}:${segment}:${invitationToken ?? "public"}`;
  const [draft, setDraft] = useState(() => {
    try {
      return recoverPublicRsvpDraft(JSON.parse(localStorage.getItem(recoveryKey) ?? "null"));
    } catch { /* Manual entry remains available when device storage is blocked. */ }
    return recoverPublicRsvpDraft(null);
  });
  const [storageFailed, setStorageFailed] = useState(false);
  const [result, setResult] = useState<PublicRegistrationResult | null>(null);
  const [rsvpError, setRsvpError] = useState<string | null>(null);
  useEffect(() => {
    try {
      if (result) localStorage.removeItem(recoveryKey);
      else localStorage.setItem(recoveryKey, JSON.stringify(draft));
      setStorageFailed(false);
    } catch { setStorageFailed(true); }
  }, [draft, recoveryKey, result]);
  const { firstName, lastName, email, organization, answers, additionalGuests = [] } = draft;
  const settings = pageAtApparelCutoff(normalizeRegistrationPage(shared?.event?.registrationPage), shared?.apparelSettings);
  let decodedSegment = segment;
  try { decodedSegment = decodeURIComponent(segment); } catch { /* Match the supplied label if it contains a literal percent sign. */ }
  const selectedSegment = settings.registrationTypes.find(item => item.toLowerCase() === decodedSegment.toLowerCase());
  if (isLoading) return <PublicFrame><LoadingRows rows={4} /></PublicFrame>;
  if (isError && !shared) return <PublicFrame>
    <ErrorNotice error={loadError} title="Registration is temporarily unavailable" onRetry={() => void refetch()} />
  </PublicFrame>;
  if (!shared?.event || !selectedSegment) return <EventNotFound />;
  const confirmation = rsvpConfirmationCopy(settings, shared.event.title, selectedSegment);
  if (result) return <PublicFrame event={shared.event} shared={shared}><Panel className="p-8 text-center"><span className="mx-auto grid size-11 place-items-center rounded-xl bg-success-tint text-success-text"><Check aria-hidden="true" className="size-5" /></span><h1 className="mt-3 break-words text-lg font-semibold text-foreground">{confirmation.title}</h1><p className="mt-1 whitespace-pre-wrap break-words text-sm text-muted-foreground"><LinkedText text={confirmation.message} /></p>{result.additionalGuests?.length ? <p role="status" className="mt-3 text-sm font-medium">{result.additionalGuests.length + 1} people confirmed: {[`${firstName.trim()} ${lastName.trim()}`, ...result.additionalGuests.map(guest => guest.name)].join(", ")}.</p> : null}<p className="mt-3 text-sm text-muted-foreground">{result.confirmationEmailStatus === "sent" ? `A confirmation email was sent to ${email.trim()}.` : `Your place is confirmed, but we could not send the confirmation email to ${email.trim()}. Please save this event link.`}</p><div className="mt-4 flex flex-wrap justify-center gap-2">{result.agendaPath?<Button asChild><Link href={result.agendaPath}>Choose my conference sessions</Link></Button>:null}{settings.paymentUrl ? <Button asChild size="sm"><a href={settings.paymentUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 size-4" />Continue to payment</a></Button> : null}<Button asChild variant="outline" size="sm"><Link href={`/e/${token}`}>Back to the event</Link></Button></div></Panel></PublicFrame>;
  return <PublicFrame event={shared.event} shared={shared}><div className="space-y-6">
    <div><Link href={invitationAwarePath(`/e/${token}`, invitationToken)} className="text-xs font-medium text-muted-foreground hover:text-foreground">← {shared.event.title}</Link><h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">{selectedSegment} RSVP</h1><p className="mt-1 text-sm text-muted-foreground">Confirm your attendance. Your response goes directly to the organizer's guest list.</p></div>
    <Panel><form className="space-y-4 p-5" onSubmit={e => {
      e.preventDefault();
      setRsvpError(null);
      try {
        const [identity] = preparePublicRsvpParty(settings, { firstName, lastName, email, answers, additionalGuests });
        register.mutate({ shareToken: token, draft: { name: identity!.name, firstName: firstName.trim(), lastName: lastName.trim(), email: email.trim(), organization: settings.collectOrganization ? organization.trim() || null : null, segment: selectedSegment, invitationToken, answers, additionalGuests } }, { onSuccess: setResult, onError: caught => setRsvpError(caught.message) });
      } catch (error) { setRsvpError(error instanceof Error ? error.message : "Complete the required fields."); }
    }}><fieldset disabled={register.isPending} className="space-y-4">
      {shared.apparelSettings?.cutoffAt && Date.now() >= new Date(shared.apparelSettings.cutoffAt).getTime() ? <p className="rounded-lg bg-primary/10 p-3 text-sm">Apparel sizing has closed for production. You can still register for the event below.</p> : null}
      {draft.previousFullName ? <p className="rounded-lg bg-primary-muted p-3 text-sm">Your earlier full name is still in First name. Move your surname to Last name before confirming.</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1 text-sm font-medium">First name<Input autoComplete="given-name" value={firstName} onChange={e => setDraft(current => ({ ...current, firstName: e.target.value, previousFullName: undefined }))} required maxLength={120} /></label>
        <label className="block space-y-1 text-sm font-medium">Last name<Input autoComplete="family-name" value={lastName} onChange={e => setDraft(current => ({ ...current, lastName: e.target.value }))} required maxLength={120} /></label>
      </div>
      <label className="block space-y-1 text-sm font-medium">Email<Input type="email" autoComplete="email" value={email} onChange={e => setDraft(current => ({ ...current, email: e.target.value }))} required maxLength={320} /></label>
      {settings.collectOrganization ? <label className="block space-y-1 text-sm font-medium">Company, school, or organization <span className="font-normal text-muted-foreground">(optional)</span><Input value={organization} onChange={e => setDraft(current => ({ ...current, organization: e.target.value }))} maxLength={120} placeholder="Example: Cedar Grove School or Acme Inc." /></label> : null}
      <RsvpQuestions questions={settings.questions} answers={answers} onChange={value => setDraft(current => ({ ...current, answers: value }))} />
      {settings.maxAdditionalGuests > 0 || additionalGuests.length ? <AdditionalRsvpGuests maximum={settings.maxAdditionalGuests} guests={additionalGuests} questions={settings.questions} onChange={value => setDraft(current => ({ ...current, additionalGuests: value }))} /> : null}
      <p className="text-xs text-muted-foreground">{storageFailed ? "Device recovery is unavailable. Keep this page open until you confirm your RSVP." : "Unsubmitted answers are kept on this device. Nothing is registered until you choose Confirm RSVP."}</p>
      {rsvpError ? <p role="alert" className="rounded-lg border border-danger-border bg-danger-tint p-3 text-sm text-danger-text">{rsvpError}</p> : null}
      <Button type="submit" disabled={!firstName.trim() || !lastName.trim() || !email.trim() || register.isPending}>{register.isPending ? "Saving RSVP…" : "Confirm RSVP"}</Button>
    </fieldset></form></Panel>
  </div></PublicFrame>;
}
export function PublicVolunteerSignupPage({ token }: { token: string }) {
  const { data: shared, isLoading, isError, error: loadError, refetch } = useEventByShareToken(token);
  const signup = usePublicVolunteerSignup();
  const [needId, setNeedId] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [done, setDone] = useState(false);
  const schedule = shared?.volunteerNeeds ?? [];
  const multiDay = schedule.some((need) => need.dayNumber > 1);
  const openings = schedule.filter((need) => need.signupOpen && need.openCount > 0);
  const selected = openings.find((need) => need.id === needId);
  if (isLoading) return <PublicFrame><LoadingRows rows={4} /></PublicFrame>;
  if (isError && !shared) return <PublicFrame>
    <ErrorNotice error={loadError} title="Registration is temporarily unavailable" onRetry={() => void refetch()} />
  </PublicFrame>;
  if (!shared?.event || !normalizeRegistrationPage(shared.event.registrationPage).showVolunteerSignup) return <EventNotFound />;
  if (done && selected) return <PublicFrame event={shared.event} shared={shared}><Panel className="p-8 text-center"><span className="mx-auto grid size-11 place-items-center rounded-xl bg-success-tint text-success-text"><Check className="size-5" /></span><h1 className="mt-3 text-lg font-semibold text-foreground">Your shift is confirmed</h1><p className="mt-1 text-sm text-muted-foreground">{selected.role}, {multiDay ? `Day ${selected.dayNumber}, ` : ""}{selected.startTime}–{selected.endTime}. The organizer can now see you in the staffing plan.</p><Button asChild variant="outline" size="sm" className="mt-4"><Link href={`/e/${token}`}>Back to the event</Link></Button></Panel></PublicFrame>;
  return (
    <PublicFrame event={shared.event} shared={shared}>
      <div className="space-y-6">
        <div>
          <Link href={`/e/${token}`} className="text-xs font-medium text-muted-foreground hover:text-foreground">← {shared.event.title}</Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">Volunteer schedule</h1>
          <p className="mt-1 text-sm text-muted-foreground">See every planned shift. Open shifts can be selected below.</p>
        </div>
        {schedule.length === 0 ? (
          <Panel><EmptyState icon={HeartHandshake} title="No volunteer shifts yet" description="The organizer has not published a volunteer schedule." /></Panel>
        ) : (
          <Panel>
            <PanelHeader title="Event shifts" />
            <ul className="divide-y divide-hairline">
              {schedule.map((need) => {
                const canJoin = need.signupOpen && need.openCount > 0;
                return (
                  <li key={need.id}>
                    <label className={cn("flex items-start gap-3 px-5 py-4", canJoin && "cursor-pointer hover:bg-accent/60", needId === need.id && "bg-primary-muted/60")}>
                      <input type="radio" name="need" value={need.id} checked={needId === need.id} onChange={() => setNeedId(need.id)} className="mt-1" disabled={!canJoin} />
                      <span className="flex-1">
                        <span className="block text-sm font-semibold">{need.role}</span>
                        <span className="block text-xs text-muted-foreground">{multiDay ? `Day ${need.dayNumber} · ` : ""}{need.startTime}–{need.endTime} · {canJoin ? `${need.openCount} ${need.openCount === 1 ? "position" : "positions"} open` : need.isFull ? "Fully staffed" : "Signup closed"}{need.notes ? ` · ${need.notes}` : ""}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </Panel>
        )}
        {openings.length === 0 ? (
          <Panel><EmptyState icon={HeartHandshake} title="No open volunteer positions" description="The complete schedule is shown above, but the organizer does not have any positions open for signup right now." /></Panel>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); if (!selected) return; signup.mutate({ shareToken: token, draft: { needId: selected.id, name: name.trim(), email: email.trim(), phone: phone.trim() || null } }, { onSuccess: () => setDone(true), onError: (caught) => toast({ title: "Couldn't sign up", description: caught.message }) }); }}>
            <Panel className="grid gap-4 p-5 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-medium">Full name<Input value={name} onChange={(e) => setName(e.target.value)} required /></label>
              <label className="space-y-1 text-sm font-medium">Email<Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
              <label className="space-y-1 text-sm font-medium">Phone<Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Optional" /></label>
              <div className="flex items-end"><Button className="w-full" disabled={!selected || !name.trim() || !email.trim() || signup.isPending}>{signup.isPending ? "Confirming…" : "Confirm volunteer shift"}</Button></div>
            </Panel>
          </form>
        )}
      </div>
    </PublicFrame>
  );
}

export function PublicTicketsPage({ token }: { token: string }) {
  const { data: shared, isLoading, isError, error: loadError, refetch } = useEventByShareToken(token);
  const event = shared?.event ?? null;
  const tickets = shared?.tickets;
  const purchase = usePurchaseTickets();

  const [selected, setSelected] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [phone, setPhone] = useState("");
  const [grades, setGrades] = useState<SchoolGrade[]>([]);
  const [guestNames, setGuestNames] = useState<string[]>([""]);
  const [donationAddOn, setDonationAddOn] = useState("");
  const [benefitsDeclined, setBenefitsDeclined] = useState(false);
  const [autoChargeOptIn, setAutoChargeOptIn] = useState(false);
  const [done, setDone] = useState(false);
  const [freeOrderId, setFreeOrderId] = useState<string | null>(null);
  const checkoutOrderId = typeof window === "undefined"
    ? null
    : new URLSearchParams(window.location.search).get("checkout") === "success"
      ? new URLSearchParams(window.location.search).get("order")
      : null;
  const { data: checkoutOrder, isLoading: checkoutOrderLoading } = usePublicTicketOrderStatus(token, checkoutOrderId ?? freeOrderId);

  const onSale = useMemo(
    () => (tickets ?? []).filter((ticket) => ticket.isActive),
    [tickets],
  );
  const chosen = onSale.find((ticket) => ticket.id === selected) ?? null;
  const remaining = chosen === null ? null : chosen.quantityTotal === 0 ? null : chosen.quantityTotal - chosen.quantitySold;
  const chosenSoldOut = chosen !== null && remaining !== null && remaining <= 0;
  const maxPerOrder = chosen?.maxPerOrder ?? 10;
  const quantityLimit = chosen ? Math.max(1, Math.min(remaining ?? maxPerOrder, maxPerOrder)) : 1;
  const quantityHelp = chosenSoldOut
    ? "This ticket option is sold out. Choose another available option."
    : chosen && remaining !== null && remaining <= quantity
    ? remaining === 1
      ? "Only 1 ticket remains for this option, so another guest cannot be added."
      : `This order includes all ${remaining} remaining tickets for this option.`
    : chosen && quantity >= maxPerOrder
      ? `This ticket option allows up to ${maxPerOrder} tickets per order.`
      : "Use + to add a spouse or guest, then enter each person's full name below.";
  const changeQuantity = (requested: number) => {
    const nextQuantity = Math.max(1, Math.min(requested, quantityLimit));
    setQuantity(nextQuantity);
    setGuestNames((current) => Array.from(
      { length: nextQuantity },
      (_, index) => current[index] ?? (index === 0 ? name : ""),
    ));
  };

  if (isLoading) {
    return (
      <PublicFrame>
        <LoadingRows rows={4} />
      </PublicFrame>
    );
  }
  if (isError && !shared) return <PublicFrame>
    <ErrorNotice error={loadError} title="Registration is temporarily unavailable" onRetry={() => void refetch()} />
  </PublicFrame>;
  if (!event) return <EventNotFound />;

  if (done || checkoutOrder?.registrationConfirmed) {
    const confirmedQuantity = checkoutOrder?.quantity ?? quantity;
    return (
      <PublicFrame event={event}>
        <Panel className="p-8 text-center">
          <span className="mx-auto grid size-11 place-items-center rounded-xl bg-success-tint text-success-text">
            <Check className="size-5" aria-hidden="true" />
          </span>
          <h1 className="mt-3 text-lg font-semibold text-foreground">You're registered</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Your {confirmedQuantity === 1 ? "ticket is" : `${confirmedQuantity} tickets are`} confirmed for {event.title}.
            {contact ? ` A confirmation goes to ${contact}.` : checkoutOrder?.buyerEmailMasked ? ` A receipt is on its way to ${checkoutOrder.buyerEmailMasked}.` : " A receipt is on its way to the buyer's email."}
          </p>
          <Button asChild variant="outline" size="sm" className="mt-4">
            <Link href={`/e/${token}`}>Back to the event</Link>
          </Button>
          {checkoutOrder?.auctionAccessUrl ? <Button className="ml-2 mt-4" onClick={() => window.location.assign(checkoutOrder.auctionAccessUrl!)}>Open auction and view paddle</Button> : null}
        </Panel>
      </PublicFrame>
    );
  }

  if (checkoutOrderId) {
    const failed = !checkoutOrderLoading && (!checkoutOrder || ["failed", "refunded"].includes(checkoutOrder.status));
    return (
      <PublicFrame event={event}>
        <Panel className="p-8 text-center">
          <span className={`mx-auto grid size-11 place-items-center rounded-xl ${failed ? "bg-danger-tint text-danger-text" : "bg-primary-muted text-primary"}`}>
            <Ticket className="size-5" aria-hidden="true" />
          </span>
          <h1 className="mt-3 text-lg font-semibold text-foreground">{failed ? "Payment was not completed" : "Confirming your registration"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {failed
              ? "No registration was created. Return to the ticket page when you are ready to try again."
              : checkoutOrderLoading || checkoutOrder?.status === "pending"
                ? "Stripe is confirming the payment. This page updates automatically and will show your ticket only after the signed payment confirmation arrives."
                : "We are finishing the guest registration now. This page updates automatically."}
          </p>
          {failed ? <Button className="mt-4" onClick={() => window.location.assign(`/e/${token}/tickets`)}>Return to tickets</Button> : null}
        </Panel>
      </PublicFrame>
    );
  }

  return (
    <PublicFrame event={event}>
      <div className="space-y-6">
        <div>
          <Link href={`/e/${token}`} className="text-xs font-medium text-muted-foreground hover:text-foreground">
            ← {event.title}
          </Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground">Get tickets</h1>
        </div>

        {onSale.length === 0 ? (
          <Panel>
            <EmptyState icon={Ticket} title="Nothing on sale" description="The organizer hasn't opened ticket sales yet." />
          </Panel>
        ) : (
          <form
            className="space-y-6"
            onSubmit={(formEvent) => {
              formEvent.preventDefault();
              if (!chosen || !name.trim() || !contact.trim() || phone.replace(/\D/g, "").length < 10) {
                toast({ title: "Add your mobile number", description: "A mobile number is required for auction access and event updates." });
                return;
              }
              const names = chosen.collectGuestNames
                ? Array.from({ length: quantity }, (_, index) => (guestNames[index] || (index === 0 ? name : "")).trim())
                : [name.trim()];
              if (chosen.collectGuestNames && names.some((guestName) => !guestName)) {
                toast({ title: "Add every ticket holder", description: `Enter a full name for all ${quantity} tickets.` });
                return;
              }
              const donationAddOnCents = donationAddOn.trim() ? Math.max(0, Math.round(Number(donationAddOn) * 100)) : 0;
              purchase.mutate(
                {
                  shareToken: token,
                  ticketTypeId: chosen.id,
                  name: name.trim(),
                  contact: contact.trim(),
                  phone: phone.trim(),
                  grades,
                  quantity,
                  guestNames: names,
                  donationAddOnCents,
                  benefitsDeclined,
                  autoChargeOptIn,
                },
                {
                  onSuccess: (result) => {
                    if (result.checkoutUrl) window.location.assign(result.checkoutUrl);
                    else {
                      setFreeOrderId(result.orderId);
                      setDone(true);
                    }
                  },
                  onError: (error) => toast({ title: "Couldn't complete", description: error.message }),
                },
              );
            }}
          >
            <Panel>
              <PanelHeader title="Select a ticket option" description="Choose one option below. You will select the household quantity and enter every ticket holder next." />
              <ul className="divide-y divide-hairline">
                {onSale.map((ticket) => {
                  const left = ticket.quantityTotal === 0 ? null : ticket.quantityTotal - ticket.quantitySold;
                  const soldOut = left !== null && left <= 0;
                  return (
                    <li key={ticket.id}>
                      <label
                        className={cn(
                          "flex cursor-pointer items-start gap-3 px-5 py-4 transition-colors",
                          soldOut ? "cursor-not-allowed opacity-55" : "hover:bg-accent/60",
                          selected === ticket.id ? "bg-primary-muted/60" : "",
                        )}
                      >
                        <input
                          type="radio"
                          name="ticketType"
                          value={ticket.id}
                          disabled={soldOut}
                          checked={selected === ticket.id}
                          onChange={() => {
                            setSelected(ticket.id);
                            setQuantity(1);
                            setGuestNames([name]);
                          }}
                          className="mt-1 size-4 accent-[hsl(var(--primary))]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">{ticket.name}</span>
                            {soldOut ? <Pill tone="warning">sold out</Pill> : null}
                          </span>
                          {ticket.description ? (
                            <span className="mt-0.5 block text-xs text-muted-foreground">{ticket.description}</span>
                          ) : null}
                          {left !== null && !soldOut ? (
                            <span data-numeric className="mt-0.5 block text-xs text-muted-foreground">
                              {left} left
                            </span>
                          ) : null}
                        </span>
                        <span data-numeric className="shrink-0 text-sm font-semibold text-foreground">
                          {ticket.priceCents === 0 ? "Free" : formatMoney(ticket.priceCents)}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </Panel>

            <Panel>
              <PanelHeader title="Your details" />
              <div className="grid gap-4 p-5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="buyer-name">Full name</Label>
                  <Input
                    id="buyer-name"
                    value={name}
                    onChange={(inputEvent) => {
                      const nextName = inputEvent.target.value;
                      setGuestNames((current) => [
                        !current[0] || current[0] === name ? nextName : current[0],
                        ...current.slice(1),
                      ]);
                      setName(nextName);
                    }}
                    required
                    autoComplete="name"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="buyer-email">Email</Label>
                  <Input
                    id="buyer-email"
                    type="email"
                    value={contact}
                    onChange={(inputEvent) => setContact(inputEvent.target.value)}
                    required
                    autoComplete="email"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="buyer-phone">Mobile phone</Label>
                  <Input id="buyer-phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} required autoComplete="tel" placeholder="(408) 555-0123" />
                  <p className="text-xs text-muted-foreground">Used for auction access and important event updates.</p>
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">School connection (optional)</legend>
                  <div className="flex flex-wrap gap-2">{SCHOOL_GRADES.map((grade) => <label key={grade} className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs ${grades.includes(grade) ? "border-primary bg-primary-muted font-semibold" : "border-hairline bg-background"}`}><input type="checkbox" className="sr-only" checked={grades.includes(grade)} onChange={() => setGrades((current) => current.includes(grade) ? current.filter((item) => item !== grade) : current.length < 5 ? [...current, grade] : current)} />{grade}</label>)}</div>
                  <p className="text-xs text-muted-foreground">Choose up to five grades or community groups.</p>
                </fieldset>
                <div className="space-y-1.5">
                  <Label htmlFor="buyer-quantity">Number of tickets</Label>
                  <div className="flex items-center gap-2">
                    <Button type="button" size="icon" variant="outline" aria-label="Remove one ticket" disabled={!chosen || quantity <= 1} onClick={() => changeQuantity(quantity - 1)}><Minus className="size-4" /></Button>
                    <Input id="buyer-quantity" type="number" min={1} max={quantityLimit} value={quantity} onChange={(inputEvent) => changeQuantity(Number.parseInt(inputEvent.target.value, 10) || 1)} className="w-20 text-center font-semibold" />
                    <Button type="button" size="icon" variant="outline" aria-label="Add one ticket" disabled={!chosen || quantity >= quantityLimit} onClick={() => changeQuantity(quantity + 1)}><Plus className="size-4" /></Button>
                  </div>
                  <p className={cn("text-xs", chosenSoldOut || (remaining !== null && remaining <= quantity) ? "text-warning-text" : "text-muted-foreground")}>{quantityHelp}</p>
                  {remaining !== null ? (
                    <p data-numeric className="text-xs text-muted-foreground">
                      {remaining} available
                    </p>
                  ) : null}
                </div>
                {chosen?.collectGuestNames ? (
                  <div className="space-y-3 sm:col-span-2">
                    <div>
                      <p className="text-sm font-medium text-foreground">Ticket holder names</p>
                      <p className="text-xs text-muted-foreground">Enter the full name that should appear on each guest record.</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {Array.from({ length: quantity }, (_, index) => (
                        <div key={index} className="space-y-1.5">
                          <Label htmlFor={`ticket-holder-${index}`}>Ticket {index + 1}</Label>
                          <Input
                            id={`ticket-holder-${index}`}
                            value={guestNames[index] ?? (index === 0 ? name : "")}
                            onChange={(inputEvent) => setGuestNames((current) => Array.from(
                              { length: quantity },
                              (_, guestIndex) => guestIndex === index
                                ? inputEvent.target.value
                                : current[guestIndex] ?? (guestIndex === 0 ? name : ""),
                            ))}
                            required
                            autoComplete={index === 0 ? "name" : "off"}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {chosen ? (
                  <div className="space-y-3 sm:col-span-2">
                    {chosen.priceCents > 0 ? (
                      <div className="rounded-lg bg-surface-sunken p-3 text-sm text-muted-foreground">
                        <p><strong>Value of benefits:</strong> {formatMoney((chosen.fairMarketValueCents ?? 0) * quantity)}{chosen.benefitsDescription ? ` - ${chosen.benefitsDescription}` : ""}</p>
                        <p><strong>Estimated deductible ticket portion:</strong> {formatMoney(benefitsDeclined ? chosen.priceCents * quantity : Math.max(0, (chosen.priceCents - (chosen.fairMarketValueCents ?? 0)) * quantity))}</p>
                      </div>
                    ) : null}
                    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={benefitsDeclined} onChange={(event) => setBenefitsDeclined(event.target.checked)} className="mt-1" /><span>I decline the meal, entertainment, or other ticket benefits. The organizer will treat the ticket payment as fully deductible where allowed.</span></label>
                    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={autoChargeOptIn} onChange={(event) => setAutoChargeOptIn(event.target.checked)} className="mt-1" /><span>If I bid or give, I authorize the organizer to charge this saved payment method for my combined event bill. My card will not be charged unless I win or give.</span></label>
                    <div className="space-y-1.5"><Label htmlFor="ticket-donation-add-on">Add a fully deductible donation (optional)</Label><Input id="ticket-donation-add-on" inputMode="decimal" value={donationAddOn} onChange={(event) => setDonationAddOn(event.target.value)} placeholder="0.00" /></div>
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-5 py-4">
                <p className="text-sm text-muted-foreground">
                  Total{" "}
                  <span data-numeric className="text-base font-semibold text-foreground">
                    {chosen ? formatMoney(chosen.priceCents * quantity + (Math.round(Number(donationAddOn || 0) * 100) || 0)) : formatMoney(0)}
                  </span>
                </p>
                <Button type="submit" disabled={!chosen || chosenSoldOut || !name.trim() || !contact.trim() || purchase.isPending}>
                  <Ticket className="mr-1.5 size-4" />
                  {purchase.isPending ? "Reserving…" : chosen && chosen.priceCents > 0 ? "Continue to secure payment" : "Confirm registration"}
                </Button>
              </div>
            </Panel>
          </form>
        )}
      </div>
    </PublicFrame>
  );
}
