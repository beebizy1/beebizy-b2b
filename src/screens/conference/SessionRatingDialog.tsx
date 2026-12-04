import { useEffect, useMemo, useState } from "react";
import { Star } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { GuestDraftStatus } from "@/components/GuestDraftStatus";
import { RegistrationGuestDraftRecovery, type RegistrationGuestDraft } from "@/data/registrationGuestDraft";
import type { AgendaSession } from "@/data/attendeeAgenda";
import type { ConferenceRating } from "@/data/conference";

interface Repository {get():Promise<RegistrationGuestDraft|null>;save(draft:RegistrationGuestDraft):Promise<RegistrationGuestDraft>;submit(revision:number):Promise<ConferenceRating>}
function Stars({label,value,onChange}:{label:string;value:string;onChange:(value:string)=>void}){
  return <fieldset><legend className="text-sm font-semibold">{label}</legend><div className="conf-rating-stars">{[1,2,3,4,5].map(score=><label key={score} className={`relative cursor-pointer rounded-lg p-2 ${Number(value)>=score?'text-[#998100]':'text-[#aab29f]'}`}><input className="peer sr-only" type="radio" name={label} value={score} checked={Number(value)===score} onChange={()=>onChange(String(score))} aria-label={`${score} ${score===1?'star':'stars'}`}/><Star size={28} fill={Number(value)>=score?'currentColor':'none'} className="rounded-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4"/></label>)}</div></fieldset>;
}
export default function SessionRatingDialog({session,repository,scope,initial,onClose,onSubmitted,demo=false}:{session:AgendaSession;repository:Repository;scope:string;initial?:ConferenceRating;onClose:()=>void;onSubmitted:(rating:ConferenceRating)=>void;demo?:boolean}){
  const recovery=useMemo(()=>new RegistrationGuestDraftRecovery({get:()=>repository.get(),save:(_event,_key,draft)=>repository.save(draft)},"conference",session.id,`beebizy:conference-rating:${scope}:${session.id}`,{getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)},demo,{sessionScore:initial?String(initial.sessionScore):"",speakerScore:initial?.speakerScore?String(initial.speakerScore):"",comment:initial?.comment??""}),[repository,scope,session.id,demo,initial]);
  const [state,setState]=useState(recovery.state),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  useEffect(()=>{void recovery.start(setState);return()=>recovery.stop();},[recovery]);
  return <Dialog open onOpenChange={open=>!open&&onClose()}><DialogContent><DialogHeader><DialogTitle>How was your experience?</DialogTitle><DialogDescription>{session.title}{session.speaker?` · ${session.speaker}`:''}. Your feedback helps the event team make the next one even better.</DialogDescription></DialogHeader><GuestDraftStatus state={state} recovery={recovery}/><form onSubmit={e=>{e.preventDefault();setBusy(true);setError("");void (async()=>{if(!state.values.sessionScore||Boolean(session.speaker&&!state.values.speakerScore))throw new Error("Choose a rating for each question before submitting.");await recovery.flush();if(recovery.state.remote)throw new Error("Choose which recovered draft to keep first.");const rating=await repository.submit(recovery.state.revision);recovery.complete(state.values,state.values);onSubmitted(rating);onClose();})().catch(e=>setError(e instanceof Error?e.message:'Your feedback could not be submitted.')).finally(()=>setBusy(false));}}>
    <Stars label="The session" value={state.values.sessionScore??""} onChange={sessionScore=>recovery.setValues({...state.values,sessionScore})}/>
    {session.speaker?<Stars label="The speaker" value={state.values.speakerScore??""} onChange={speakerScore=>recovery.setValues({...state.values,speakerScore})}/>:null}
    <label className="block text-sm font-semibold">Anything you’d like to share?<textarea className="mt-2 w-full rounded-xl border bg-background p-3 text-sm font-normal leading-6" rows={3} value={state.values.comment??""} maxLength={2000} onChange={e=>recovery.setValues({...state.values,comment:e.target.value})} placeholder="A useful idea, a favorite moment, or something we could improve…"/></label>
    <p className="conf-dialog-note my-3">Your written feedback is private to the event team.</p>{error?<p className="conf-message" role="alert">{error}</p>:null}<button className="conf-primary-button" disabled={busy}>{busy?'Submitting…':'Share my feedback'}</button>
  </form></DialogContent></Dialog>;
}
