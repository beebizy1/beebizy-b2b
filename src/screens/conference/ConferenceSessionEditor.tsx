import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { GuestDraftStatus } from "@/components/GuestDraftStatus";
import { useData } from "@/data/provider";
import { usePrivateEditorDraft } from "@/hooks/usePrivateEditorDraft";
import { setupSessionDocument, setupSessionSchema, type SetupSession } from "@/data/conferenceSetup";
import type { ConferenceWorkspace } from "@/data/conferenceWorkflow";

export default function ConferenceSessionEditor({record,session,onClose,onSaved}:{record:ConferenceWorkspace;session:SetupSession;onClose:()=>void;onSaved:(record:ConferenceWorkspace)=>void}) {
  const adapter=useData();
  const recovery=usePrivateEditorDraft(`conference-session-${record.eventId}-${session.id}`,{document:JSON.stringify(session),baseRevision:String(record.revision)});
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  let draft:SetupSession;
  try{draft=setupSessionSchema.parse(JSON.parse(recovery.draft.document));}
  catch{return <Dialog open onOpenChange={open=>!open&&onClose()}><DialogContent><DialogHeader><DialogTitle>Recover this session draft</DialogTitle><DialogDescription>The stored copy could not be read. It has been kept.</DialogDescription></DialogHeader><GuestDraftStatus state={recovery.state} recovery={recovery.recovery}/><button className="cm-primary" onClick={()=>recovery.setDraft({document:JSON.stringify(session),baseRevision:String(record.revision)})}>Use the saved session</button></DialogContent></Dialog>;}
  const stale=Number(recovery.draft.baseRevision)!==record.revision;
  const update=(field:keyof SetupSession,value:string)=>{recovery.setDraft({...recovery.draft,document:JSON.stringify({...draft,[field]:value})});setError('');};
  return <Dialog open onOpenChange={open=>!open&&!busy&&onClose()}><DialogContent className="conf-manager-dialog"><DialogHeader><DialogTitle>Edit session</DialogTitle><DialogDescription>Save a private draft first. Review and publish when you’re ready to update attendees and their connected calendars.</DialogDescription></DialogHeader>
    <GuestDraftStatus state={recovery.state} recovery={recovery.recovery}/>
    {stale?<div className="cm-alert" role="alert"><p>The agenda has a newer saved version. Your recovered session edits are kept.</p><div className="cm-actions"><button className="cm-secondary" onClick={()=>{const values={...recovery.recovery.state.values};recovery.recovery.complete(values,{document:JSON.stringify(session),baseRevision:String(record.revision)});setError('');}}>Use saved session</button><button className="cm-secondary" onClick={()=>{recovery.setDraft({...recovery.draft,baseRevision:String(record.revision)});setError('Your recovered changes are ready to review. Save a draft, then preview before publishing.');}}>Review my recovered changes</button></div></div>:null}
    <form onSubmit={event=>{event.preventDefault();setBusy(true);setError('');void(async()=>{
      await recovery.recovery.flush();
      if(recovery.recovery.state.remote||recovery.recovery.state.message.includes('failed'))throw new Error('Resolve or retry the saved draft before continuing. Your input is kept.');
      const values={...recovery.recovery.state.values},parsed=setupSessionSchema.parse(JSON.parse(values.document));
      if(parsed.id!==session.id)throw new Error('This recovered draft belongs to a different session. Use the saved session before continuing.');
      if(Number(values.baseRevision)!==record.revision)throw new Error('The agenda changed while you were editing. Your draft is kept. Reload the dashboard and review your changes before saving.');
      if(!record.draft.sessions.some(item=>item.id===session.id))throw new Error('This session was removed from the draft. Open the agenda builder to review it.');
      setupSessionDocument(record.draft,parsed);
      const next={...record.draft,sessions:record.draft.sessions.map(item=>item.id===session.id?parsed:item),step:3};
      const saved=await adapter.conferenceWorkflow.save(record.eventId,record.revision,next);
      recovery.recovery.complete(values,{document:JSON.stringify(parsed),baseRevision:String(saved.revision)});onSaved(saved);
    })().catch(error=>setError(error instanceof Error?error.message:'The session could not be saved.')).finally(()=>setBusy(false));}}>
      <fieldset disabled={busy} className="cm-form">
        <label className="cm-field">Session title<input required maxLength={200} value={draft.title} onChange={event=>update('title',event.target.value)}/></label>
        <label className="cm-field">About this session<textarea rows={3} maxLength={6000} value={draft.description} onChange={event=>update('description',event.target.value)}/></label>
        <div className="cm-form-row"><label className="cm-field">Day<input required type="date" value={draft.date} min={record.draft.firstDay} max={record.draft.lastDay} onChange={event=>update('date',event.target.value)}/></label><label className="cm-field">Starts<input required type="time" value={draft.start} onChange={event=>update('start',event.target.value)}/></label><label className="cm-field">Ends<input required type="time" value={draft.end} onChange={event=>update('end',event.target.value)}/></label></div>
        <p className="cm-note">Times use {record.draft.timeZone.replaceAll('_',' ')}.</p>
        <div className="cm-form-row"><label className="cm-field">Speaker<input maxLength={200} value={draft.speaker} onChange={event=>update('speaker',event.target.value)}/></label><label className="cm-field">Room<input maxLength={200} value={draft.room} onChange={event=>update('room',event.target.value)}/></label></div>
        <div className="cm-form-row"><label className="cm-field">Track<input maxLength={100} value={draft.track} onChange={event=>update('track',event.target.value)}/></label><label className="cm-field">Capacity<input type="number" min={1} max={100000} value={draft.capacity} placeholder="No limit" onChange={event=>update('capacity',event.target.value)}/></label></div>
        <label className="cm-field">Livestream link (optional)<input type="url" maxLength={2000} value={draft.streamUrl} onChange={event=>update('streamUrl',event.target.value)} placeholder="https://…"/></label>
        {error?<p className="cm-alert" role="alert">{error}</p>:null}
        <div className="cm-actions"><button type="button" className="cm-secondary" onClick={onClose}>Close and keep draft</button><button className="cm-primary" disabled={stale||Boolean(recovery.state.remote)}>{busy?'Saving…':'Save session draft'}</button></div>
      </fieldset>
    </form>
  </DialogContent></Dialog>;
}
