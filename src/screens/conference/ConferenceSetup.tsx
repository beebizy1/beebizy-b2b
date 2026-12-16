import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, Eye, Plus } from "lucide-react";
import { COMMON_TIME_ZONES } from "@/lib/datetime";
import { conferenceLink } from "@/data/conference";
import { eventSetupError, newSetupSession, setupAttendeePreview, setupContent, setupSessionDocument, type ConferenceSetupDraft, type SetupSession } from "@/data/conferenceSetup";
import "./conference.css";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const steps = ["Create event", "Add sessions", "Make it yours", "Preview", "Publish & invite"];
const titles = [<>First, the <em>occasion.</em></>, <>A good day starts<br/>with a good <em>agenda.</em></>, <>Your event.<br/>Your <em>identity.</em></>, <>See it through<br/>your attendees’ <em>eyes.</em></>, <>One last look.<br/>Then you’re <em>ready.</em></>];
const descriptions = ["Start with the essentials. You can come back and change them.", "Add the sessions people can choose from. Sessions at the same time appear together.", "A welcome, your brand, and the partners making it possible. Keep it simple.", "Walk through the actual attendee screens before sharing a link with anyone.", "Publishing and sending invitations are separate actions. You stay in control of both."];
function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="conf-setup-field"><span>{label}</span>{children}{hint ? <small>{hint}</small> : null}</label>;
}
interface Props {
  draft: ConferenceSetupDraft;
  onChange: (draft: ConferenceSetupDraft) => void;
  onExit: () => void;
  exitLabel?:string;
  onPreview: () => void;
  previewed: boolean;
  storageError: string;
  live?:boolean;
  busy?:boolean;
  onContinue?:(draft:ConferenceSetupDraft)=>Promise<void|boolean>;
  launch?:ReactNode;
  draftStatus?:ReactNode;
  onLogoUpload?:(file:File)=>Promise<string>;
}
export default function ConferenceSetup({ draft, onChange, onExit, onPreview, previewed, storageError,live=false,busy=false,onContinue,launch,draftStatus,onLogoUpload,exitLabel }: Props) {
  const reduced = useReducedMotion();
  const [issue, setIssue] = useState("");
  const [saving,setSaving]=useState(false);
  const [removeSession,setRemoveSession]=useState<SetupSession|null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(draft.step);
  const stepList = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = stepList.current, active = list?.querySelector<HTMLElement>('[aria-current="step"]');
    if (list && active && list.scrollWidth > list.clientWidth) list.scrollTo({ left: Math.max(0, active.parentElement!.offsetLeft - list.offsetLeft - list.clientWidth + active.offsetWidth + 12), behavior: reduced ? 'auto' : 'smooth' });
  }, [draft.step, reduced]);
  const [nextSession, setNextSession] = useState(false);

  const update = (patch: Partial<ConferenceSetupDraft>) => { setIssue(""); onChange({ ...draft, ...patch }); };
  const editSession = (patch: Partial<SetupSession>) => { if (draft.editing) update({ editing: { ...draft.editing, ...patch } }); };
  const changeStep = async(next: number) => {
    if(next===draft.step)return;
    setIssue("");
    setSaving(true);
    try {
      if (next > draft.step) {
        const error = eventSetupError(draft); if (error) throw new Error(error);
        if (draft.step === 1) {
          if (draft.editing) throw new Error("Save your session before continuing. Your unfinished input is kept here.");
          if (!draft.sessions.length) throw new Error("Add at least one session. You can add more later.");
          for (const session of draft.sessions) setupSessionDocument(draft, session);
        }
        if (draft.step === 2) {
          if (Object.values(draft.sponsorDraft).some(Boolean)) throw new Error("Save the sponsor you’re editing before continuing.");
          setupContent(draft);
        }
        if (next === 4) {
          setupAttendeePreview(draft);
          if (!previewed) throw new Error("Open the attendee preview first. Come back here when you’ve checked it.");
        }
      }
      if(onContinue&&await onContinue({...draft,step:next})===true)return;
      update({ step: next });
    } catch (error) { setIssue(error instanceof Error ? error.message : "Check the details before continuing."); }
    finally{setSaving(false);}
  };
  function saveSession(event: FormEvent) {
    event.preventDefault();
    if (!draft.editing) return;
    try {
      setupSessionDocument(draft, draft.editing);
      update({ sessions: [...draft.sessions.filter(session => session.id !== draft.editing!.id), draft.editing], editing: nextSession ? newSetupSession(draft.editing.date) : null });
    } catch (error) { setIssue(error instanceof Error ? error.message : "Check this session’s details."); }
  }
  // Recovery advances the step immediately. Wait for the setup write before
  // mounting launch tools, which read the same conference revision.
  const launchContent = saving ? <p role="status">Saving your conference…</p> : launch;
  const activeSession = draft.editing;
  return <div className="conference-app conf-setup">
    <header className="conf-setup-top"><button className="conf-text-button" onClick={onExit}><ArrowLeft size={15}/>{exitLabel??(live?'All conferences':'Back to welcome')}</button><img src="/beebizy-logo.png?v=20261212" alt="Beebizy"/><span>{storageError ? "NOT SAVED" : saving?'SAVING…':live?'PRIVATE ORGANIZER DRAFT':'DRAFT SAVED ON THIS DEVICE'}</span></header>
    <div className="conf-setup-layout">
      <aside className="conf-setup-rail"><p className="conf-eyebrow">YOUR EVENT, STEP BY STEP</p><nav aria-label="Conference setup"><ol ref={stepList}>{steps.map((step, index) => <li key={step}><button aria-current={index === draft.step ? "step" : undefined} disabled={saving||index > draft.step} onClick={() => changeStep(index)}><span>{index < draft.step ? <Check size={13}/> : `0${index + 1}`}</span>{step}</button></li>)}</ol></nav><p>Take it one step at a time.<br/>Your draft stays here when you leave.</p><span className="conf-setup-preview-label">{live?<>Organization admin<br/>Only published changes reach attendees.</>:<>Design preview<br/>No live event or invitation is created.</>}</span></aside>
      <main className="conf-setup-main"><fieldset disabled={saving||busy} className="conf-editor-fields">
        <AnimatePresence mode="wait" initial={false}><motion.div key={draft.step} initial={reduced ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }} transition={{ duration: reduced ? 0 : .18 }} onAnimationComplete={() => { if (previousStep.current !== draft.step) { heading.current?.focus(); previousStep.current = draft.step; } }}>
          <p className="conf-eyebrow">STEP {draft.step + 1} OF 5</p><h1 ref={heading} tabIndex={-1}>{titles[draft.step]}</h1><p className="conf-setup-intro">{descriptions[draft.step]}</p>
          {draftStatus}
          {storageError ? <p className="conf-message" role="alert">{storageError}</p> : null}
          {issue ? <p className="conf-message" role="alert">{issue}</p> : null}
          {draft.step === 0 ? <form id="conference-setup-event" onSubmit={event => { event.preventDefault(); changeStep(1); }} className="conf-setup-form">
            <Field label="What’s your event called?"><input required maxLength={200} value={draft.title} onChange={event => update({ title: event.target.value })} placeholder="For example, Forward Summit 2027"/></Field>
            <div className="conf-setup-pair"><Field label="First day"><input type="date" required value={draft.firstDay} onChange={event => update({ firstDay: event.target.value, lastDay: !draft.lastDay || draft.lastDay === draft.firstDay ? event.target.value : draft.lastDay })}/></Field><Field label="Last day" hint="One day? Use the same date."><input type="date" required min={draft.firstDay} value={draft.lastDay} onChange={event => update({ lastDay: event.target.value })}/></Field></div>
            <Field label="Event time zone" hint="Every session uses this time zone, wherever your attendees are."><select value={draft.timeZone} onChange={event => update({ timeZone: event.target.value })}>{COMMON_TIME_ZONES.map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}</select></Field>
            <Field label="Venue name" hint="Optional. You can add it later."><input maxLength={200} value={draft.venue} onChange={event => update({ venue: event.target.value })} placeholder="For example, Harbor Conference Center"/></Field>
            <Field label="Organization" hint="Optional. The team hosting the event."><input maxLength={160} value={draft.organization} onChange={event => update({ organization: event.target.value })} placeholder="Your organization’s name"/></Field>
          </form> : null}
          {draft.step === 1 ? <div className="conf-setup-form">
            {draft.sessions.length ? <div className="conf-setup-session-list" aria-label="Your sessions">{[...draft.sessions].sort((a, b) => `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`)).map(session => <div key={session.id}><time>{new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${session.date}T12:00:00Z`))}<br/>{session.start}</time><div><strong>{session.title}</strong><small>{[session.room, session.speaker].filter(Boolean).join(" · ")}</small></div><button className="conf-text-button" disabled={activeSession !== null && activeSession.id !== session.id} onClick={() => update({ editing: { ...session } })}>Edit</button><button className="conf-text-button" disabled={Boolean(activeSession)} onClick={()=>setRemoveSession(session)}>Remove</button></div>)}</div> : null}
            {!activeSession ? <div className="conf-setup-add-session"><p>{draft.sessions.length ? `${draft.sessions.length} ${draft.sessions.length === 1 ? "session" : "sessions"} so far. Add another, or move to the next step.` : "Your agenda starts with one session. What will people come to see?"}</p><button className="conf-ink-button" onClick={() => update({ editing: newSetupSession(draft.firstDay) })}><Plus size={15}/>{draft.sessions.length ? "Add another session" : "Add your first session"}</button></div> : <form className="conf-setup-editor" onSubmit={saveSession}>
              <p className="conf-eyebrow">{draft.sessions.some(session => session.id === activeSession.id) ? "EDIT SESSION" : "NEW SESSION"}</p>
              <Field label="Session title"><input required maxLength={200} value={activeSession.title} onChange={event => editSession({ title: event.target.value })} placeholder="What’s the session about?"/></Field>
              <Field label="Description" hint="Optional. A short explanation helps people choose."><textarea rows={3} maxLength={6000} value={activeSession.description} onChange={event => editSession({ description: event.target.value })}/></Field>
              <Field label="Day"><input type="date" required min={draft.firstDay} max={draft.lastDay} value={activeSession.date} onChange={event => editSession({ date: event.target.value })}/></Field>
              <div className="conf-setup-pair"><Field label="Starts"><input required type="time" value={activeSession.start} onChange={event => editSession({ start: event.target.value })}/></Field><Field label="Ends"><input required type="time" value={activeSession.end} onChange={event => editSession({ end: event.target.value })}/></Field></div>
              <p className="conf-setup-caption">Times in {draft.timeZone.replaceAll("_", " ")}. Other sessions can share this time slot.</p>
              <div className="conf-setup-pair"><Field label="Speaker (optional)"><input maxLength={200} value={activeSession.speaker} onChange={event => editSession({ speaker: event.target.value })}/></Field><Field label="Room (optional)"><input maxLength={200} value={activeSession.room} onChange={event => editSession({ room: event.target.value })}/></Field></div>
              <div className="conf-setup-pair"><Field label="Track (optional)" hint="For example, Leadership or Workshops."><input maxLength={100} value={activeSession.track} onChange={event => editSession({ track: event.target.value })}/></Field><Field label="Places available (optional)" hint="Leave empty for no limit."><input inputMode="numeric" type="number" min={1} max={100000} step={1} value={activeSession.capacity} onChange={event => editSession({ capacity: event.target.value })}/></Field></div>
              <details className="conf-setup-optional"><summary>Online session? Add a stream link</summary><Field label="Livestream link" hint="Use the session’s complete https:// link."><input type="url" maxLength={2000} value={activeSession.streamUrl} onChange={event => editSession({ streamUrl: event.target.value })} placeholder="https://…"/></Field></details>
              <label className="conf-setup-check"><input type="checkbox" checked={nextSession} onChange={event => setNextSession(event.target.checked)}/>Add another after saving</label>
              <button className="conf-ink-button" type="submit">Save session <Check size={15}/></button>
            </form>}
          </div> : null}
          {draft.step === 2 ? <div className="conf-setup-form">
            <Field label="A welcome for your attendees" hint="Optional. One sentence that sets the tone."><textarea maxLength={240} rows={2} value={draft.tagline} onChange={event => update({ tagline: event.target.value })} placeholder="Good people. Fresh perspectives. What’s next."/></Field>
            <details className="conf-setup-optional"><summary>Add your organization’s logo</summary>{onLogoUpload?<label className="conf-text-button">Upload your logo<input className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>{const file=event.target.files?.[0];if(!file)return;if(file.size>8*1024*1024){setIssue('Choose a logo smaller than8MB.');return;}setSaving(true);void onLogoUpload(file).then(logoUrl=>update({logoUrl})).catch(error=>setIssue(error instanceof Error?error.message:'The logo could not upload.')).finally(()=>setSaving(false));}}/></label>:null}<Field label="Logo image link" hint="Optional. Use a complete https:// image link."><input type="url" maxLength={2000} value={draft.logoUrl} onChange={event => update({ logoUrl: event.target.value })} placeholder="https://…"/></Field></details>
            <div className="conf-setup-subheading"><h2>Thank your partners.</h2><p>Sponsors are optional. Add one here or continue without them.</p></div>
            {draft.sponsors.map(sponsor => <div key={sponsor.id} className="conf-setup-sponsor"><strong>{sponsor.name}</strong><span>{sponsor.tier}</span><button className="conf-text-button" onClick={() => { if (Object.values(draft.sponsorDraft).some(Boolean)) { setIssue("Save the sponsor you’re editing first. Your unfinished input is kept below."); return; } update({ sponsorDraft: { id: sponsor.id, name: sponsor.name, tier: sponsor.tier, description: sponsor.description, website: sponsor.website } }); }}>Edit</button></div>)}
            <form className="conf-setup-sponsor-form" onSubmit={event => { event.preventDefault(); const parsed = conferenceLink.safeParse(draft.sponsorDraft.website); if (!parsed.success) { setIssue("Use a complete https:// website link."); return; } if (!draft.sponsorDraft.name.trim()) { setIssue("Add the sponsor’s name."); return; } update({ sponsors: [...draft.sponsors.filter(sponsor => sponsor.id !== draft.sponsorDraft.id), { ...draft.sponsorDraft, name: draft.sponsorDraft.name.trim(), id: draft.sponsorDraft.id || crypto.randomUUID(), logoUrl: "" }], sponsorDraft: { name: "", tier: "", description: "", website: "" } }); }}>
              <div className="conf-setup-pair"><Field label="Sponsor name"><input maxLength={200} value={draft.sponsorDraft.name} onChange={event => update({ sponsorDraft: { ...draft.sponsorDraft, name: event.target.value } })}/></Field><Field label="Sponsor level (optional)"><input maxLength={80} value={draft.sponsorDraft.tier} onChange={event => update({ sponsorDraft: { ...draft.sponsorDraft, tier: event.target.value } })} placeholder="For example, Presenting partner"/></Field></div>
              <details className="conf-setup-optional"><summary>Add a description and website</summary><Field label="About this sponsor"><textarea rows={2} maxLength={2000} value={draft.sponsorDraft.description} onChange={event => update({ sponsorDraft: { ...draft.sponsorDraft, description: event.target.value } })}/></Field><Field label="Website"><input type="url" value={draft.sponsorDraft.website} maxLength={2000} onChange={event => update({ sponsorDraft: { ...draft.sponsorDraft, website: event.target.value } })} placeholder="https://…"/></Field></details>
              <button type="submit" className="conf-text-button"><Plus size={14}/>{draft.sponsorDraft.id ? "Save sponsor changes" : "Add sponsor"}</button>
            </form>
          </div> : null}
          {draft.step === 3 || draft.step === 4 ? <div className="conf-setup-review">
            <h2>{draft.title}</h2><p>{new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${draft.firstDay}T12:00:00Z`))} to {new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${draft.lastDay}T12:00:00Z`))}<br/>{draft.timeZone.replaceAll("_", " ")}{draft.venue ? <><br/>{draft.venue}</> : null}</p>
            <ul><li><Check size={14}/>{draft.sessions.length} {draft.sessions.length === 1 ? "session" : "sessions"} ready to explore</li><li><Check size={14}/>{draft.sponsors.length ? `${draft.sponsors.length} ${draft.sponsors.length === 1 ? "sponsor" : "sponsors"} included` : "No sponsors added. You can add them later."}</li><li><Check size={14}/>Multi-day Full agenda and personal My agenda</li></ul>
            {draft.step === 3 ? <><button className="conf-ink-button" onClick={() => { try { setupAttendeePreview(draft); setIssue(""); onPreview(); } catch (error) { setIssue(error instanceof Error ? error.message : "Check your event details."); } }}><Eye size={15}/>{previewed ? "Open attendee preview again" : "Open attendee preview"}<ArrowRight size={15}/></button><p className="conf-setup-caption">Try picking a session, open My agenda, and check it on your phone. Return here whenever you’re ready.</p></> : <div className="conf-setup-launch">{live?launchContent:<><p className="conf-eyebrow">YOUR LAUNCH ORDER</p><ol><li><span>1</span><div><strong>Publish your event app</strong><p>Make the reviewed agenda available to your registered attendees.</p></div></li><li><span>2</span><div><strong>Send private invitations</strong><p>Each attendee gets their own link to choose sessions and manage their agenda.</p></div></li><li><span>3</span><div><strong>Keep everyone up to date</strong><p>Manage sessions, share event updates, and review feedback from your admin area.</p></div></li></ol><p className="conf-message">Design preview complete. Live publishing, invitations, and calendar connections still need the backend integration. Nothing has been sent or published.</p><button className="conf-text-button" onClick={onPreview}>Return to attendee preview <ArrowRight size={14}/></button></>}</div>}
          </div> : null}
          <div className="conf-setup-bottom">{draft.step > 0 ? <button className="conf-text-button" onClick={() => changeStep(draft.step - 1)}><ArrowLeft size={14}/>Back</button> : <span>Nothing is sent while you set up.</span>}{draft.step < 4 ? <button disabled={saving} className="conf-ink-button" type={draft.step === 0 ? "submit" : "button"} form={draft.step === 0 ? "conference-setup-event" : undefined} onClick={draft.step === 0 ? undefined : () => changeStep(draft.step + 1)}>{["Continue to sessions", "Continue to your brand", "Continue to preview", "Review launch steps"][draft.step]}<ArrowRight size={15}/></button> : <span>{live?'Your draft is private. Publishing and sending are explicit.':'Preview checked. Your draft is kept on this device.'}</span>}</div>
        </motion.div></AnimatePresence>
      </fieldset></main>
    </div>
    <Dialog open={Boolean(removeSession)} onOpenChange={open=>!open&&setRemoveSession(null)}><DialogContent><DialogHeader><DialogTitle>Remove this session from the draft?</DialogTitle><DialogDescription>{removeSession?.title}. The live agenda changes only after you review and publish. Publishing the removal cancels this session for attendees and updates their connected calendars.</DialogDescription></DialogHeader><div className="flex flex-wrap gap-4"><button className="conf-text-button" onClick={()=>setRemoveSession(null)}>Keep session</button><button className="conf-ink-button" onClick={()=>{if(removeSession)update({sessions:draft.sessions.filter(session=>session.id!==removeSession.id)});setRemoveSession(null);}}>Remove from draft</button></div></DialogContent></Dialog>
  </div>;
}
