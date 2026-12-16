import { ArrowRight, Bell, BookOpen, CalendarDays, ChevronDown, ChevronRight, CircleHelp, Handshake, Map, MapPin, Mic, Store, Users, Wifi } from "lucide-react";
import type { PublicAgenda } from "@/data/attendeeAgenda";
import { emptyConferenceContent } from "@/data/conference";
import type { ConferenceSection } from "./ConferenceLayout";
import "./conference-home.css";

interface Props {
  data: PublicAgenda;
  unread: number;
  saved: number;
  onSection: (page: ConferenceSection) => void;
  onMyAgenda: () => void;
}

export default function ConferenceHome({data, unread, saved, onSection, onMyAgenda}: Props) {
  const { event } = data;
  const content = data.content ?? emptyConferenceContent();
  const guide = content.attendeeGuide;
  const date = new Intl.DateTimeFormat("en-US", {month:"short", day:"numeric", year:"numeric", timeZone:event.timeZone});
  const start = new Date(event.startsAt);
  const end = event.endsAt ? new Date(event.endsAt) : start;
  const sections = [
    ["speakers", "Speakers", Mic],
    ["sponsors", "Sponsors", Handshake],
    ["networking", "Attendees", Users],
    ["exhibitors", "Exhibitors", Store],
    ["map", "Venue map", Map],
    ["updates", "Updates", Bell],
  ] as const;
  const details = [
    ["Know before you go", guide?.beforeArrival, BookOpen],
    ["Local guide", guide?.localGuide, MapPin],
    ["Wi-Fi", guide?.wifi, Wifi],
    ["Need help?", guide?.help, CircleHelp],
  ] as const;

  return <main className="conf-home" id="conference-main">
    <section className="conf-home-banner">
      {event.imageUrl && <img src={event.imageUrl} alt="" onError={e => { e.currentTarget.hidden = true; }} />}
      <div>
        {content.organization && <p className="conf-home-host">{content.organization}</p>}
        <h1>{event.title}</h1>
        {content.tagline && <p className="conf-home-tagline">{content.tagline}</p>}
        <div className="conf-home-facts">
          <span><CalendarDays size={17}/>{end > start ? date.formatRange(start, end) : date.format(start)}</span>
          {content.venueName && <span><MapPin size={17}/>{content.venueName}</span>}
        </div>
      </div>
    </section>
    <nav className="conf-home-actions" aria-label="Schedule">
      <button onClick={() => onSection("agenda")}>Full agenda <ArrowRight size={18}/></button>
      <button onClick={onMyAgenda}>My agenda ({saved}) <ArrowRight size={18}/></button>
    </nav>
    <div className="conf-home-columns">
      <nav aria-label="Conference directory">
        <h2>Explore the event</h2>
        {sections.map(([page, label, Icon]) =>
          <button key={page} onClick={() => onSection(page)}>
            <Icon size={19}/>{label}
            {page === "updates" && unread > 0 && <span className="conf-dot-count">{unread} unread</span>}
            <ChevronRight size={17}/>
          </button>
        )}
      </nav>
      <section>
        <h2>Plan your visit</h2>
        {details.map(([label, value, Icon]) => {
          const support = label === "Need help?" && content.supportEmail;
          if (!value?.trim() && !support && label !== "Know before you go") return null;
          return <details key={label} open={label === "Know before you go"}>
            <summary><Icon size={19}/>{label}<ChevronDown size={17}/></summary>
            <p>{value?.trim() || (label === "Know before you go" ? "Open Full agenda to see session times and rooms. Tap Add to save a session to My agenda." : "")}
              {support && <a href={`mailto:${support}`}>{support}</a>}
            </p>
          </details>;
        })}
      </section>
    </div>
  </main>;
}
