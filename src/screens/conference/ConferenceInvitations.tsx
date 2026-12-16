import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useData } from "@/data/provider";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import { GuestDraftStatus } from "@/components/GuestDraftStatus";
import type { ConferenceWorkspace } from "@/data/conferenceWorkflow";
import "./conference-admin.css";

export default function ConferenceInvitations({record,onSent}:{record:ConferenceWorkspace;onSent?:()=>void}){
  const adapter=useData(),repo=adapter.conferenceWorkflow;
  const recovery=usePrivateEditorDraft(`conference-invites-${record.eventId}`,{selected:'[]',offset:'0'});
  const [consent,setConsent]=useState(false),[sending,setSending]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
  let selected:string[]=[];let validDraft=true;
  try{selected=z.array(z.string().min(1).max(200)).max(25).parse(JSON.parse(recovery.draft.selected));}catch{validDraft=false;}
  const offset=Math.max(0,Number(recovery.draft.offset)||0);
  const audience=useQuery({queryKey:['conference-audience',adapter.cacheScope,record.eventId,offset],queryFn:()=>repo.audience(record.eventId,offset),enabled:Boolean(record.publishedRevision),refetchInterval:20000,refetchIntervalInBackground:false,retry:false});
  const eligible=new Set(audience.data?.rows.filter(row=>z.string().email().safeParse(row.email).success&&row.invitationStatus!=='sent').map(row=>row.registrationId)??[]);
  const changed=selected.some(id=>!eligible.has(id));
  const select=(ids:string[])=>{recovery.setDraft({...recovery.draft,selected:JSON.stringify(ids)});setConsent(false);setError('');};
  if(!record.publishedRevision)return <p className="cm-empty">Publish the attendee app before sending private invitations.</p>;
  return <section aria-label="Send private attendee invitations"><p className="cm-intro">Choose up to 25 confirmed attendees. Review the names, then send their personal agenda links. This sends email; publishing the agenda does not.</p><GuestDraftStatus state={recovery.state} recovery={recovery.recovery}/>
    {audience.isPending?<p role="status">Loading confirmed attendees…</p>:null}{audience.error?<p className="cm-alert" role="alert">{audience.error instanceof Error?audience.error.message:'The attendee list could not load.'}</p>:null}
    {!validDraft||changed&&!audience.isPending?<div className="cm-alert" role="alert"><p>The saved selection needs review because the attendee list changed. Your saved selection is still kept.</p><button className="cm-secondary" disabled={sending} onClick={()=>select([])}>Clear selection and choose again</button></div>:null}
    {!audience.isPending&&!audience.error&&!audience.data?.rows.length?<p className="cm-empty">No confirmed registrations yet. Share the registration page or import your attendee list first.</p>:null}
    {audience.data?.rows.some(row=>!z.string().email().safeParse(row.email).success)?<div className="cm-alert">A valid email is required for each invitation. Choose <b>Add or correct email</b> beside a name, save their details, then return here. <button type="button" className="cm-secondary" onClick={()=>void audience.refetch()}>Refresh recipients</button></div>:null}
    <div className="cm-invitation-list">{audience.data?.rows.map(row=><label key={row.registrationId}><input type="checkbox" checked={selected.includes(row.registrationId)} disabled={sending||row.invitationStatus==='sent'||!z.string().email().safeParse(row.email).success||(!selected.includes(row.registrationId)&&selected.length>=25)} onChange={event=>select(event.target.checked?[...selected,row.registrationId]:selected.filter(id=>id!==row.registrationId))}/><span><strong>{row.name}</strong><small>{row.email||'No email address'}</small>{!z.string().email().safeParse(row.email).success?<a className="underline" target="_blank" rel="noreferrer" href={`/app/events/${record.eventId}/registrations?editRegistration=${encodeURIComponent(row.registrationId)}`}>Add or correct email</a>:null}</span><span className="cm-badge neutral">{row.invitationStatus==='sent'?'Sent':row.invitationStatus==='failed'?'Failed - retry':row.invitationStatus==='sending'?'Sending':'Not sent'}</span></label>)}</div>
    <div className="cm-pagination">{offset>0?<button className="cm-secondary" disabled={sending} onClick={()=>{recovery.setDraft({selected:'[]',offset:String(Math.max(0,offset-100))});setConsent(false);}}>Previous page</button>:<span/>}{audience.data?.nextOffset!=null?<button className="cm-secondary" disabled={sending} onClick={()=>{recovery.setDraft({selected:'[]',offset:String(audience.data!.nextOffset)});setConsent(false);}}>Next page</button>:null}</div>
    <p className="cm-note">Selections are saved privately. Changing pages clears the selection for a fresh review.</p>
    <label className="cm-check"><input type="checkbox" checked={consent&&!!selected.length} disabled={sending||!selected.length} onChange={event=>setConsent(event.target.checked)}/>I reviewed these recipients and want to email their private agenda links.</label>
    <div className="cm-actions"><button className="cm-primary" disabled={sending||!consent||!selected.length||changed||!validDraft||Boolean(recovery.state.remote)} onClick={()=>{setSending(true);setNotice('');setError('');void(async()=>{
      await recovery.recovery.flush();if(recovery.recovery.state.remote)throw new Error('Resolve the recovered selection before sending.');
      const values={...recovery.recovery.state.values},ids=z.array(z.string()).min(1).max(25).parse(JSON.parse(values.selected));
      const result=await repo.invite(record.eventId,ids,true);
      setNotice(`${result.sent} invitations accepted by the email provider.${result.failed?` ${result.failed} failed; retry is available.`:''}${result.alreadySent?` ${result.alreadySent} were already sent or in progress.`:''}`);
      recovery.recovery.complete(values,{selected:'[]',offset:values.offset});setConsent(false);await audience.refetch();onSent?.();
    })().catch(error=>setError(error instanceof Error?error.message:'The invitations could not send.')).finally(()=>setSending(false));}}>{sending?'Sending invitations…':`Send ${selected.length||'selected'} private invitations`}</button></div>
    {notice?<p className="cm-notice" role="status">{notice}</p>:null}{error?<p className="cm-alert" role="alert">{error}</p>:null}
  </section>;
}
