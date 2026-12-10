import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useData } from "@/data/provider";
import { RegistrationGuestDraftRecovery } from "@/data/registrationGuestDraft";
import { conferenceEntryRequestSchema } from "@/data/conferenceAdministration";
import "./conference-admin.css";

/** Anonymous, unsent details stay on this device. Submission is always explicit. */
export default function ConferenceEntry({ token }: { token: string }) {
  const adapter = useData();
  const event = useQuery({ queryKey: ['conference-entry', token], queryFn: () => adapter.conferenceWorkflow.agenda.publicAgenda(token), retry: false });
  const recovery = useMemo(() => new RegistrationGuestDraftRecovery(
    { get: async () => null, save: async (_event, _key, draft) => draft }, 'public', token,
    `beebizy:conference-entry:${token}`, localStorage, true,
    { id: crypto.randomUUID(), firstName: '', lastName: '', email: '', reason: '' }), [token]);
  const [state, setState] = useState(recovery.state);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState('');
  useEffect(() => { void recovery.start(setState); return () => recovery.stop(); }, [recovery]);
  const change = (key: string, value: string) => recovery.setValues({ ...recovery.state.values, [key]: value });
  return <div className="conf-manager"><main className="cm-card" style={{ maxWidth: 680, margin: '40px auto' }}>
    <Link href={`/conference/${token}`} className="cm-secondary">Back to conference home</Link>
    <h1 className="cm-section-title" style={{ marginTop: 24 }}>Ask to join the event</h1>
    {event.isPending ? <p role="status">Loading the event…</p> : event.error ? <p className="cm-alert" role="alert">{event.error instanceof Error ? event.error.message : 'This event could not load.'}</p> : <>
      <p className="cm-intro">{event.data?.event.title}. The event team reviews your request. Submitting this form does not reserve a session or send an invitation.</p>
      {sent ? <div className="cm-notice" role="status">{sent}</div> : <form className="cm-form" onSubmit={e => {
        e.preventDefault(); setBusy(true); setError('');
        void (async () => {
          const values = { ...recovery.state.values }, input = conferenceEntryRequestSchema.parse(values);
          const result = await adapter.conferenceWorkflow.admin.requestEntry(token, input);
          recovery.complete(values); setSent(result.message);
        })().catch(error => setError(error instanceof Error ? error.message : 'Your request could not send. Your input is kept.')).finally(() => setBusy(false));
      }}>
        <p className="cm-note" role="status">{state.message || 'Unsent details are saved on this device only.'}</p>
        <fieldset disabled={busy} className="cm-form">
          <div className="cm-form-row">{(['firstName', 'lastName'] as const).map(key => <label key={key} className="cm-field">{key === 'firstName' ? 'First name' : 'Last name'}<input required maxLength={100} autoComplete={key === 'firstName' ? 'given-name' : 'family-name'} value={state.values[key]} onChange={e => change(key, e.target.value)} /></label>)}</div>
          <label className="cm-field">Email<input required type="email" maxLength={320} autoComplete="email" value={state.values.email} onChange={e => change('email', e.target.value)} /></label>
          <label className="cm-field">Message to the event team (optional)<textarea rows={4} maxLength={1500} value={state.values.reason} onChange={e => change('reason', e.target.value)} /></label>
          {error ? <p className="cm-alert" role="alert">{error}</p> : null}
          <button className="cm-primary">{busy ? 'Sending request…' : 'Send entry request'}</button>
        </fieldset>
      </form>}
    </>}
  </main></div>;
}
