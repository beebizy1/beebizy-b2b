import { useEffect, useMemo, useRef, useState } from "react";
import { demoConference } from "@/data/conferenceDemo";
import type { AgendaSession, AttendeePortal } from "@/data/attendeeAgenda";
import { sessionsOverlap } from "@/data/attendeeAgenda";
import type { RegistrationGuestDraft } from "@/data/registrationGuestDraft";
import type { ConferenceRating } from "@/data/conference";
import { blankConferenceSetup, conferenceSetupSchema, setupAttendeePreview, type ConferenceSetupDraft } from "@/data/conferenceSetup";
import ConferenceApp from "./ConferenceApp";
import ConferenceWelcome from "./ConferenceWelcome";
import ConferenceSetup from "./ConferenceSetup";
import SessionRatingDialog from "./SessionRatingDialog";

const baseKey = "beebizy:standalone-conference-preview:v1";
const setupKey = `${baseKey}:organizer`;
const firstVisitKey = `${baseKey}:first-visit`;
const setupAttendeeKey = `${baseKey}:setup-attendee`;
type Preview = AttendeePortal & { ratingDrafts?: Record<string, RegistrationGuestDraft> };
function lastPreviewKey() {
  try { const key = localStorage.getItem(`${baseKey}:recent`); if ([baseKey, firstVisitKey, setupAttendeeKey].includes(key ?? "")) return key!; } catch { /* Opening still works without device storage. */ }
  return baseKey;
}
function read(key: string): Preview {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw) as Preview;
      if (["conference-demo", "conference-setup-preview"].includes(saved.event?.id) && Array.isArray(saved.sessions) && Array.isArray(saved.choices)) {
        saved.event.registrationPath = "/conference-preview";
        if (saved.event.id === "conference-demo" && saved.content && !saved.content.attendeeGuide) {
          saved.content.attendeeGuide = demoConference().content?.attendeeGuide;
        }
        saved.sessions = saved.sessions.map(session => ({ ...session, reserved: session.capacity === null ? session.reserved : Math.min(session.capacity, session.reserved) }));
        return saved;
      }
    }
  } catch { /* A corrupt demo must not prevent a new preview opening. */ }
  return demoConference();
}
function readSetup(): ConferenceSetupDraft {
  try { const raw = localStorage.getItem(setupKey); if (raw) { const parsed = conferenceSetupSchema.safeParse(JSON.parse(raw)); if (parsed.success) return parsed.data; } } catch { /* A fresh draft is still available. */ }
  return blankConferenceSetup();
}
const fingerprint = (draft: ConferenceSetupDraft) => JSON.stringify({ ...draft, step: 0 });
export default function ConferencePreview() {
  const homePreview = new URLSearchParams(window.location.search).get("home") === "1";
  const [mode, setMode] = useState<"welcome" | "attendee" | "setup">(homePreview ? "attendee" : "welcome");
  const [activeKey, setActiveKey] = useState(() => homePreview ? firstVisitKey : lastPreviewKey());
  const [data, setData] = useState<Preview>(() => read(activeKey));
  const current = useRef(data); current.current = data;
  const storageKey = useRef(activeKey); storageKey.current = activeKey;
  const [draft, setDraft] = useState(readSetup), [reviewed, setReviewed] = useState("");
  const [storageError, setStorageError] = useState("");
  const [rating, setRating] = useState<AgendaSession | null>(null), [error, setError] = useState("");
  const [initialView, setInitialView] = useState<"full" | "mine">("full");
  useEffect(() => { const previous = document.title; document.title = mode === "setup" ? "Set up your conference | Beebizy" : `${data.event.title} | Beebizy Conference`; return () => { document.title = previous; }; }, [mode, data.event.title]);
  function save(next: Preview) {
    try { localStorage.setItem(storageKey.current, JSON.stringify(next)); }
    catch { throw new Error("Your device couldn’t save this change. Make some storage available and try again. Your previous saved agenda is still kept."); }
    current.current = next; setData(next);
  }
  function openAttendee(next: Preview, key: string, resume = false) {
    setInitialView(resume ? "mine" : "full");
    setError("");
    try { localStorage.setItem(key, JSON.stringify(next)); localStorage.setItem(`${baseKey}:recent`, key); }
    catch { setError("Device storage is unavailable. Choices cannot be saved until storage is available."); }
    storageKey.current = key; current.current = next; setActiveKey(key); setData(next); setMode("attendee"); window.scrollTo(0, 0);
  }
  function changeDraft(next: ConferenceSetupDraft) {
    setDraft(next);
    try { localStorage.setItem(setupKey, JSON.stringify(next)); setStorageError(""); }
    catch { setStorageError("Your draft is open, but this device couldn’t save it. Keep this tab open and make storage available before leaving."); }
  }
  function previewSetup() {
    const next = setupAttendeePreview(draft);
    const saved = read(setupAttendeeKey);
    const ids = new Set(next.sessions.map(session => session.id));
    // Preserve choices when revisiting the same organizer preview, never transfer sample choices.
    if (saved.event.id === next.event.id) {
      next.choices = saved.choices.filter(choice => ids.has(choice.sessionId));
      next.sessions = next.sessions.map(session => ({ ...session, reserved: next.choices.some(choice => choice.sessionId === session.id && choice.selected) ? 1 : 0 }));
    }
    setReviewed(fingerprint(draft)); openAttendee(next, setupAttendeeKey);
  }
  const ratingRepository = useMemo(() => rating ? {
    get: async () => current.current.ratingDrafts?.[rating.id] ?? null,
    save: async (value: RegistrationGuestDraft) => {
      const previous = current.current.ratingDrafts?.[rating.id]; if (previous && previous.revision >= value.revision) return previous;
      save({ ...current.current, ratingDrafts: { ...current.current.ratingDrafts, [rating.id]: value } }); return value;
    },
    submit: async (revision: number) => {
      const value = current.current.ratingDrafts?.[rating.id]; if (!value || value.revision !== revision) throw new Error("Your draft changed. Check it before submitting.");
      const result: ConferenceRating = { sessionId: rating.id, sessionScore: Number(value.values.sessionScore), speakerScore: value.values.speakerScore ? Number(value.values.speakerScore) : null, comment: value.values.comment ?? "", submittedAt: new Date().toISOString() };
      save({ ...current.current, ratings: [...(current.current.ratings ?? []).filter(item => item.sessionId !== rating.id), result] }); return result;
    },
  } : null, [rating]);
  if (mode === "welcome") return <ConferenceWelcome data={demoConference()} onStart={() => openAttendee(demoConference(), firstVisitKey)} onResume={data.choices.some(choice => choice.selected) ? () => openAttendee(data, activeKey, true) : undefined} onSetup={() => { setMode("setup"); window.scrollTo(0, 0); }}/>;
  if (mode === "setup") return <ConferenceSetup draft={draft} onChange={changeDraft} storageError={storageError} previewed={reviewed === fingerprint(draft)} onExit={() => setMode("welcome")} onPreview={previewSetup}/>;
  return <><ConferenceApp key={activeKey} data={data} demo initialView={initialView} error={error} onWelcome={() => setMode("welcome")} onOrganizer={() => { setMode("setup"); window.scrollTo(0, 0); }} organizerPreview={activeKey === setupAttendeeKey} onChoose={async (session, selected) => {
    setError("");
    const existing = current.current.choices.find(choice => choice.sessionId === session.id);
    if (selected && current.current.choices.some(choice => { const other = current.current.sessions.find(item => item.id === choice.sessionId); return choice.selected && choice.sessionId !== session.id && other && sessionsOverlap(session, other); })) throw new Error("This overlaps a session in My agenda.");
    if (selected && session.capacity !== null && session.reserved >= session.capacity && !existing?.selected) throw new Error("This session is fully booked.");
    save({ ...current.current, sessions: current.current.sessions.map(item => item.id === session.id ? { ...item, reserved: Math.max(0, item.reserved + (selected && !existing?.selected ? 1 : !selected && existing?.selected ? -1 : 0)) } : item), choices: [...current.current.choices.filter(choice => choice.sessionId !== session.id), { sessionId: session.id, selected, revision: (existing?.revision ?? 0) + 1, updatedAt: new Date().toISOString() }] });
  }} onRequestLink={async () => "This is a design preview. No email is sent. You’re already using the sample attendee’s private agenda."} onReadUpdates={async ids => save({ ...current.current, announcements: current.current.announcements?.map(item => ids.includes(item.id) ? { ...item, read: true } : item) })} onRate={setRating}/>
    {rating && ratingRepository ? <SessionRatingDialog key={rating.id} session={rating} repository={ratingRepository} scope={activeKey} demo initial={data.ratings?.find(item => item.sessionId === rating.id)} onClose={() => setRating(null)} onSubmitted={() => setError("")}/> : null}
  </>;
}
