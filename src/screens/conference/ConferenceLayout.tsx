import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, CalendarDays, Map, MapPin, Menu, Search } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { SocialPage } from "./CommunityRoom";
import type { ReactNode } from "react";
import type { AgendaSession, AttendeePortal, PublicAgenda } from "@/data/attendeeAgenda";
import { emptyConferenceContent, type ConferenceSponsor } from "@/data/conference";

export type ConferenceSection="home"|"agenda"|"sponsors"|"exhibitors"|"map"|"updates"|SocialPage;
interface Props {
  data:PublicAgenda|AttendeePortal;
  demo:boolean;
  organizerPreview?:boolean;
  section:ConferenceSection;
  selected:AgendaSession[];
  onSection:(section:ConferenceSection)=>void;
  onMyAgenda:()=>void;
  onSearch:()=>void;
  onPartner:(partner:ConferenceSponsor)=>void;
  onCalendar:()=>void;
  entryRequestPath?:string;
  children:ReactNode;
}
export default function ConferenceLayout({data,demo,organizerPreview=false,section,selected,onSection,onMyAgenda,onSearch,onPartner,onCalendar,entryRequestPath,children}:Props){
  const reduced=useReducedMotion(),portal='attendee' in data?data:null;
  const content=data.content??emptyConferenceContent();
  const unread=portal?.announcements?.filter(a=>!a.read).length??0;
  const date=(value:string,options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('en-US',{...options,timeZone:data.event.timeZone}).format(new Date(value));
  const nav=[{id:'home',label:'Home'},{id:'agenda',label:'Agenda'},{id:'sponsors',label:'Sponsors'},{id:'exhibitors',label:'Exhibitors'},{id:'map',label:'Venue map'},{id:'updates',label:'Updates'},{id:'speakers',label:'Speakers'},{id:'community',label:'Community board'},{id:'questions',label:'Panel Q&A'},{id:'networking',label:'Networking'},{id:'inbox',label:'Private messages'}] as const;
  return <div className="conf-shell" data-section={section}>
    <header className="conf-topbar">
      <button className="conf-brand text-left" aria-label="Conference home" onClick={()=>onSection("home")}><span className="conf-brand-mark">{content.logoUrl?<img src={content.logoUrl} alt=""/>:<img src="/beebizy-logo.png?v=20261212" alt="Beebizy"/>}</span><span className="conf-brand-name">{data.event.title}<small>{date(data.event.startsAt,{year:'numeric'})}</small></span></button>
      <DropdownMenu><DropdownMenuTrigger asChild><button className="conf-event-menu"><Menu size={17}/>Event menu{unread?<span className="conf-dot-count">{unread}</span>:null}</button></DropdownMenuTrigger><DropdownMenuContent align="end" className="max-h-[78dvh] overflow-y-auto w-60 bg-white p-2 text-[#202b28]"><DropdownMenuLabel>Explore the event</DropdownMenuLabel>{nav.map(item=><DropdownMenuItem key={item.id} className="min-h-11" onSelect={()=>onSection(item.id)}>{item.label}{item.id==='updates'&&unread?<span className="ml-auto">{unread} unread</span>:null}</DropdownMenuItem>)}<DropdownMenuSeparator/>{!demo && <DropdownMenuItem asChild className="min-h-11"><a href={data.event.registrationPath}>Registration page</a></DropdownMenuItem>}{entryRequestPath?<DropdownMenuItem asChild className="min-h-11"><a href={entryRequestPath}>Request event entry</a></DropdownMenuItem>:null}<DropdownMenuItem className="min-h-11" onSelect={onMyAgenda}>My agenda</DropdownMenuItem><DropdownMenuItem className="min-h-11" onSelect={onCalendar}><CalendarDays size={16}/>Calendar options</DropdownMenuItem><DropdownMenuItem className="min-h-11" onSelect={onSearch}><Search size={16}/>Search sessions</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
    </header>
    <div className="conf-stage">
      {section!=='agenda'&&section!=='home'?<aside className="conf-editorial-rail">
        <div className="conf-rail-intro"><div className="conf-eyebrow">{demo?(organizerPreview?'PRIVATE DRAFT PREVIEW':'INTERACTIVE DESIGN PREVIEW'):'YOUR EVENT COMPANION'}</div><h1>{data.event.title}<span className="conf-event-period">.</span></h1><p>{content.tagline||"Pick the sessions that interest you. Keep your plan in My agenda."}</p><div className="conf-event-facts"><span><CalendarDays size={14}/>{date(data.event.startsAt,{month:'short',day:'numeric'})}{data.event.endsAt?` - ${date(data.event.endsAt,{month:'short',day:'numeric'})}`:''}</span>{content.venueName?<span><MapPin size={14}/>{content.venueName}</span>:null}</div></div>
        <div className="conf-sidebar" aria-label="My agenda summary">
          <div className="conf-plan-head"><div><span className="conf-eyebrow">MY AGENDA</span><h2>Your saved sessions.</h2></div><motion.span className="conf-saved-count" key={selected.length} initial={reduced?false:{opacity:.3,y:7}} animate={{opacity:1,y:0}} transition={{duration:.18}} data-agenda-destination>{String(selected.length).padStart(2,'0')}</motion.span></div>
          <div className="conf-plan-list"><AnimatePresence initial={false}>{selected.length?selected.slice(0,3).map(session=><motion.div className="conf-plan-item" key={session.id} layout={!reduced} initial={reduced?false:{opacity:0,x:12}} animate={{opacity:1,x:0}} exit={{opacity:0,x:-8}} transition={{duration:reduced?0:.26,ease:[.22,1,.36,1]}}><time>{date(session.startsAt,{hour:'numeric',minute:'2-digit'}).replace(/ [AP]M/,'')}</time><div><strong>{session.title}</strong><small>{session.room}</small></div></motion.div>):<div className="conf-plan-empty"><span className="conf-empty-route" aria-hidden="true"><i/><b/><i/></span><p>Your first pick starts a plan.<br/>Add a session from the agenda.</p></div>}</AnimatePresence></div>
          <button className="conf-plan-open" onClick={onMyAgenda}><span>{selected.length>3?`See all ${selected.length} saved sessions`:'Open My agenda'}</span><ArrowRight size={16}/></button>
          <div className="conf-plan-bottom"><span>{portal?.calendar.connected?'Google Calendar connected':'Your choices. Your calendar.'}</span><CalendarDays size={13}/></div>
        </div>
        {content.sponsors.length?<div className="conf-partners"><span className="conf-eyebrow">WITH THANKS TO OUR PARTNERS</span><div>{content.sponsors.slice(0,4).map(sponsor=><button className="conf-partner" key={sponsor.id} onClick={()=>onPartner(sponsor)}>{sponsor.logoUrl?<img src={sponsor.logoUrl} alt={sponsor.name}/>:sponsor.name}</button>)}</div></div>:null}
        <button className="conf-rail-map" onClick={()=>onSection('map')}><Map size={18} strokeWidth={1.4}/><span>Know where you’re going.<small>Explore the venue map <ArrowRight size={10}/></small></span></button>
      </aside>:null}
      <div className="conf-stage-content">{section !== "home" && <button className="conf-text-button mb-4 min-h-11" onClick={()=>onSection("home")}>← Home</button>}{children}</div>
    </div>
    <footer className="conf-footer"><span>{demo?(organizerPreview?'Private draft preview · no invitations sent':'Fictional sample event · choices saved on this device'):content.organization||data.event.title}</span><a href="https://www.beebizy.com" target="_blank" rel="noreferrer">Powered by <img src="/beebizy-logo.png?v=20261212" alt="Beebizy"/></a></footer>
  </div>;
}
