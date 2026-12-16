import { motion, useReducedMotion } from "framer-motion";
import { ArrowRight, CalendarDays, MapPin } from "lucide-react";
import type { AttendeePortal } from "@/data/attendeeAgenda";
import "./conference.css";

export default function ConferenceWelcome({ data, onStart, onSetup, onResume }: {
  data: AttendeePortal; onStart: () => void; onSetup: () => void; onResume?: () => void;
}) {
  const reduced = useReducedMotion();
  const date = (value: string) => new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", timeZone: data.event.timeZone }).format(new Date(value));
  return <div className="conference-app conf-welcome">
    <header className="conf-welcome-header"><img src="/beebizy-logo.png?v=20261212" alt="Beebizy"/><span>CONFERENCE DESIGN PREVIEW</span><button onClick={onSetup}>Organizer setup <ArrowRight size={14}/></button></header>
    <main className="conf-welcome-main">
      <motion.div initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .4, ease: [.22, 1, .36, 1] }}>
        <p className="conf-eyebrow">WELCOME TO {data.event.title.toUpperCase()}</p>
        <h1>A full event.<br/>A day that’s <em>yours.</em></h1>
        <p className="conf-welcome-intro">See what’s happening. Pick what interests you.<br/>We’ll keep your choices together in My agenda.</p>
        <div className="conf-welcome-facts"><span><CalendarDays size={15}/>{date(data.event.startsAt)}{data.event.endsAt ? ` - ${date(data.event.endsAt)}` : ""}</span>{data.content?.venueName ? <span><MapPin size={15}/>{data.content.venueName}</span> : null}</div>
        <div className="conf-welcome-actions"><button className="conf-ink-button" onClick={onStart}>Start with an empty agenda <ArrowRight size={17}/></button>{onResume ? <button className="conf-text-button" onClick={onResume}>Resume my saved agenda <ArrowRight size={14}/></button> : null}</div>
        <p className="conf-welcome-caption">Try the full attendee journey with a fictional event.</p>
      </motion.div>
      <ol className="conf-welcome-route" aria-label="How to build your agenda">
        {[["Choose your day", "One date at a time. All the session options."], ["Pick your sessions", "Tap Add. We’ll flag any overlapping times."], ["Open My agenda", "Your choices, times, and rooms in one place."], ["Connect your calendar", "Google, Apple, or Outlook. Your choice."]].map(([title, body], index) => <motion.li key={title} initial={reduced ? false : { opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: reduced ? 0 : .12 + index * .07, duration: .26 }}><span>{String(index + 1).padStart(2, "0")}</span><div><h2>{title}</h2><p>{body}</p></div></motion.li>)}
      </ol>
    </main>
    <footer className="conf-welcome-footer"><span>Sample data only. Calendar connections and live invitations are not enabled in this preview.</span><button className="conf-text-button" onClick={onSetup}>Building an event? Start here <ArrowRight size={14}/></button></footer>
  </div>;
}
