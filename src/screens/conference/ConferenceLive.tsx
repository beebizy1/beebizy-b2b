import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useData } from "@/data/provider";
import type { AgendaSession, AttendeePortal, PublicAgenda } from "@/data/attendeeAgenda";
import ConferenceApp from "./ConferenceApp";
import SessionRatingDialog from "./SessionRatingDialog";
import VisitorConferenceAgenda from "./VisitorConferenceAgenda";
import "./conference.css";
function isAttendee(value:PublicAgenda|AttendeePortal):value is AttendeePortal {
  return 'attendee' in value&&'choices' in value&&'calendar' in value;
}

function readPrivateAccess(id:string):string {
  const value=new URLSearchParams(window.location.hash.slice(1)).get('access');
  if(value) {
    try {localStorage.setItem(`beebizy:conference-access:${id}`,value);window.history.replaceState(null,'',window.location.pathname+window.location.search);}catch{/* The invitation fragment remains available when device storage is disabled. */}
    return value;
  }
  try{return localStorage.getItem(`beebizy:conference-access:${id}`)??'';}catch{return '';}
}
export default function ConferenceLive({token,id}:{token?:string;id?:string}) {
  const adapter=useData(),repo=adapter.conferenceWorkflow,cache=useQueryClient();
  const [access]=useState(()=>id?readPrivateAccess(id):''),[rating,setRating]=useState<AgendaSession|null>(null);
  const key=['conference-live',adapter.cacheScope,id??token];
  const query=useQuery<AttendeePortal|PublicAgenda>({queryKey:key,queryFn:()=>id?repo.agenda.portal(id,access):repo.agenda.publicAgenda(token!),enabled:Boolean(token||access),retry:1,refetchInterval:30000,refetchIntervalInBackground:false});
  const data=query.data;
  useEffect(()=>{const previous=document.title;document.title=data?`${data.event.title} | Beebizy Conference`:'Your conference | Beebizy';return()=>{document.title=previous;};},[data?.event.title,data]);
  const ratingRepository=useMemo(()=>id&&rating?{
    get:()=>repo.conference.ratingDraft(id,access,rating.id),
    save:(draft:Parameters<typeof repo.conference.saveRatingDraft>[3])=>repo.conference.saveRatingDraft(id,access,rating.id,draft),
    submit:(revision:number)=>repo.conference.submitRating(id,access,rating.id,revision),
  }:null,[id,access,rating,repo]);
  if(id&&!access)return <div className="conference-app"><main className="conf-access-state"><img src="/beebizy-logo.png?v=20261212" alt="Beebizy"/><h1>Open your private invitation.</h1><p>The link in your email brings you straight to your own agenda. If you need another link, open the event’s Full agenda and choose My agenda.</p></main></div>;
  if(query.isPending)return <div className="conference-app"><main className="conf-access-state" role="status">Opening your conference…</main></div>;
  if(query.isError||!data)return <div className="conference-app"><main className="conf-access-state"><img src="/beebizy-logo.png?v=20261212" alt="Beebizy"/><h1>This link needs another look.</h1><p>{query.error instanceof Error?query.error.message:'This conference is not available.'}</p><button className="conf-ink-button" onClick={()=>void query.refetch()}>Try again</button></main></div>;
  const portal=isAttendee(data)?data:null;
  if(!portal)return <VisitorConferenceAgenda key={data.event.id} data={data} token={token}/>;
  const update=(next:AttendeePortal)=>{cache.setQueryData(key,next);};
  const calendarResult=new URLSearchParams(window.location.search).get('calendar');
  return <><ConferenceApp data={data} initialSection={calendarResult ? "agenda" : "home"} socialAccess={id?{id,access}:undefined} initialView={portal?.choices.some(choice=>choice.selected)?'mine':'full'} error={calendarResult==='error'?'Google Calendar could not be connected. Open Sync calendar to try again. Your agenda is still saved.':undefined}
    onRequestLink={token?async(email)=>(await repo.agenda.requestAccess(token,email)).message:undefined}
    onChoose={id?async(session,selected)=>update(await repo.agenda.choose(id,access,session.id,selected)):undefined}
    onReadUpdates={id?async(ids)=>{await repo.conference.readAnnouncements(id,access,ids);await query.refetch();}:undefined}
    onConnectGoogle={id?async()=>{const {url}=await repo.agenda.connectGoogle(id,access);window.location.assign(url);}:undefined}
    onSyncGoogle={id?async()=>update(await repo.agenda.syncGoogle(id,access)):undefined}
    onDisconnectGoogle={id?async()=>update(await repo.agenda.disconnectGoogle(id,access)):undefined}
    onDownloadCalendar={id?async()=>{const calendar=await repo.agenda.calendarFile(id,access);const url=URL.createObjectURL(new Blob([calendar],{type:'text/calendar;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download='My agenda.ics';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}:undefined}
    onRate={id?setRating:undefined}/>
    {rating&&ratingRepository?<SessionRatingDialog key={rating.id} session={rating} repository={ratingRepository} scope={id!} initial={portal?.ratings?.find(row=>row.sessionId===rating.id)} onClose={()=>setRating(null)} onSubmitted={()=>void query.refetch()}/>:null}
  </>;
}
