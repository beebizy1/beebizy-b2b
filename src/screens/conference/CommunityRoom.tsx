import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useData } from "@/data/provider";
import { GuestDraftStatus } from "@/components/GuestDraftStatus";
import { RegistrationGuestDraftRecovery } from "@/data/registrationGuestDraft";
import type { AgendaSession } from "@/data/attendeeAgenda";
import type { CommunityPost, PersonCard } from "@/data/conferenceCommunity";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type SocialPage = "speakers" | "community" | "questions" | "networking" | "inbox";
export interface SocialAccess { id: string; access: string }
interface Props {
  page: SocialPage;
  sessions: AgendaSession[];
  token?: string;
  auth?: SocialAccess;
  selectedSession?: string;
  onPage: (page: SocialPage) => void;
  registrationPath: string;
}
const titles = { speakers: "Speakers", community: "Community board", questions: "Panel Q&A", networking: "Networking", inbox: "Private messages" };
const blank = () => ({id:crypto.randomUUID(),body:"",sessionId:"",parent:"",peer:"",label:""});

export default function CommunityRoom({page,sessions,token,auth,selectedSession,onPage,registrationPath}:Props){
  const repo=useData().conferenceWorkflow.social;
  const shared=useQuery({queryKey:['public-speakers',token],queryFn:()=>repo.speakers(token!),enabled:!!token&&page==='speakers'});
  const current=useQuery({queryKey:['conference-community',auth?.id],queryFn:()=>repo.state(auth!.id,auth!.access),enabled:!!auth,refetchInterval:10000,refetchIntervalInBackground:false,retry:false});
  const [profile,setProfile]=useState<PersonCard|null>(null),[session,setSession]=useState(selectedSession||sessions[0]?.id||'');
  const [compose,setCompose]=useState(false),[peer,setPeer]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const recovery=useMemo(()=>new RegistrationGuestDraftRecovery({
    get:()=>auth?repo.draft(auth.id,auth.access):Promise.resolve(null),
    save:(_id,_key,draft)=>auth?repo.saveDraft(auth.id,auth.access,draft):Promise.resolve(draft),
  },'conference','message','beebizy:community-draft:'+(auth?.id??'visitor'),{getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},!auth,blank()),[repo,auth?.id,auth?.access]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft,setDraft]=useState(recovery.state);
  useEffect(()=>{void recovery.start(setDraft);return()=>recovery.stop();},[recovery]);
  useEffect(()=>{setProfile(null);setCompose(false);setError('');},[page]);
  const people=current.data?.people??shared.data??[];
  const speakers=people.filter(p=>p.speaker);
  const loadingDirectory = auth ? current.isPending : Boolean(token && shared.isPending);
  const profiles=[...speakers];
  for(const item of loadingDirectory ? [] : sessions){
    if(item.speaker && !speakers.some(p=>p.sessionIds.includes(item.id)) && !profiles.some(p=>p.name===item.speaker)){
      profiles.push({id:'agenda:'+item.speaker,name:item.speaker,title:'',bio:'',photo:'',speaker:true,sessionIds:sessions.filter(s=>s.speaker===item.speaker).map(s=>s.id)});
    }
  }
  const posts=current.data?.posts??[];
  const peers=new Map(posts.filter(p=>p.peer).map(p=>[p.peer!,p.peerName||'Attendee']));
  function start(label:string,options:{parent?:string;sessionId?:string;peer?:string}={}){
    setProfile(null);setError('');
    if(recovery.state.values.body?.trim()){setCompose(true);return;}
    recovery.setValues({...blank(),...options,label});setCompose(true);
  }
  async function mutate(action:()=>Promise<unknown>){
    setBusy(true);setError('');
    try{await action();await current.refetch();}
    catch(e){setError(e instanceof Error?e.message:'The change could not be saved.');}
    finally{setBusy(false);}
  }
  const message=(p:CommunityPost)=><article key={p.id} className="social-post"><strong>{p.mine?'You':p.name}</strong> <time>{new Date(p.createdAt).toLocaleString()}</time><p>{p.body}</p></article>;
  const filtered=posts.filter(p=>!p.peer&&(page==='community'?!p.sessionId:p.sessionId===session));
  const openProfile=(p:PersonCard)=><button className="social-person" key={p.id} onClick={()=>setProfile(p)}>{p.photo?<img alt="" src={p.photo}/>:<span aria-hidden="true">{p.name.slice(0,1)}</span>}<div><strong>{p.name}</strong><small>{p.title|| (p.speaker?'Speaker':'Attendee')}</small></div></button>;
  return <main className="conf-section-page social-room"><h1>{titles[page]}</h1>
    {error||current.error||shared.error?<p role="alert">{error||'Could not refresh this page. Please try again.'}</p>:null}
    {auth&&!draft.discarded&&draft.values.body&&!compose?<button className="conf-outline-button" onClick={()=>setCompose(true)}>Resume draft · {draft.values.label}</button>:null}
    {page==='speakers'?<div className="social-grid">{profiles.map(openProfile)}{loadingDirectory?<p role="status">Loading speakers…</p>:!profiles.length?<p>No speakers announced yet.</p>:null}</div>:null}
    {!auth&&page!=='speakers'?<p>Open the personal agenda link in your attendee invitation to join. <a href={registrationPath}>Event registration</a></p>:null}
    {auth&&(page==='community'||page==='questions')?<>{page==='questions'?<label>Session<select value={session} onChange={e=>setSession(e.target.value)}>{sessions.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select></label>:null}
      <button className="conf-ink-button" disabled={page==='questions'&&!session} onClick={()=>start(page==='community'?'Community board':sessions.find(s=>s.id===session)?.title||'Panel Q&A',page==='questions'?{sessionId:session}:{})}>{page==='community'?'Start a conversation':'Ask a question'}</button>
      {filtered.filter(p=>!p.parent).reverse().map(root=><section className="social-thread" key={root.id}>{message(root)}<div className="social-replies">{filtered.filter(p=>p.parent===root.id).map(message)}</div><button className="conf-text-button" onClick={()=>start('Reply to '+root.name,{parent:root.id,sessionId:root.sessionId??''})}>Reply</button></section>)}
      {!filtered.length&&!current.isPending?<p>{page==='community'?'Start the first conversation.':'No questions for this session yet.'}</p>:null}</>:null}
    {auth&&page==='networking'&&current.data?<><p>Join to show your name to other attendees who opt in and exchange private messages. Your email stays private unless you share it.</p><button className="conf-outline-button" disabled={busy} onClick={()=>void mutate(()=>repo.write(auth.id,auth.access,{kind:'networking',enabled:!current.data.networking}))}>{current.data.networking?'Leave networking':'Join networking'}</button>{current.data.networking?<div className="social-grid">{people.filter(p=>p.networking&&!p.self).map(openProfile)}</div>:null}</>:null}
    {auth&&page==='inbox'?<>{!peers.size?<p>No private messages yet. Open a speaker profile or join networking to start a conversation.</p>:null}
      {Array.from(peers).map(([id,name])=><button className="conf-outline-button" key={id} onClick={()=>setPeer(id)}>{name}</button>)}
      {peer&&peers.has(peer)?<section><h2>{peers.get(peer)}</h2>{posts.filter(p=>p.peer===peer).map(message)}<button className="conf-ink-button" onClick={()=>start('Private message to '+peers.get(peer),{peer})}>Write a reply</button></section>:null}</>:null}
    <Dialog open={!!profile} onOpenChange={open=>!open&&setProfile(null)}><DialogContent><DialogHeader><DialogTitle>{profile?.name}</DialogTitle><DialogDescription>{profile?.title|| (profile?.speaker?'Speaker profile':'Attendee profile')}</DialogDescription></DialogHeader>{profile?.bio?<p>{profile.bio}</p>:null}
      {profile?.sessionIds.length?<><h3>Speaking at</h3>{sessions.filter(s=>profile.sessionIds.includes(s.id)).map(s=><button key={s.id} className="conf-outline-button" onClick={()=>{setSession(s.id);setProfile(null);onPage('questions');}}>{s.title} · Panel Q&A</button>)}</>:null}
      {auth&&profile&&!profile.self&&!profile.id.startsWith('agenda:')?<><button className="conf-ink-button" onClick={()=>start('Private message to '+profile.name,{peer:profile.id})}>Message {profile.name}</button><button className="conf-outline-button" onClick={()=>start('Share my contact details with '+profile.name,{peer:profile.id})}>Share my contact details</button></>:null}
      {!auth?<p>Open your private attendee invitation to message speakers.</p>:null}</DialogContent></Dialog>
    <Dialog open={compose} onOpenChange={open=>!busy&&setCompose(open)}><DialogContent className="social-composer"><DialogHeader><DialogTitle>{draft.values.label||'Message'}</DialogTitle><DialogDescription>{draft.values.peer?'Only you and the recipient can read this conversation.':'Registered attendees at this event can read this.'}</DialogDescription></DialogHeader>
    <GuestDraftStatus state={draft} recovery={recovery}/><label>{draft.values.label.startsWith('Share my contact')?'Contact details you want to share':'Message'}<textarea rows={4} maxLength={2000} disabled={busy} value={draft.values.body} onChange={e=>recovery.setValues({...draft.values,body:e.target.value})}/></label>
    {error?<p role="alert">{error}</p>:null}<button className="conf-ink-button" disabled={busy||!auth||!draft.values.body.trim()||!!draft.remote} onClick={()=>void mutate(async()=>{
      await recovery.flush();if(recovery.state.remote)throw new Error('Review the recovered draft before sending.');
      const v={...recovery.state.values};await repo.write(auth!.id,auth!.access,{kind:'post',id:v.id,body:v.body,peer:v.peer||null,parent:v.parent||null,sessionId:v.sessionId||null});recovery.complete(v,blank());setCompose(false);
      if(v.peer){setPeer(v.peer);onPage('inbox');}
    })}>Send</button><button className="conf-text-button" disabled={busy} onClick={()=>{recovery.complete({...recovery.state.values},blank());setCompose(false);}}>Discard draft</button></DialogContent></Dialog>
  </main>;
}
