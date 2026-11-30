# Beebizy competitions

Build a reusable, organization-scoped competition platform, not a calendar task list. The supplied January-May 2027 schedule is editable program configuration. No live competition date, official rubric or automatic message consent is assumed.

## User workflow

1. Organizer: create a competition; configure application questions, independent virtual/live rubrics, submission/review windows, secure payment-form and shared slide-deck links, editable message templates and agenda. Preview and explicitly publish the submission portal.
2. Founder: use the competition link; create a private recoverable application; save answers, video/deck links and optional finalist slides; explicitly submit; receive confirmation and next steps. Submitted content is locked. Published feedback and decisions are visible only through that founder's private grant.
3. Organizer: add judges, declare conflicts, assign submitted pitches by round. Private judge links expose assigned applications only. Virtual review defaults to a configurable seven-day window; competition dates are optional until the organizer sets them.
4. Judge: review assigned pitches with the correct frozen round rubric, autosave scores and constructive feedback, declare a conflict or explicitly submit. Other judges' scores stay concealed. Arithmetic uses code, not AI. Live judging uses the same platform with a separate rubric and finalist-only assignments.
5. Organizer: see complete/incomplete review counts and score breakdowns, resolve ties and explicitly choose finalists/winners. Release feedback and decisions deliberately; preview recipients/content before sending instructions, reminders, welcome packets, results, slide links, payment-form requests or feedback requests.
6. Awards: record secure form requested/received/approved and an externally completed payment, amount/reference/date. Beebizy does not charge a card or transfer award money.
7. Wrap-up: collect team/judge feedback and export applications, scores and award tracking to CSV.

## Contracts and persistence

- Dedicated programs, entries, judges, reviews and message records belong to the authenticated workspace. Event-scoped collaborators cannot administer programs.
- Public program metadata excludes entries, emails and scores. Applicant/judge grants are random tokens stored as hashes; URLs use fragments and API grants use headers. Reissuing a judge link invalidates the old grant.
- Every editor stores a complete device recovery copy and serial revision-fenced server autosaves. Conflicts preserve the local copy and offer explicit server reload; no last-writer-wins overwrite. Submitted records and active rubrics are immutable where evaluation has started.
- Communications have durable status and provider idempotency keys. Missing mail configuration is shown honestly. Tests never send email or use paid AI.
- No AI generation is enabled by this change. Existing credit-only/default-off restrictions remain in force. No invented official SCU criteria or live date.
- Unset submission windows do not silently open a portal. Published programs enforce configured opening/closing windows on the server. Review windows are checked at save and submission. Relative deadlines derive only after an actual live date is configured.
- Build on the November20 Studio organization release; do not deploy the old dirty pitch worktree or its conflicting migration.

## Implementation checkpoint - November 28

Working tree: `/Users/tarang/beebizy-competition-workflow`, branch `codex/scu-competition-workflow`, base `deffae1`. The older pitch draft workspace is untouched.

The organizer, founder and judge routes are implemented. A real local-browser walkthrough created a synthetic program, preserved every application answer after reload, explicitly submitted, assigned a judge, submitted an 80/100 scorecard, selected a finalist and released constructive feedback without exposing private judge notes. Captures are in Downloads/Beebizy Competition Platform QA - November28 2026 (actual folder uses spaces around the date words).

All 801 tests across 107 files, type checking, lint and the production build passed. Migrations 0103-0106 are applied additively. They create five competition tables, independent question/rubric policy locks, queue indexes, private survey drafts and award version history. Native SQL verification caught JSONB key-order comparison in rubric locking; that comparison now checks semantic fields and has a regression test. Policy locks prevent changes to active questions/rubrics without invalidating ordinary settings autosave when an application or assignment arrives.

Native SQL verification passed persistence/history, concurrent save fencing, hashed grants, duplicate submission handling, tenant/role denial, frozen rubrics, private feedback release, finalist slide revisions, surveys, external-payment tracking, reviewed message approval, judge revocation/reinvitation and private editor-draft namespaces. Its fresh isolated workspaces were removed, and existing event/registration counts stayed unchanged. Tests run with provider credentials excluded.

Local browser verification covered organizer, founder and judge flows, reload recovery, locked submissions/reviews, an 80/100 score, explicit finalist/winner decisions, private-note concealment, synthetic payment-record reload, recipient previews and duplicate mailing preparation. Organizer, founder and scorecard layouts have no horizontal overflow at 390 CSS pixels. Automatic approval review rejected the UI email-send action because exact outbound-send approval was absent; no email was sent. Provider-disabled tests cover the send contract, not actual delivery.

Release blocked on November 28: `vercel deploy --prod --skip-domain` returned "Your Team exceeded our fair use limits and has been blocked." No candidate was created and no live alias changed. Studio still uses `dpl_AhSkrBL6ybkBs9zoYGEADT3Wtqz4`, verified read-only before staging. Application commits `a4e38c9`, `bba4110`, `92e42d9` and `81f646a` are pushed on `codex/scu-competition-workflow`. Clear the team restriction with its owner, stage the same source, verify the actual deployed HTTP/database flow with confirmations disabled, then promote. Do not describe this as live. No customer competition has been created.

Known scope: uploaded videos/decks are supplied as permissioned HTTPS links. The platform does not yet record or transcode video. Payment forms and the shared finalist presentation use organization-provided secure links; award payouts are tracked, not transferred. AI generation remains disabled. New competitors do not silently inherit the supplied2027 dates or an official SCU rubric.

The separate standards/correctness review caught and resolved stale controller backup writes, recovered-backup acknowledgement, submission-time editing, founder polling acknowledgement and write-response release boundaries. Regression tests cover remount success/failure, recovery-save-reload, private survey conflicts/sharing and founder mutation privacy. Final native SQL checks passed after migration 0106.

November 29 hosting update: the user approved Pro at $20/month with spending controls; the existing Studio team is now active Pro and its soft block is cleared. A $1 additional-usage team budget has 50/75/100% notifications and production pause at 100%. Budget checks are periodic and are not an instantaneous hard cap. Carlin's existing deployment and original RSVP link were restored without deploying application changes. The competition feature is still not live: its staged deployment, deployed end-to-end verification and promotion remain to be completed separately.


## Published checkpoint - November 29

The hosting restriction was resolved and the competition platform is now live at `/app/competitions` on Studio deployment `dpl_9ZMtm23qB95S27BctMSQWDVXHkTf`, application commit `69991df3d5059399e27467448599810fa02e76e6`. Approved automatic assignments and deadline reminders are included. All 813 tests across 108 files and deployed founder, judge, private queue and scheduled-email checks passed. The isolated test workspace was removed; existing customer workflows remain off. Scope, verification and remaining boundaries: `release-2026-11-29.md`. The November 28 blocker above is historical.
