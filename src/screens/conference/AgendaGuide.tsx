import { ArrowRight, Check } from "lucide-react";

/** Guidance follows real state. Opening Calendar never pretends a provider is connected. */
export default function AgendaGuide({ hasPickedDay, count, mine, connected, onDay, onChoose, onReview, onCalendar }: {
  hasPickedDay: boolean; count: number; mine: boolean; connected: boolean;
  onDay: () => void; onChoose: () => void; onReview: () => void; onCalendar: () => void;
}) {
  const current = connected ? 4 : mine && count ? 3 : count ? 2 : hasPickedDay ? 1 : 0;
  const steps = [
    { title: "Day", done: hasPickedDay || count > 0, action: onDay },
    { title: "Sessions", done: count > 0, action: onChoose },
    { title: "My agenda", done: mine && count > 0, action: onReview },
    { title: "Calendar", done: connected, action: onCalendar },
  ];
  return <section className="conf-guide" aria-label="Build your agenda">
    <ol>{steps.map((step, index) => <li key={step.title}><button onClick={step.action} aria-current={index === current ? "step" : undefined}><span className={step.done ? "conf-guide-done" : ""}>{step.done ? <Check size={11}/> : index + 1}</span>{step.title}</button>{index < steps.length - 1 ? <ArrowRight size={11} aria-hidden="true"/> : null}</li>)}</ol>
    <div className="conf-guide-next"><p>{connected ? "You’re ready. Come back here for your sessions and event updates." : !count ? "Choose a day below, then tap Add beside a session you like." : mine ? "Here’s your plan. Add it to your personal calendar when you’re ready." : `${count} ${count === 1 ? "session saved" : "sessions saved"}. Keep choosing, or take a look at your plan.`}</p>{count ? <button onClick={mine ? onCalendar : onReview}>{mine ? "Connect calendar" : "Review My agenda"}<ArrowRight size={13}/></button> : null}</div>
  </section>;
}
