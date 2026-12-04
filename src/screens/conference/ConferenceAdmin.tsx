import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowRight, Check, Plus } from "lucide-react";
import { useData } from "@/data/provider";
import { DataError } from "@/data/adapter";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import { GuestDraftStatus } from "@/components/GuestDraftStatus";
import { blankConferenceSetup, conferenceSetupSchema, setupAttendeePreview, type ConferenceSetupDraft } from "@/data/conferenceSetup";
import type { ConferenceWorkspace } from "@/data/conferenceWorkflow";
import type { AttendeePortal } from "@/data/attendeeAgenda";
import ConferenceSetup from "./ConferenceSetup";
import ConferenceExtras from "./ConferenceExtras";
import ConferenceApp from "./ConferenceApp";
import ConferenceDashboard from "./ConferenceDashboard";
import ConferenceInvitations from "./ConferenceInvitations";
import { ConferenceStaffAccess } from "./ConferenceAdminAccess";
import "./conference.css";
import "./conference-admin.css";

const stamp=(draft:ConferenceSetupDraft)=>JSON.stringify({...draft,step:0});
export default function ConferenceAdmin({id,section}:{id?:string;section?:string}) {
  const adapter=useData(),repo=adapter.conferenceWorkflow;
  const identity=useQuery({queryKey:['conference-identity',adapter.cacheScope],queryFn:()=>adapter.me(),enabled:adapter.kind==='postgres',retry:false});
  const list=useQuery({queryKey:['conferences',adapter.cacheScope],queryFn:()=>repo.list(),enabled:!id,retry:false});
  const current=useQuery({queryKey:['conference-admin',adapter.cacheScope,id],queryFn:()=>repo.get(id!),enabled:Boolean(id&&id!=='new'),retry:false});
  if(adapter.kind!=='postgres')return <div className="conference-app"><main className="conf-access-state"><h1>Use your organization account.</h1><p>Conference publishing, invitations, and attendee calendars use the live platform.</p><Link href="/login" className="conf-ink-button">Sign in</Link></main></div>;
  if(id==='new'){
    if(identity.isPending)return <p role="status" className="p-8">Checking your organization role…</p>;
    if(identity.error||!identity.data)return <p role="alert" className="p-8">Your organization role could not be checked. Reload and try again.</p>;
    if(identity.data.role==='member')return <div className="conf-manager"><main className="cm-card" style={{maxWidth:680,margin:'50px auto'}}><h1 className="cm-section-title">Open an assigned conference</h1><p className="cm-intro">Organization owners and admins create new conferences. You can manage the events assigned to you.</p><Link href="/conference-admin" className="cm-primary">Your conferences</Link></main></div>;
    return <ConferenceEditor key={`${adapter.cacheScope}:new`} initial={null}/>;
  }
  if(id){
    if(current.isPending)return <div className="conference-app"><main className="conf-access-state" role="status">Opening your conference…</main></div>;
    if(current.error instanceof DataError&&current.error.code==='permission-denied')return <ConferenceStaffAccess eventId={id} onApproved={()=>void current.refetch()}/>;
    if(current.error||!current.data)return <div className="conference-app"><main className="conf-access-state" role="alert">{current.error instanceof Error?current.error.message:'Conference not found.'}<br/><Link href="/conference-admin" className="conf-text-button">All conferences</Link></main></div>;
    return section==='setup'?<ConferenceEditor key={`${adapter.cacheScope}:${id}`} initial={current.data}/>:<ConferenceDashboard record={current.data} section={section}/>;
  }
  const canCreate=identity.data?.role==='owner'||identity.data?.role==='admin';
  return <div className="conf-manager"><header className="cm-topbar"><img src="/beebizy-logo.png" alt="Beebizy"/><div><Link href="/organizations" className="cm-secondary">Switch organization</Link><Link href="/app" className="cm-secondary">Beebizy Studio</Link></div></header><main className="cm-main" style={{maxWidth:1180,margin:'auto',padding:'35px 24px 60px'}}><div className="cm-page-heading"><div><span className="cm-eyebrow">Conference admin{identity.data?.workspace?.name?` · ${identity.data.workspace.name}`:''}</span><h1>Your conferences</h1><p>Open an event to manage its sessions, attendees, updates and reports.</p></div>{canCreate?<Link href="/conference-admin/new" className="cm-primary"><Plus size={16}/>Create a conference</Link>:null}</div>
    {list.isPending?<p role="status">Loading your conferences…</p>:null}{list.error?<p className="cm-alert" role="alert">{list.error instanceof Error?list.error.message:'Could not load conferences.'}</p>:null}
    {!list.isPending&&!list.error&&!list.data?.length?<p className="cm-empty">{canCreate?'Your first event starts here. Choose Create a conference above.':'The organization owner can grant event admin access. Use the event admin link they share with you to request it.'}</p>:null}
    <section className="cm-card-grid" aria-label="Your conferences">{list.data?.map(conference=><Link key={conference.eventId} href={`/conference-admin/${conference.eventId}`} className="cm-card cm-row"><div><h2>{conference.title||'Untitled conference'}</h2><span className={`cm-badge ${conference.publishedRevision?'':'warn'}`}>{conference.publishedRevision?'Live app available':'Private draft'}</span></div><ArrowRight size={18}/></Link>)}</section>
  </main></div>;
}
function ConferenceEditor({initial}:{initial:ConferenceWorkspace|null}) {
  const adapter=useData(),repo=adapter.conferenceWorkflow,[,navigate]=useLocation();
  const [creationId]=useState(()=>crypto.randomUUID());
  const recovery=usePrivateEditorDraft(initial?`conference-${initial.eventId}`:'conference-new',{document:JSON.stringify(initial?.draft??blankConferenceSetup()),creationId,baseRevision:String(initial?.revision??0)});
  const [record,setRecord]=useState(initial),recordRef=useRef(record);recordRef.current=record;
  const [preview,setPreview]=useState<AttendeePortal|null>(null),[previewed,setPreviewed]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  let draft:ConferenceSetupDraft;
  try{draft=recovery.state.discarded&&record?record.draft:conferenceSetupSchema.parse(JSON.parse(recovery.draft.document??''));}catch{return <div className="conference-app"><main className="conf-access-state"><h1>Your draft needs recovery.</h1><GuestDraftStatus state={recovery.state} recovery={recovery.recovery}/><p>We kept your stored draft. Return to the organizer home and open the saved conference again.</p><Link href="/conference-admin" className="conf-text-button">All conferences</Link></main></div>;}
  const baseRevision=recovery.state.discarded?record?.revision??0:Number(recovery.draft.baseRevision??record?.revision??0);
  const stale=Boolean(record&&baseRevision!==record.revision);
  function change(next:ConferenceSetupDraft){recovery.setDraft({...recovery.draft,baseRevision:recovery.state.discarded?String(recordRef.current?.revision??0):(recovery.draft.baseRevision??String(recordRef.current?.revision??0)),document:JSON.stringify(next)});setError('');}
  async function persist(next:ConferenceSetupDraft) {
    if(recordRef.current&&baseRevision!==recordRef.current.revision)throw new Error('A newer version was saved since you started this draft. Choose the saved version or review your recovered changes below.');
    const values:Record<string,string>={...recovery.draft,baseRevision:String(baseRevision),document:JSON.stringify(next)};recovery.setDraft(values);await recovery.recovery.flush();
    if(recovery.recovery.state.remote)throw new Error('Choose which recovered draft to keep before continuing.');
    if(recovery.recovery.state.message.includes('failed'))throw new Error('Your draft is kept on this device. Retry saving before continuing.');
    const latest=conferenceSetupSchema.parse(JSON.parse(recovery.recovery.state.values.document));
    if(!recordRef.current) {
      const created=await repo.create(latest,values.creationId||creationId);
      recovery.recovery.complete(values,{document:JSON.stringify(blankConferenceSetup()),creationId:crypto.randomUUID(),baseRevision:'0'});
      navigate(`/conference-admin/${created.eventId}/setup`);return created;
    }
    const current=recordRef.current;
    const saved=await repo.save(current.eventId,current.revision,latest).catch(async reason=>{
      if(reason instanceof DataError&&reason.code==='conflict'){
        const newer=await repo.get(current.eventId);
        recordRef.current=newer;setRecord(newer);setPreviewed('');
      }
      throw reason;
    });
    recordRef.current=saved;setRecord(saved);recovery.recovery.complete(values,{...values,baseRevision:String(saved.revision)});return saved;
  }
  async function showPreview() {
    setBusy(true);setError('');
    try {
      // Preview the copy the organizer is looking at. Previewing never writes it over a newer version.
      const result=setupAttendeePreview(draft);
      if(record){
        const latest=await repo.get(record.eventId);
        const extras=await repo.conference.content(record.eventId);
        recordRef.current=latest;setRecord(latest);
        result.event={...result.event,id:latest.eventId,registrationPath:`/conference-admin/${latest.eventId}`};
        result.sessions=result.sessions.map(session=>({...session,eventId:latest.eventId}));
        result.content={...result.content!,maps:extras.document.maps,exhibitors:extras.document.exhibitors,accent:extras.document.accent,supportEmail:extras.document.supportEmail};
      }
      setPreview(result);setPreviewed(stamp(draft));window.scrollTo(0,0);
    }
    catch(error){setError(error instanceof Error?error.message:'The preview could not open. Your draft is kept.');}finally{setBusy(false);}
  }
  if(preview)return <ConferenceApp data={preview} demo organizerPreview onWelcome={()=>setPreview(null)} onOrganizer={()=>setPreview(null)} onChoose={async(session,selected)=>setPreview(current=>current?{...current,choices:[...current.choices.filter(choice=>choice.sessionId!==session.id),{sessionId:session.id,selected,revision:1,updatedAt:new Date().toISOString()}]}:null)}/>;
  return <ConferenceSetup live onLogoUpload={file=>adapter.auction.uploadImage(file)} busy={busy} draft={draft} onChange={change} onExit={()=>navigate(record?`/conference-admin/${record.eventId}`:'/conference-admin')} exitLabel={record?'Event dashboard':'All conferences'} previewed={previewed===stamp(draft)} storageError={error} onPreview={()=>void showPreview()} onContinue={async next=>{await persist(next);return true;}} draftStatus={<><GuestDraftStatus state={recovery.state} recovery={recovery.recovery}/>{stale&&record?<div className="conf-message" role="alert"><p>You can preview your recovered copy now. Before saving or publishing, choose whether to use the newer saved event or keep editing your recovered copy.</p><div className="flex flex-wrap gap-5"><button className="conf-text-button" onClick={()=>{const values={...recovery.recovery.state.values};recovery.recovery.complete(values,{...values,document:JSON.stringify(record.draft),baseRevision:String(record.revision)});setPreviewed('');setError('');}}>Use the saved event</button><button className="conf-text-button" onClick={()=>{recovery.setDraft({...recovery.draft,document:JSON.stringify({...draft,step:3}),baseRevision:String(record.revision)});setPreviewed('');setError('Review your recovered event in the preview before publishing.');}}>Review my recovered changes</button></div></div>:null}</>} launch={<ConferenceLaunch record={record} busy={busy} onDetailsSaved={async()=>{if(!recordRef.current)return;const latest=await repo.get(recordRef.current.eventId);recordRef.current=latest;setRecord(latest);const values={...recovery.recovery.state.values};recovery.recovery.complete(values,{...values,document:JSON.stringify({...latest.draft,step:3}),baseRevision:String(latest.revision)});setPreviewed('');window.scrollTo(0,0);}} onPublish={async()=>{setBusy(true);setError('');try{const saved=await persist(draft);const published=await repo.publish(saved.eventId,saved.revision);recordRef.current=published;setRecord(published);}catch(error){setError(error instanceof Error?error.message:'Publishing failed. Your live event has not been replaced.');}finally{setBusy(false);}}}/>}/>;
}
function ConferenceLaunch({record,busy,onPublish,onDetailsSaved}:{record:ConferenceWorkspace|null;busy:boolean;onPublish:()=>Promise<void>;onDetailsSaved:()=>Promise<void>}) {
  const [notice,setNotice]=useState('');
  const live=Boolean(record?.publishedRevision);
  return <div className="conf-live-launch"><div className="conf-launch-state"><span>{live?<Check size={18}/>:<span>1</span>}</span><div><h3>{live?'Your conference is published.':'Publish your conference app.'}</h3><p>{live?'Attendees can see the last published agenda. Draft changes stay private until you publish again.':'Make the event and its reviewed agenda available to attendees. This does not send invitations.'}</p></div></div><button className="conf-ink-button" disabled={busy} onClick={()=>void onPublish()}>{busy?'Publishing…':live?'Publish reviewed changes':'Publish conference'}<ArrowRight size={15}/></button>
    {live&&record?<><div className="conf-launch-links"><a href={record.publicPath!} target="_blank" rel="noreferrer" className="conf-text-button">Open conference app <ArrowRight size={14}/></a><a href={record.registrationPath!} target="_blank" rel="noreferrer" className="conf-text-button">Open registration page <ArrowRight size={14}/></a><button className="conf-text-button" onClick={()=>void navigator.clipboard.writeText(new URL(record.registrationPath!,window.location.origin).toString()).then(()=>setNotice('Registration link copied.')).catch(()=>setNotice('Open the registration page and copy its address.'))}>Copy registration link</button></div>
      <div className="conf-setup-subheading"><h2>Then, invite your attendees.</h2></div>
      <ConferenceInvitations record={record}/>
      <ConferenceUpdates eventId={record.eventId}/><ConferenceExtras eventId={record.eventId} onSaved={onDetailsSaved}/>
    </>:null}{notice?<p className="conf-message" role="status">{notice}</p>:null}
  </div>;
}
function ConferenceUpdates({eventId}:{eventId:string}) {
  const adapter=useData(),repo=adapter.conferenceWorkflow.conference;
  const recovery=usePrivateEditorDraft(`conference-update-${eventId}`,{id:crypto.randomUUID(),title:'',body:''});
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const published=useQuery({queryKey:['conference-updates-admin',adapter.cacheScope,eventId],queryFn:()=>repo.announcements(eventId)});
  return <section className="conf-live-updates"><h2>Keep everyone in the loop.</h2><p>Publish an update in the attendee app. People see it while the app is open or when they return.</p><GuestDraftStatus state={recovery.state} recovery={recovery.recovery}/><form onSubmit={event=>{event.preventDefault();setBusy(true);setNotice('');void(async()=>{const values={...recovery.draft};await recovery.recovery.flush();if(recovery.recovery.state.remote)throw new Error('Resolve the recovered update draft first.');await repo.publishAnnouncement(eventId,values.id,{title:values.title,body:values.body,sessionId:null});recovery.recovery.complete(values,{id:crypto.randomUUID(),title:'',body:''});setNotice('Update published in the attendee app.');await published.refetch();})().catch(error=>setNotice(error instanceof Error?error.message:'The update was not published.')).finally(()=>setBusy(false));}}><label className="conf-setup-field">Update title<input required maxLength={200} value={recovery.draft.title} onChange={event=>recovery.setDraft({...recovery.draft,title:event.target.value})}/></label><label className="conf-setup-field">Message<textarea required rows={3} maxLength={4000} value={recovery.draft.body} onChange={event=>recovery.setDraft({...recovery.draft,body:event.target.value})}/></label><button className="conf-ink-button" disabled={busy||Boolean(recovery.state.remote)}>{busy?'Publishing…':'Publish update'}</button></form>{notice?<p className="conf-message" role="status">{notice}</p>:null}<div>{published.data?.map(update=><article key={update.id}><h3>{update.title}</h3><p>{update.body}</p></article>)}</div></section>;
}
