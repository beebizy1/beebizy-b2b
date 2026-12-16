import { useEffect, useRef, useState } from "react";
import { attendeeCalendar, type PublicAgenda } from "@/data/attendeeAgenda";
import { chooseVisitorSession, readVisitorPlan, saveVisitorPlan, visitorPlanKey, type VisitorPlan } from "@/data/visitorAgenda";
import ConferenceApp from "./ConferenceApp";

/** A public visitor can plan immediately, without gaining any registered attendee's access. */
export default function VisitorConferenceAgenda({ data, token }: { data: PublicAgenda; token?: string }) {
  const [state, setState] = useState(() => {
    const blank = (): VisitorPlan => ({ version: 1, id: crypto.randomUUID(), eventId: data.event.id, choices: [] });
    try { return { plan: readVisitorPlan(localStorage, data.event.id) ?? blank(), error: "" }; }
    catch (error) { return { plan: blank(), error: error instanceof Error ? error.message : "This device could not open your saved agenda." }; }
  });
  const current = useRef(state.plan);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key !== visitorPlanKey(data.event.id) && event.key !== null) return;
      try {
        const plan = readVisitorPlan(localStorage, data.event.id) ?? { ...current.current, choices: [] };
        current.current = plan; setState({ plan, error: "" });
      } catch (error) {
        setState(previous => ({ ...previous, error: error instanceof Error ? error.message : "Your saved agenda could not be refreshed." }));
      }
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [data.event.id]);
  const requested = new URLSearchParams(window.location.search).get('section');
  const initialSection = requested === 'speakers' || requested === 'sponsors' || requested === 'agenda' ? requested : 'home';
  return <ConferenceApp initialSection={initialSection} entryRequestPath={token?`/conference/${token}/access`:undefined} data={data} visitorChoices={state.plan.choices} error={state.error}
    onChoose={async (session, selected) => {
      const latest = readVisitorPlan(localStorage, data.event.id) ?? current.current;
      const plan = chooseVisitorSession(latest, data.sessions, session, selected, new Date().toISOString());
      saveVisitorPlan(localStorage, plan);
      current.current = plan; setState({ plan, error: "" });
    }}
    onDownloadCalendar={async () => {
      const plan = current.current;
      const calendar = attendeeCalendar(data.event, plan.id, data.sessions, plan.choices.filter(choice => choice.selected));
      const url = URL.createObjectURL(new Blob([calendar], { type: "text/calendar;charset=utf-8" }));
      const link = document.createElement("a"); link.href = url; link.download = "My agenda.ics"; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }}/>;
}
