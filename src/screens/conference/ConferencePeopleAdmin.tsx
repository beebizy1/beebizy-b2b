import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useData } from "@/data/provider";
import { GuestDraftStatus } from "@/components/GuestDraftStatus";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import type { AgendaSession } from "@/data/attendeeAgenda";
import type { ConferenceContentRecord } from "@/data/conference";
import type { SpeakerInput } from "@/data/conferenceCommunity";

export function EventBranding({eventId}:{eventId:string}){
  const adapter=useData(),repo=adapter.conferenceWorkflow.conference;
  const query=useQuery({queryKey:['conference-brand',adapter.cacheScope,eventId],queryFn:()=>repo.content(eventId)});
  return query.data?<BrandForm eventId={eventId} record={query.data} reload={()=>void query.refetch()}/>:<p role="status">{query.error?'Branding could not load.':'Loading branding…'}</p>;
}

function BrandForm({eventId,record,reload}:{eventId:string;record:ConferenceContentRecord;reload:()=>void}){
  const adapter=useData(),cache=useQueryClient();
  const baseline={logo:record.document.logoUrl,color:record.document.accent,revision:String(record.revision)};
  const editor=usePrivateEditorDraft('conference-brand-'+eventId,baseline);
  const [notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const v=editor.state.discarded?baseline:editor.draft;
  const change=(patch:Partial<typeof baseline>)=>editor.setDraft({...v,...patch} as Record<string,string>);
  return <section><h2 className="cm-section-title">Event branding</h2>
    <p className="cm-intro">Review and publish your logo and color for the attendee app and registration page. For invitation banners, welcome text and registration questions, <a className="underline" href={`/app/events/${eventId}/share`}>open the registration designer</a>.</p><form className="cm-form cm-card" onSubmit={async e=>{
    e.preventDefault();setBusy(true);setNotice('');
    try{await editor.recovery.flush();if(editor.state.remote||Number(v.revision)!==record.revision)throw new Error('A newer draft exists. Reload the saved branding before editing.');
      await adapter.conferenceWorkflow.conference.saveContent(eventId,record.revision,{...record.document,logoUrl:v.logo,accent:v.color});
      editor.recovery.complete(editor.draft);reload();await cache.invalidateQueries({queryKey:['conference-admin',adapter.cacheScope,eventId]});setNotice('Branding saved. Use Review & publish to show it to attendees.');
    }catch(error){setNotice(error instanceof Error?error.message:'Could not save branding.');reload();}finally{setBusy(false);}
  }}><GuestDraftStatus state={editor.state} recovery={editor.recovery}/>
    <label className="cm-field">Event logo URL<input type="url" value={v.logo} onChange={e=>change({logo:e.target.value})}/></label>
    <label className="cm-field">Upload a logo<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={async e=>{const file=e.target.files?.[0];if(!file)return;setBusy(true);try{if(file.size>8*1024*1024)throw new Error('Choose an image smaller than 8 MB.');change({logo:await adapter.auction.uploadImage(file)});}catch(err){setNotice(String(err));}finally{setBusy(false);}}}/></label>
    {v.logo.startsWith('https://')?<img src={v.logo} alt="Event logo preview" style={{maxWidth:180,maxHeight:80}}/>:null}
    <label className="cm-field">Event accent color<input type="color" value={v.color} onChange={e=>change({color:e.target.value})}/>{v.color}</label>
    <div className="cm-actions"><button className="cm-primary" disabled={busy||!!editor.state.remote}>Save branding draft</button>{Number(v.revision)!==record.revision?<button type="button" className="cm-secondary" onClick={()=>editor.recovery.complete(editor.draft,baseline)}>Use saved branding</button>:null}</div>
  </form>{notice?<p role="status">{notice}</p>:null}</section>;
}

const emptySpeaker:SpeakerInput={registrationId:'',speaker:true,title:'',bio:'',photo:'',sessionIds:[]};
export function SpeakerAdmin({eventId,sessions}:{eventId:string;sessions:AgendaSession[]}){
  const adapter=useData(),repo=adapter.conferenceWorkflow;
  const [search,setSearch]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const people=useQuery({queryKey:['conference-speaker-search',adapter.cacheScope,eventId,search],queryFn:()=>repo.admin.roster(eventId,{search,status:'confirmed'})});
  const saved=useQuery({queryKey:['conference-speakers-admin',adapter.cacheScope,eventId],queryFn:()=>repo.social.speakerList(eventId)});
  const editor=usePrivateEditorDraft('conference-speaker-'+eventId,{document:JSON.stringify(emptySpeaker),name:'',original:'null'});
  const v=JSON.parse(editor.draft.document) as SpeakerInput;
  const update=(patch:Partial<SpeakerInput>)=>editor.setDraft({...editor.draft,document:JSON.stringify({...v,...patch})});
  return <section><h2 className="cm-section-title">Speaker profiles</h2><p className="cm-intro">Choose a confirmed attendee so questions and private messages reach the right person.</p>
    <form className="cm-form cm-card" onSubmit={async e=>{
      e.preventDefault();setBusy(true);setNotice('');
      try{await editor.recovery.flush();if(editor.recovery.state.remote)throw new Error('Choose which draft to keep.');
        await repo.social.publishSpeaker(eventId,v,JSON.parse(editor.draft.original));editor.recovery.complete(editor.draft);await saved.refetch();setNotice('Speaker directory updated.');
      }catch(err){setNotice(err instanceof Error?err.message:'Could not save this speaker.');await saved.refetch();}finally{setBusy(false);}
    }}><GuestDraftStatus state={editor.state} recovery={editor.recovery}/>
    {v.registrationId?<><strong>{editor.draft.name}</strong><button type="button" className="cm-secondary" onClick={()=>editor.recovery.complete(editor.draft)}>Discard draft and choose another speaker</button></>:<>
    <label className="cm-field">Find an attendee<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Name or email"/></label>
    <label className="cm-field">Attendee<select value="" disabled={!saved.data} onChange={e=>{const row=people.data?.rows.find(row=>row.registrationId===e.target.value);if(!row)return;const original=saved.data?.find(p=>p.registrationId===row.registrationId)??null;editor.setDraft({document:JSON.stringify(original??{...emptySpeaker,registrationId:row.registrationId}),name:row.name,original:JSON.stringify(original)});}}><option value="">Choose an attendee</option>{people.data?.rows.map(p=><option key={p.registrationId} value={p.registrationId}>{p.name} · {p.email}</option>)}</select></label></>}
    {v.registrationId?<><label className="cm-field">Role and organization<input value={v.title} maxLength={160} onChange={e=>update({title:e.target.value})}/></label><label className="cm-field">Speaker biography<textarea value={v.bio} maxLength={2000} onChange={e=>update({bio:e.target.value})}/></label><label className="cm-field">Photo URL<input type="url" value={v.photo} onChange={e=>update({photo:e.target.value})}/></label><fieldset><legend>Speaking at</legend>{sessions.filter(s=>s.status==='published').map(s=><label key={s.id} className="cm-check"><input type="checkbox" checked={v.sessionIds.includes(s.id)} onChange={e=>update({sessionIds:e.target.checked?[...v.sessionIds,s.id]:v.sessionIds.filter(id=>id!==s.id)})}/>{s.title}</label>)}</fieldset><label className="cm-check"><input type="checkbox" checked={v.speaker} onChange={e=>update({speaker:e.target.checked})}/>List publicly as a speaker and accept attendee messages</label><button className="cm-primary" disabled={busy||!!editor.state.remote}>Publish speaker changes</button></>:null}
    </form>{notice?<p role="status">{notice}</p>:null}{people.error||saved.error?<p role="alert">The speaker list could not load. Refresh to try again.</p>:null}</section>;
}
