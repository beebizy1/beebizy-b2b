# Conference organizer admin workspace

User stopped video work and requested a real organizer dashboard. The unfinished white-agenda video remains in Downloads; no revised MP4 was rendered. Recording masks and the temporary public bookmark were removed, the recording tool stopped, and the approved Google QA session was restored to five entries before the task changed.

## Required outcome

- A dedicated organization-protected admin view with overview, sessions, attendees, updates, reports, team, imports and access requests.
- Named session rosters and live counts from confirmed registrations/session RSVPs. Public device-only bookmarks are not registrations and are excluded.
- Agenda/time/speaker edits retain full revision-fenced drafts and use the existing single preview/publish path. Existing maps, sponsors, calendar jobs and invitation controls remain intact.
- In-app updates can target the full event or a session. No new client email or announcement is sent by the agent.
- CSV/Excel registration, session-sign-up and event check-in reports. Event check-in is not described as proof of session attendance.
- Organization owners can invite teammates and grant/revoke event-specific conference-admin access without changing a member's workspace role. New invitees join through the existing verified membership flow before receiving additional conference permissions.
- Both access-request types are required: public attendees requesting event entry, and verified staff members requesting event-admin access. Only the organization owner approves elevated staff permissions. Requests must be idempotent, scoped and audited.
- Reviewed imports retain real batch history, preserve existing contacts and existing event registrations, commit new rows atomically and do not send invitations automatically.

## Execution

1. Add typed admin contracts and server summary/roster reads, then build the dashboard shell using the existing white block design.
2. Add event-admin assignments, access requests and import-history schema through generated additive migrations. Preserve organization/event boundaries.
3. Implement owner-only team approvals, public/staff requests and atomic reviewed imports with retries protected by request ids.
4. Expose existing editor/preview/publish and update workflows from the dashboard; add complete draft recovery for new forms.
5. Verify authorization, duplicate approvals/import retries, full-field persistence, reports and actual QA UI. Apply only additive migration, stage and test before promotion. No actual customer permissions, email, payment, or event content is changed for QA.

Baseline: browser and API type checks passed. Latest live application is 82a092b / dpl_CnyzTx1DsNZE7QJPzSkAndfX1ijS. Current branch is codex/attendee-agenda, HEAD 4447b80. Existing conference setup, announcements, invitation receipts, registration check-in, members/invites and spreadsheet parsing are reusable. There is no current session roster/dashboard or durable import history. Session RSVPs already persist in session_rsvps.

## Access-request scope

Attendee requests use an explicit public request form linked from the attendee Event menu and admin Access requests section. They are an optional review/help path alongside the existing open registration page, not a private-registration gate. Approval adds or reuses a free confirmed registration; invitations are sent separately. Anonymous unfinished request details stay on their device and are labelled accordingly. Verified staff request admin access only after joining the organization’s event team.

The additive 0109 migration is applied. Dashboard polling is foreground-only at 20 seconds. Imports show true committed/failed receipts, with no invented history for older imports. Session rosters count selected confirmed registrations, and event check-in remains separately labelled.

## Verified implementation

- Full checks: 840 tests in 112 files, browser/API type checks, lint and production build. Native Node import of shared reports is covered so browser-only resolution cannot mask a function startup failure.
- Native PostgreSQL: 56 assertions in disposable workspaces. Covers 200-row concurrent imports, the 201st registration through concurrent approval, full reports/custom answers, capacity rollback and failed-import retry, owner-only staff grants and revocation, event-only contact isolation, targeted updates, complete private drafts and stale publication fencing. No actual provider calls.
- Live Chrome: named rosters and session filtering, genuine CSV and Excel downloads, team controls, all admin sections, and a 390px layout without page overflow. In the approved disposable UI event, reviewed import and reload recovery produced two records for three people; check-in and undo passed; recovered speaker/room edits were previewed and explicitly published; a public request was explicitly approved into exactly one third registration; an in-app announcement was reviewed and published. No real email or staff permission was changed.
- QA found and fixed a desktop-only duplicate section picker, chronological session ordering, transient-refresh handling, interactive organizer preview choices and an event-only directory reuse boundary. Preview selections stay in memory and never reserve seats.

## First-time organizer path

Open `/conference-admin`, choose the organization and open the conference. Use Sessions to edit the draft, then Review & publish. Import a reviewed CSV in Imports or share the registration page. Attendees shows named session selections and event check-ins; invitations are a separate reviewed action. Publish an in-app notice from Updates, download full CSV/Excel reports from Reports, and review both attendee and staff requests in Access requests. Only the organization owner can grant event-admin rights in Team.
