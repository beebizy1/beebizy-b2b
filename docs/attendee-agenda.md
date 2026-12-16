# Attendee agenda

Status: the real organizer, publishing, private attendee, invitation, feedback and calendar backend are implemented. Additive migration0108 is applied. Full automated and native SQL checks passed. Production app deployment and real provider/browser verification are the next release gates; see conference-implementation-status.md.

Build a dedicated attendee session catalogue and personal schedule for multi-day conferences. Public sessions are separate from internal Run of Show cues. Attendees browse every published session, RSVP through a private registration link, and see selected sessions in My schedule. Parallel sessions, event-local dates, capacity limits, conflicts and cancellation must be explicit.

Google Calendar is opt-in and syncs only Beebizy-managed session entries. Beebizy is authoritative for session details and RSVPs; personal Google events are neither read nor changed. Apple/Outlook use a private, read-only subscription feed, refreshed on the calendar provider's schedule. A downloaded ICS file is a snapshot, not live sync.

Organizer session editors recover complete drafts locally and through revision-fenced private server drafts. Publishing is explicit. Attendee choices persist in the database, scoped to confirmed registrations and their event. Secure email recovery must not reveal whether an address is registered. Access and feed credentials are separate, hashed and revocable. RSVP capacity/conflict checks run in a serialized transaction. Provider failure must not discard a saved RSVP; retry dirty calendar connections with bounded work.

Verification must cover two-day parallel sessions, selecting 5 of 15, refresh recovery, another attendee's isolation, capacity races, conflicts, schedule changes/cancellations, stable calendar IDs, OAuth replay protection and Google API retries. Use isolated sample events and provider mocks; no unsolicited invitations, registration changes or calendar writes for customers.

## First-time workflow

Organizer: Create event → Add sessions → Make it yours → Preview → Publish & invite. Session and sponsor drafts remain visible until saved; moving between steps never silently sends messages. Preview the actual entered event before reviewing launch. Publishing the app and sending private invitations are separate actions.

Attendee: Open private invitation → Choose day → Add sessions → My agenda → Connect calendar. All event days remain visible, including days with no announced sessions. Selecting one parallel session leaves other options visible and explains time conflicts. Resuming opens the saved agenda directly. Calendar completion must come from a real connected provider or subscription action, not merely opening the dialog.

Current preview: /conference-preview, local port 4201. It opens with an empty-agenda starting option and a saved-agenda resume option. Organizer drafts use a separate local key; the original sample’s five saved QA choices remain preserved. No live event, email or calendar entry is created.
