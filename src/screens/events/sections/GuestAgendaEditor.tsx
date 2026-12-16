import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { eventDayOptions, formatEventDayLabel } from "@/data/eventDays";
import type { Event } from "@/data/entities";
import { MAX_GUEST_ACTIVITIES, type GuestAgendaItem, type RegistrationPageSettings } from "@/data/registrationPage";

interface Props {
  title: string;
  event: Event;
  timeZone: string;
  page: RegistrationPageSettings;
  onChange: (value: Partial<RegistrationPageSettings>) => void;
}

export default function GuestAgendaEditor({title, event, timeZone, page, onChange}: Props) {
  const items = page.guestAgenda ?? [];
  const days = eventDayOptions(event.date, event.endDate, timeZone);
  function update(id: string, patch: Partial<GuestAgendaItem>) {
    onChange({guestAgenda: items.map(item => item.id === id ? {...item, ...patch} : item)});
  }
  function add() {
    const id = crypto.randomUUID();
    onChange({guestAgenda: [...items, {
      id, title: "", description: "", startTime: "", dayNumber: items.at(-1)?.dayNumber ?? 1, duration: null,
    }]});
    requestAnimationFrame(() => document.getElementById(`guest-title-${id}`)?.focus());
  }
  return <section aria-label="Guest agenda" className="min-w-0 space-y-4 rounded-xl border border-hairline bg-white p-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-base font-bold">{title}</h3>
      <label className="flex items-center gap-2 text-sm">Show on site
        <Switch aria-label="Show public agenda" checked={page.showAgenda} onCheckedChange={showAgenda => onChange({showAgenda})}/>
      </label>
    </div>
    <p className="text-sm text-muted-foreground">{page.showAgenda
      ? "Add only what guests should see. Your team’s Run of Show stays private."
      : "Your agenda is hidden. You can keep editing it here."}</p>
    <label className="grid gap-1.5 text-sm font-medium">Agenda introduction (optional)
      <Textarea id="registration-agenda-introduction" value={page.agendaIntroduction} rows={2} maxLength={1500}
        onChange={e => onChange({agendaIntroduction:e.target.value})} placeholder="What can guests look forward to?" />
    </label>
    {items.map((item, index) => <fieldset key={item.id} className="min-w-0 space-y-3 border-t border-hairline pt-3">
      <legend className="sr-only">Activity {index + 1}</legend>
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium">Activity name
          <Input id={`guest-title-${item.id}`} value={item.title} maxLength={160} placeholder="Welcome reception"
            onChange={e => update(item.id, {title:e.target.value})}/>
        </label>
        <Button type="button" variant="ghost" size="icon" aria-label={`Remove activity ${index+1}`}
          onClick={() => onChange({guestAgenda:items.filter(row => row.id !== item.id)})}><Trash2/></Button>
      </div>
      <div className="flex flex-wrap gap-3">
        {(days.length > 1 || item.dayNumber > days.length) && <label className="grid flex-1 gap-1.5 text-sm font-medium">Event day
          <select value={item.dayNumber} className="h-10 rounded-lg border border-input bg-white px-2" onChange={e => update(item.id, {dayNumber:Number(e.target.value)})}>
            {item.dayNumber > days.length && <option value={item.dayNumber}>Choose a new day</option>}
            {days.map(day => <option key={day.dayNumber} value={day.dayNumber}>{formatEventDayLabel(day)}</option>)}
          </select>
        </label>}
        <label className="grid min-w-32 flex-1 gap-1.5 text-sm font-medium">Start time
          <Input type="time" value={item.startTime} onChange={e => update(item.id, {startTime:e.target.value})}/>
        </label>
        <label className="grid min-w-28 flex-1 gap-1.5 text-sm font-medium">Minutes (optional)
          <Input type="number" min={1} max={1440} value={item.duration ?? ""} onChange={e => update(item.id, {duration:e.target.value ? Number(e.target.value) : null})}/>
        </label>
      </div>
      <label className="grid gap-1.5 text-sm font-medium">Details for guests (optional)
        <Textarea rows={2} maxLength={1000} value={item.description} placeholder="Meet in the lobby" onChange={e => update(item.id,{description:e.target.value})}/>
      </label>
    </fieldset>)}
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={add} disabled={items.length >= MAX_GUEST_ACTIVITIES}><Plus/>Add guest activity</Button>
      <span className="text-xs text-muted-foreground">Times in {timeZone.replaceAll("_", " ")}. Sorted by time on save.</span>
    </div>
  </section>;
}
