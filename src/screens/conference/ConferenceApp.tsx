import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import { ArrowDownToLine, ArrowRight, Bell, Bookmark, CalendarDays, CalendarPlus, Check, ChevronDown, Clock3, ExternalLink, MapPin, Plus, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { agendaDays, chosenSessions, sessionDay, sessionsOverlap, type AgendaChoice, type AgendaSession, type AttendeePortal, type PublicAgenda } from "@/data/attendeeAgenda";
import { emptyConferenceContent, streamEmbed, type ConferenceExhibitor, type ConferenceSponsor } from "@/data/conference";
import VenueMap from "./VenueMap";
import ConferenceHome from "./ConferenceHome";
import ConferenceLayout, { type ConferenceSection } from "./ConferenceLayout";
import CommunityRoom, {type SocialAccess} from "./CommunityRoom";
import "./community.css";
import SessionDetails from "./SessionDetails";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import "./conference.css";
import "./conference-blocks.css";

type Section=ConferenceSection;
interface Props {
  data:PublicAgenda|AttendeePortal;
  demo?:boolean;
  onWelcome?:()=>void;
  onOrganizer?:()=>void;
  organizerPreview?:boolean;
  socialAccess?:SocialAccess;
  initialSection?:Section;
  initialView?:"full"|"mine";
  error?:string;
  visitorChoices?:AgendaChoice[];
  entryRequestPath?:string;
  onChoose?:(session:AgendaSession,selected:boolean)=>Promise<void>;
  onRequestLink?:(email:string)=>Promise<string>;
  onReadUpdates?:(ids:string[])=>Promise<void>;
  onConnectGoogle?:()=>Promise<void>;
  onSyncGoogle?:()=>Promise<void>;
  onDisconnectGoogle?:()=>Promise<void>;
  onDownloadCalendar?:()=>Promise<void>;
  onRate?:(session:AgendaSession)=>void;
}
const isExhibitor=(item:ConferenceSponsor|ConferenceExhibitor):item is ConferenceExhibitor=>"booth" in item;
export default function ConferenceApp({data,demo=false,error,onWelcome,onOrganizer,organizerPreview=false,initialSection,socialAccess,initialView="full",visitorChoices,entryRequestPath,onChoose,onRequestLink,onReadUpdates,onConnectGoogle,onSyncGoogle,onDisconnectGoogle,onDownloadCalendar,onRate}:Props){
  const reduced=useReducedMotion();const portal="attendee" in data?data:null;
  const content=data.content??emptyConferenceContent();
  const devicePlan=!portal&&Boolean(onChoose);
  const [questionSession,setQuestionSession]=useState('');
  const [section,setSection]=useState<Section>(initialSection ?? (initialView === "mine" && demo ? "agenda" : "home")),[view,setView]=useState<"full"|"mine">(initialView);
  const [day,setDay]=useState(""),[search,setSearch]=useState(""),[track,setTrack]=useState("all"),[expanded,setExpanded]=useState("");
  const [searchOpen,setSearchOpen]=useState(false);
  const [flight,setFlight]=useState<{id:number;title:string;from:{x:number;y:number};to:{x:number;y:number}}|null>(null);
  useEffect(()=>{const key=(event:KeyboardEvent)=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();setSearchOpen(open=>!open);}};const cancel=()=>setFlight(null);window.addEventListener('keydown',key);window.addEventListener('resize',cancel);document.addEventListener('visibilitychange',cancel);return()=>{window.removeEventListener('keydown',key);window.removeEventListener('resize',cancel);document.removeEventListener('visibilitychange',cancel);};},[]);
  const [busy,setBusy]=useState(""),[notice,setNotice]=useState(""),[message,setMessage]=useState("");
  const [calendarOpen,setCalendarOpen]=useState(false),[accessOpen,setAccessOpen]=useState(false),[email,setEmail]=useState(""),[accessMessage,setAccessMessage]=useState("");
  const [partner,setPartner]=useState<ConferenceSponsor|ConferenceExhibitor|null>(null),[stream,setStream]=useState<AgendaSession|null>(null);
  const [mapFocus,setMapFocus]=useState<{mapId:string;areaId:string}|null>(null);
  const sessions=useMemo(()=>data.sessions.filter(s=>s.status==='published').sort((a,b)=>a.startsAt.localeCompare(b.startsAt)),[data.sessions]);
  const days=useMemo(()=>agendaDays(data.event,sessions),[sessions,data.event]);
  const selected=useMemo(()=>chosenSessions(data.sessions,portal?.choices??visitorChoices??[]),[data.sessions,portal?.choices,visitorChoices]);
  const activeDay=days.includes(day)?day:view==='mine'&&selected.length?sessionDay(selected[0],data.event.timeZone):days[0]??"";
  const ids=new Set(selected.map(s=>s.id));const unread=portal?.announcements?.filter(a=>!a.read).length??0;
  const time=(stamp:string)=>new Intl.DateTimeFormat("en-US",{timeZone:data.event.timeZone,hour:"numeric",minute:"2-digit"}).format(new Date(stamp));
  const date=(stamp:string,options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat("en-US",{...options,timeZone:data.event.timeZone}).format(new Date(stamp));
  const dayDate=(key:string)=>new Date(`${key}T12:00:00Z`);
  const visible=(view==='mine'?selected:sessions).filter(s=>sessionDay(s,data.event.timeZone)===activeDay&&(track==='all'||s.track===track)&&[s.title,s.speaker,s.room,s.description].join(' ').toLowerCase().includes(search.toLowerCase()));
  const groups=[...new Set(visible.map(s=>s.startsAt))];
  const conflicts=selected.filter((s,i)=>selected.some((other,j)=>i!==j&&sessionsOverlap(s,other)));
  useEffect(()=>{if(!notice)return;const timer=setTimeout(()=>setNotice(""),3000);return()=>clearTimeout(timer);},[notice]);
  function myAgenda(){
    setFlight(null);setSection('agenda');setView('mine');setSearch('');setTrack('all');setMessage('');setExpanded('');
    if(selected.length&&!selected.some(session=>sessionDay(session,data.event.timeZone)===activeDay))setDay(sessionDay(selected[0],data.event.timeZone));
    if(!portal&&!onChoose)setAccessOpen(true);
  }
  useEffect(() => { window.scrollTo(0, 0); }, [section]);
  function openSection(next: Section) {
    if (next === "agenda") return fullAgenda();
    setFlight(null);
    setSection(next);
  }
  function fullAgenda(){setFlight(null);setSection('agenda');setView('full');setSearch('');setTrack('all');setExpanded('');setMessage('');}
  async function choose(session:AgendaSession,source?:HTMLElement){
    const from=source?.getBoundingClientRect();
    if(!onChoose){setMessage("Your agenda could not be opened. Please reload and try again.");return;}
    const removing=ids.has(session.id);
    const conflict=!removing&&selected.find(other=>sessionsOverlap(session,other));
    if(conflict){setMessage(`This overlaps “${conflict.title}” in My agenda. Remove that session first if you’d like to switch.`);return;}
    setBusy(session.id);setMessage("");
    try{await onChoose(session,!removing);setNotice(removing?"Removed from My agenda":devicePlan?"Added to My agenda on this device":"Added to My agenda");
      if(!removing&&from&&!reduced&&!document.hidden){
        const destination=[...document.querySelectorAll<HTMLElement>('[data-agenda-destination]')].map(node=>node.getBoundingClientRect()).find(rect=>rect.width>0&&rect.top>=0&&rect.bottom<innerHeight);
        if(destination)setFlight({id:performance.now(),title:session.title,from:{x:from.left+from.width/2-24,y:from.top+from.height/2-24},to:{x:destination.left+destination.width/2-24,y:destination.top+destination.height/2-24}});
      }
    }
    catch(e){setMessage(e instanceof Error?e.message:"Your selection couldn’t be saved. Please try again.");}
    finally{setBusy("");}
  }
  function showMap(room:string){
    for(const map of content.maps){const area=map.areas.find(a=>a.label.toLowerCase()===room.toLowerCase());if(area){setMapFocus({mapId:map.id,areaId:area.id});break;}}
    setExpanded('');setSection('map');window.scrollTo({top:0,behavior:reduced?'instant':'smooth'});
  }
  async function calendarAction(action:(()=>Promise<void>)|undefined,label:string){
    if(!action){setMessage(demo?"This is the interactive design preview. Personal calendar connections are available in a live attendee account.":"This calendar action is not available yet.");return;}
    setBusy(label);setMessage("");try{await action();}catch(e){setMessage(e instanceof Error?e.message:'Please try again.');}finally{setBusy("");}
  }
  const feed=portal?.feedPath?new URL(portal.feedPath,window.location.origin).toString():"";
  const streamUrl=stream?.streamUrl??"";const embed=streamEmbed(streamUrl);
  return <div className="conference-app" style={{'--conf-accent':content.accent} as CSSProperties}><LayoutGroup id="conference">
    {demo&&onWelcome?<div className="conf-preview-strip"><button onClick={onWelcome}>Start page</button><span>DESIGN PREVIEW · {organizerPreview?'YOUR EVENT DRAFT':'FICTIONAL EVENT'}</span><button onClick={onOrganizer}>{organizerPreview?'Back to setup':'Organizer setup'} <ArrowRight size={12}/></button></div>:null}
    <a className="conf-skip-link" href="#conference-main">Skip to content</a>
    <ConferenceLayout entryRequestPath={entryRequestPath} data={data} demo={demo} organizerPreview={organizerPreview} section={section} selected={selected} onSection={openSection} onMyAgenda={myAgenda} onSearch={()=>setSearchOpen(true)} onPartner={setPartner} onCalendar={()=>setCalendarOpen(true)}>
      {section === "home" && <ConferenceHome data={data} saved={selected.length} unread={unread} onSection={openSection} onMyAgenda={myAgenda} />}
      {section==='agenda'?<main id="conference-main" className="conf-workspace" data-view={view}>
        {devicePlan&&view==='mine'?<p className="conf-device-note">Saved on this device. This plan does not reserve a seat.</p>:null}
        <section className="conf-agenda-controls" aria-label="Plan your day">
          <div className="conf-agenda-head"><div className="conf-toggle" aria-label="Agenda view">{(['full','mine'] as const).map(v=><button key={v} className={view===v?'active':''} aria-pressed={view===v} data-agenda-destination={v==='mine'?"":undefined} onClick={()=>v==='mine'?myAgenda():fullAgenda()}>{view===v?<motion.span className="conf-toggle-active" layoutId="agenda-view" transition={reduced?{duration:0}:{type:'spring',stiffness:500,damping:40}}/>:null}<span>{v==='full'?'Full agenda':'My agenda'}</span>{v==='mine'?<span className="conf-choice-count">{selected.length}</span>:null}</button>)}</div></div>
          <div className="conf-day-search"><div className="conf-days" aria-label="Event days">{days.map(key=><button key={key} className={`conf-day ${key===activeDay?'active':''}`} aria-pressed={key===activeDay} onClick={()=>{setFlight(null);setDay(key);setExpanded("");}}><span className="conf-day-number">{new Intl.DateTimeFormat('en',{day:'numeric',timeZone:'UTC'}).format(dayDate(key))}{key===activeDay?<motion.svg className="conf-day-ink" viewBox="0 0 60 54" aria-hidden="true"><motion.path d="M10 13C21 2 46 3 52 19C58 37 36 51 17 44C2 39 3 19 16 11" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" initial={reduced?false:{pathLength:0}} animate={{pathLength:1}} transition={{duration:.36,ease:[.22,1,.36,1]}}/></motion.svg>:null}</span><span className="conf-day-copy">{new Intl.DateTimeFormat('en',{weekday:'long',timeZone:'UTC'}).format(dayDate(key))}<br/>{new Intl.DateTimeFormat('en',{month:'long',timeZone:'UTC'}).format(dayDate(key))}</span></button>)}</div><label className="conf-search"><Search size={14}/><input aria-label="Search sessions, speakers or rooms" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Filter this day…"/></label></div>
          <div className="conf-filter-bar"><span>{visible.length} {visible.length===1?'session':'sessions'}{view==='mine'?' in your day':' to explore'} · {new Intl.DateTimeFormat('en',{weekday:'long',timeZone:'UTC'}).format(dayDate(activeDay||'2027-01-01'))}</span><select aria-label="Filter by track" value={track} onChange={e=>setTrack(e.target.value)}><option value="all">All tracks</option>{[...new Set(sessions.map(s=>s.track).filter(Boolean))].map(t=><option key={t}>{t}</option>)}</select></div>
        </section>
          {error||message?<div className="conf-message" role="alert">{error||message}</div>:null}
          {conflicts.length?<div className="conf-message" role="status">The organizer changed a session time. Some choices in My agenda now overlap. Review your selections before the event.</div>:null}
          {!visible.length?<div className="conf-empty"><Bookmark size={27} className="mx-auto mb-3"/>{view==='mine'?<>No saved sessions for this day.<br/><button className="conf-text-button" onClick={fullAgenda}>Explore the Full agenda <ArrowRight size={13}/></button></>:search||track!=='all'?<>No sessions match this search.<br/>Try another day, track, or keyword.</>:<>No sessions have been announced for this day yet.<br/>Choose another day to keep exploring.</>}</div>:null}
          <motion.div layout={!reduced}>{groups.map(stamp=><section key={stamp} className="conf-time-group" aria-label={`Sessions at ${time(stamp)}`}><div className="conf-time-column">{time(stamp).replace(/ [AP]M/,'')}<small>{time(stamp).includes('PM')?'PM':'AM'}</small></div><div className="conf-session-list">{visible.filter(s=>s.startsAt===stamp).map(session=>{
            const added=ids.has(session.id),open=expanded===session.id,full=session.capacity!==null&&session.reserved>=session.capacity;
            return <motion.article key={session.id} layout={reduced?false:"position"} className={`conf-session-entry ${added?'selected':''} ${open?'is-open':''}`} onKeyDown={event=>{if(event.key==='Escape'&&open){event.stopPropagation();setExpanded('');document.querySelector<HTMLElement>(`[data-session-open="${CSS.escape(session.id)}"]`)?.focus();}}} transition={{layout:{type:'spring',stiffness:390,damping:37}}}>
              <div className="conf-session-track"><span className="conf-track-dot"/>{session.track||'Conference session'}{added?<span className="conf-saved-marker"><Check size={11}/>Saved</span>:null}</div>
              <button className="conf-session-title" data-session-open={session.id} aria-label={session.title} aria-expanded={open} aria-controls={`detail-${session.id}`} onClick={()=>setExpanded(open?'':session.id)}><motion.span layoutId={`session-title-${session.id}`} layout="position">{session.title}</motion.span><span className="conf-details-hint" aria-hidden="true">{open?'Hide details':'View details'}<ChevronDown size={14}/></span></button>
              {!open&&session.description?<p className="conf-session-summary">{session.description}</p>:null}
              <motion.button className={`conf-add ${added?'selected':''}`} aria-label={`${added?'Remove':'Add'} ${session.title} ${added?'from':'to'} My agenda`} aria-pressed={added} disabled={Boolean(busy)||(!added&&full)} onClick={event=>void choose(session,event.currentTarget)} whileTap={reduced?{}:{scale:.97}}><AnimatePresence initial={false} mode="wait"><motion.span key={busy===session.id?'saving':added?'added':'add'} initial={reduced?false:{opacity:0,rotate:-60,scale:.6}} animate={{opacity:1,rotate:0,scale:1}} exit={reduced?{}:{opacity:0,scale:.6}} transition={{duration:.13}}>{busy===session.id?<span className="text-[9px]">…</span>:added?<Check size={14}/>:<Plus size={15}/>}</motion.span></AnimatePresence><span className="conf-add-label">{busy===session.id?'Saving…':added?'Added to my agenda':full?'Fully booked':'Add to my agenda'}</span></motion.button>
              <div className="conf-session-meta"><span><Clock3 size={11}/>{time(session.startsAt)} - {time(session.endsAt)}</span>{session.room?<button onClick={()=>showMap(session.room)}><MapPin size={11}/>{session.room}</button>:null}{full&&!added?<span>Fully booked</span>:session.capacity!==null?<span>{Math.max(0,session.capacity-session.reserved)} places left</span>:null}</div>
              {session.speaker?<div className="conf-session-person">With {session.speaker}</div>:null}
              {open?<button className="conf-text-button" onClick={()=>{setQuestionSession(session.id);setSection('questions');}}>Panel Q&amp;A</button>:null}
              <AnimatePresence initial={false}>{open?<SessionDetails session={session} onClose={()=>{setExpanded('');document.querySelector<HTMLElement>(`[data-session-open="${CSS.escape(session.id)}"]`)?.focus();}} onMap={()=>showMap(session.room)} onRate={onRate&&added&&(demo||Date.parse(session.startsAt)<=Date.now())?()=>onRate(session):undefined} onWatch={()=>setStream(session)}/>:null}</AnimatePresence>

            </motion.article>;
          })}</div></section>)}</motion.div>

      </main>:null}
      {section==='sponsors'||section==='exhibitors'?<main className="conf-section-page"><h1>{section==='sponsors'?'Sponsors':'Exhibitors'}</h1><p className="conf-section-intro">{section==='sponsors'?'Meet the organizations supporting this event.':'Explore exhibitor booths and find them on the venue map.'}</p><div className="conf-directory">{(section==='sponsors'?content.sponsors:content.exhibitors).map(item=><article className="conf-directory-entry" key={item.id}>{item.logoUrl?<img src={item.logoUrl} alt={item.name} className="mb-6 h-14 max-w-44 object-contain"/>:<div className="conf-directory-name">{item.name}</div>}<div className="conf-directory-tier">{item.tier}</div>{isExhibitor(item)&&item.booth?<span className="conf-booth-tag">Booth {item.booth}</span>:null}<p>{item.description}</p><div className="mt-auto flex flex-wrap gap-2"><button className="conf-outline-button" onClick={()=>setPartner(item)}>Meet {item.name} <ArrowRight size={12}/></button>{isExhibitor(item)&&item.mapId?<button className="conf-outline-button" onClick={()=>{setMapFocus({mapId:item.mapId,areaId:item.areaId});setSection('map');}}><MapPin size={12}/>Find booth</button>:null}</div></article>)}</div>{!(section==='sponsors'?content.sponsors:content.exhibitors).length?<div className="conf-empty">The organizer will share {section} here soon.</div>:null}</main>:null}
      {section==='map'?<main className="conf-section-page"><h1>Venue map</h1><p className="conf-section-intro">{content.venueName?`${content.venueName}. `:''}Session rooms, partner booths, and the little things in between.</p><VenueMap maps={content.maps} focus={mapFocus}/></main>:null}
      {section==='updates'?<main className="conf-section-page"><div className="flex flex-wrap items-start justify-between gap-4"><div><h1>Event updates</h1><p className="conf-section-intro">Schedule changes and announcements, together in one place.</p></div>{unread&&onReadUpdates?<button className="conf-outline-button" onClick={()=>void onReadUpdates(portal!.announcements!.filter(a=>!a.read).map(a=>a.id)).catch(e=>setMessage(String(e)))}>Mark all as read <Check size={12}/></button>:null}</div>{!portal?<div className="conf-empty">Open your private attendee link to see event updates.<br/>{onRequestLink?<button className="conf-outline-button mt-4" onClick={()=>setAccessOpen(true)}>Recover my registered agenda <ArrowRight size={12}/></button>:null}</div>:!portal.announcements?.length?<div className="conf-empty">You’re all caught up. Event announcements will appear here.</div>:portal.announcements.map(a=><article className="conf-update" key={a.id}><span className="conf-update-icon"><Bell size={15}/></span><div><h2>{a.title}{!a.read?<span className="conf-unread" aria-label="Unread"/>:null}</h2><p>{a.body}</p></div><time>{date(a.publishedAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time></article>)}</main>:null}

      {(section==='speakers'||section==='community'||section==='questions'||section==='networking'||section==='inbox')?<CommunityRoom page={section} sessions={sessions} token={entryRequestPath?.split('/')[2]} auth={socialAccess} selectedSession={questionSession} onPage={setSection} registrationPath={data.event.registrationPath}/>:null}
    </ConferenceLayout>
    <AnimatePresence>{notice?<motion.div className="conf-toast" role="status" initial={reduced?false:{opacity:0,y:8}} animate={{opacity:1,y:0}} exit={{opacity:0}}><Check size={15}/>{notice}</motion.div>:null}</AnimatePresence>
    <AnimatePresence>{flight?<motion.div key={flight.id} aria-hidden="true" className="conf-flight" initial={{x:flight.from.x,y:flight.from.y,opacity:0,scale:.6}} animate={{x:[flight.from.x,(flight.from.x+flight.to.x)/2,flight.to.x],y:[flight.from.y,Math.min(flight.from.y,flight.to.y)-35,flight.to.y],opacity:[0,1,0],scale:[.6,.85,.2]}} transition={{duration:.64,times:[0,.55,1],ease:[.22,1,.36,1]}} onAnimationComplete={()=>setFlight(current=>current?.id===flight.id?null:current)}><span className="conf-bee"/></motion.div>:null}</AnimatePresence>

    <CommandDialog open={searchOpen} onOpenChange={open=>{setSearchOpen(open);if(!open)requestAnimationFrame(()=>document.querySelector<HTMLElement>('[data-conference-search]')?.focus());}}><DialogTitle className="sr-only">Find a session or explore the event</DialogTitle><DialogDescription className="sr-only">Search sessions, speakers, rooms, and conference sections.</DialogDescription><CommandInput placeholder="A session, a speaker, a place…"/><CommandList><CommandEmpty>No matches. Try another name or topic.</CommandEmpty><CommandGroup heading="Explore"><CommandItem onSelect={()=>{setSection('map');setSearchOpen(false);}}>Venue map</CommandItem><CommandItem onSelect={()=>{setSection('sponsors');setSearchOpen(false);}}>Sponsors</CommandItem><CommandItem onSelect={()=>{setSection('exhibitors');setSearchOpen(false);}}>Exhibitor booths</CommandItem></CommandGroup><CommandGroup heading="Sessions">{sessions.map(session=><CommandItem key={session.id} value={`${session.title} ${session.speaker} ${session.room} ${session.startsAt}`} onSelect={()=>{fullAgenda();setDay(sessionDay(session,data.event.timeZone));setSearchOpen(false);setExpanded(session.id);requestAnimationFrame(()=>document.querySelector<HTMLElement>(`[data-session-open="${CSS.escape(session.id)}"]`)?.scrollIntoView({block:'center',behavior:reduced?'instant':'smooth'}));}}><span className="flex min-w-0 flex-col gap-1"><span>{session.title}</span><small className="text-muted-foreground">{session.speaker} · {session.room} · {date(session.startsAt,{month:'short',day:'numeric'})}</small></span></CommandItem>)}</CommandGroup></CommandList></CommandDialog>
    <Dialog open={accessOpen} onOpenChange={setAccessOpen}><DialogContent><DialogHeader><DialogTitle>Your own little corner of the event.</DialogTitle><DialogDescription>Use the email you registered with. We’ll send a private link to your agenda. No new account or password needed.</DialogDescription></DialogHeader><form className="space-y-4" onSubmit={e=>{e.preventDefault();if(!onRequestLink)return;setBusy('access');void onRequestLink(email).then(setAccessMessage).catch(e=>setAccessMessage(e instanceof Error?e.message:'Please try again.')).finally(()=>setBusy(''));}}><label className="block space-y-2 text-sm font-medium">Registration email<input className="w-full rounded-lg border bg-background px-3 py-3 font-normal" type="email" required autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label><button className="conf-primary-button" disabled={!onRequestLink||busy==='access'} type="submit">{busy==='access'?'Sending your link…':'Email my private link'}<ArrowRight size={14}/></button>{accessMessage?<p className="conf-dialog-note" role="status">{accessMessage}</p>:null}<p className="conf-dialog-note">Not registered? <a className="underline" href={data.event.registrationPath}>Visit the event registration page.</a></p></form></DialogContent></Dialog>
    <Dialog open={calendarOpen} onOpenChange={setCalendarOpen}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Your calendar</DialogTitle><DialogDescription>Keep your selected sessions alongside the rest of your day.</DialogDescription></DialogHeader>{demo?<p className="conf-message">Design preview: calendar providers aren’t connected here. Your session choices are saved on this device.</p>:null}{portal?.calendar.connected?<p className="conf-dialog-note" role="status">{portal.calendar.error?portal.calendar.error:portal.calendar.pending?'Your sessions are saved. Google Calendar updates are pending.':portal.calendar.lastSyncedAt?`Last synced ${date(portal.calendar.lastSyncedAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}.`:'Google Calendar connected.'}</p>:null}{devicePlan?<p className="conf-dialog-note">Download your plan without entering an email. Automatic Google updates and Apple/Outlook subscriptions use the private agenda link in your registration confirmation.</p>:null}<div className="conf-calendar-actions">{portal||demo?<button className="conf-calendar-provider" disabled={Boolean(busy)||demo||!onConnectGoogle&&!onSyncGoogle||Boolean(portal&&!portal.calendar.configured)} onClick={()=>void calendarAction(portal?.calendar.connected?onSyncGoogle:onConnectGoogle,'google')}><CalendarDays size={24}/><span><strong>{portal?.calendar.connected?'Sync Google Calendar':'Connect Google Calendar'}</strong><small>{portal?.calendar.connected?portal.calendar.email:'Automatically keep your selected sessions up to date.'}</small></span><ArrowRight size={16} className="ml-auto"/></button>:null}{feed?<><a className="conf-calendar-provider" href={feed.replace(/^https?:/,'webcal:')}><CalendarPlus size={23}/><span><strong>Apple Calendar</strong><small>Subscribe to your private agenda.</small></span><ArrowRight size={16} className="ml-auto"/></a><button className="conf-calendar-provider" onClick={()=>void navigator.clipboard.writeText(feed).then(()=>setNotice('Subscription link copied')).catch(()=>setMessage('Copy the subscription link shown below.'))}><CalendarPlus size={23}/><span><strong>Outlook or another calendar</strong><small>Copy the link, then choose Add calendar → Subscribe from web.</small></span></button><input className="w-full rounded-md border p-2 text-xs" aria-label="Private calendar subscription link" value={feed} readOnly onFocus={e=>e.currentTarget.select()}/></>:demo?<><button className="conf-calendar-provider" disabled><CalendarPlus size={23}/><span><strong>Apple Calendar</strong><small>Subscribe to your private agenda in the live app.</small></span></button><button className="conf-calendar-provider" disabled><CalendarPlus size={23}/><span><strong>Outlook Calendar</strong><small>Subscribe from web with your private calendar link.</small></span></button></>:null}<button className="conf-calendar-provider" disabled={!onDownloadCalendar||demo||Boolean(busy)||!selected.length} onClick={()=>void calendarAction(onDownloadCalendar,'download')}><ArrowDownToLine size={22}/><span><strong>Download a calendar file</strong><small>A one-time copy of your selected sessions.</small></span></button></div><p className="conf-dialog-note">Apple and Outlook refresh subscriptions on their own schedule. Keep your subscription link private. Google sync only manages sessions added by Beebizy.</p>{portal?.calendar.connected&&onDisconnectGoogle?<button className="text-left text-xs underline" onClick={()=>void calendarAction(onDisconnectGoogle,'disconnect')}>Disconnect Google. Existing entries stay in Google; future updates stop.</button>:null}{message?<p className="conf-message" role="alert">{message}</p>:null}</DialogContent></Dialog>
    <Dialog open={Boolean(partner)} onOpenChange={open=>!open&&setPartner(null)}><DialogContent><DialogHeader><DialogTitle>{partner?.name}</DialogTitle><DialogDescription>{partner?.tier}</DialogDescription></DialogHeader>{partner?.logoUrl?<img className="h-20 max-w-60 object-contain" src={partner.logoUrl} alt={partner.name}/>:null}<p className="text-sm leading-7 text-muted-foreground">{partner?.description}</p>{partner&&isExhibitor(partner)?<p className="text-sm font-semibold">Booth {partner.booth}</p>:null}{partner?.website?<a className="conf-outline-button w-fit" href={partner.website} target="_blank" rel="noreferrer">Visit website <ExternalLink size={13}/></a>:null}</DialogContent></Dialog>
    <Dialog open={Boolean(stream)} onOpenChange={open=>!open&&setStream(null)}><DialogContent className="max-w-4xl"><DialogHeader><DialogTitle>{stream?.title}</DialogTitle><DialogDescription>{stream?.speaker} · {stream?`${time(stream.startsAt)} - ${time(stream.endsAt)}`:''}</DialogDescription></DialogHeader>{embed?<iframe className="aspect-video w-full rounded-lg border-0" src={embed} title={`${stream?.title} livestream`} allow="fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/>:null}{streamUrl?<a className="conf-outline-button w-fit" href={streamUrl} target="_blank" rel="noreferrer">{embed?'Open stream in a new tab':'Join the virtual session'}<ExternalLink size={13}/></a>:<p className="conf-dialog-note">The organizer hasn’t shared a stream link yet.</p>}</DialogContent></Dialog>

  </LayoutGroup></div>;
}
