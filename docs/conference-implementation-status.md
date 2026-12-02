# Conference app release status

Worktree: /Users/tarang/beebizy-attendee-agenda. Branch: codex/attendee-agenda. Base: origin/main5ab5ce5. User explicitly requested the actual working/deployed app, publishing, invitations and Google/Apple/Outlook sync. Latest design steering: the welcome right side felt odd. Detached numbered list is now below the introduction; verified visually in IABtab16.

## Current implementation

- Real routes: /conference-admin, /conference-admin/:id, /conference/:token and /agenda/:id. Separate organizer/attendee layout; existing Studio and SCU competitions preserved. Preview remains isolated at /conference-preview.
- Five-stage organizer workflow starts empty, recovers complete private drafts, creates an event through the existing quota path, saves revision-fenced documents, previews the actual entered event, and publishes atomically. Recovered drafts retain their base revision and require an explicit choice when the saved event is newer. Content maps/exhibitors and the core draft share the same event transaction lock. There is only one session publishing path.
- New registration confirmation and email include the newly created primary attendee’s private agenda link. Existing registration recovery uses email and a generic response, not email-only authentication. No additional guest’s private link is exposed.
- Real invite selection,25per-send, explicit review checkbox, encrypted invitation body, durable send status and stable provider idempotency key. All selected registrations are validated before any send. No customer invitation has been sent by the agent.
- Private attendee choices use serialized capacity/overlap checks. Full agenda/My agenda, multi-day dates including empty days, refresh/resume, maps, exhibitors, sponsor branding, uploaded logo, cancellation from draft, configured livestream links, in-app updates/read receipts and private feedback drafts/explicit submission are wired.
- Google OAuth reuses the existing callback through signed agenda.* state, one-time nonce and expiry. Refresh credentials encrypted. Per-connection leased worker writes only precisely marked managed IDs, with generation changes after tombstones, payload receipts, ownership checks and no calendar invitations. Switching accounts requires disconnect; tokens are never reused across different accounts. User disconnect stops new work and leaves existing entries as described.
- Queue worker api/attendee-calendar-sync.ts and15-minute fallback configured in vercel.json. Bounded paginated scan dispatches per-registration jobs; pending work retries. Not deployed yet, so real queue delivery still needs verification.
- Private RFC5545 feed supports Apple/Outlook subscriptions, stable UIDs, revision sequence and cancellation tombstones; download is labelled a snapshot. External provider refresh timing is outside Beebizy’s control.

## Verified

- Full npm run verify: typecheck/lint,828tests across111files and production build passed. Existing sourcemap notices and large legacy entry chunk warning remain.
- Native SQL verifier scripts/verify-conference.ts passed using two fresh QA workspaces in the real database, then removed both. Verified creation idempotency, draft/publish boundaries including map/exhibitor changes, tenant/role denial, stale revision, one-winner capacity race, rollback of a too-small published capacity,5-of15choices, private token isolation, invitation preflight/deduplication, private feedback boundary, Google add/update/remove/re-add, OAuth replay, live ICS route and revocation.
- Provider calls in native verification are explicit intercepted fixtures. No email or Google request is transmitted by that verifier. Log: /private/tmp/beebizy-conference-native-verification.log.
- Production migration0108_dark_madelyne_pryor applied successfully. It creates11new conference tables, indexes and foreign keys. No existing customer table or record was changed.
- CUA Chromeprofile4 (beebizy.com) has a valid Tarang Studio session in company workspace. Opened test tab1644066068 at /app; it showed17events,1186attendees,1381registrations,1346confirmed. Feedback chat was empty and closed. No customer record changed.

## Deployment and real verification still required

1. Commit verified candidate, deploy production-target with --skip-domain so production Secrets remain available while aliases stay unchanged. Inspect candidate/API health, then promote existing Studio alias as authorized. Preserve the canonical-host guard, existing workers and spend controls. No new billing or AI calls.
2. Use CUA only for browser interaction. Chrome4 tab1644066068 is signed in and marked handoff; no manual takeover is pending. IAB2 tab16 is the coded preview, marked deliverable. Browser activity was closed with Checked layout and live sign-in. No viewport override is active.
3. Walk the real organizer from scratch through publish, actual registration/private attendee handoff, invitation to operator only, session selection, actual Google OAuth and automatic add/edit/remove. Verify real email receipt and deployed queue delivery. Finish by removing only clearly identified test calendar entries/data, leaving customer records untouched. Apple/Outlook feed is implemented and structurally tested; their own client ingestion/refresh has not been observed.
4. Check narrow deployed UI, API errors and regression public links. Record exact deployment/commit and real versus fixture evidence. Push/PR/CI/main integration and update release documentation. Do not claim real providers passed before observing them.

## Operational facts

Project .vercel/project.json is linked to prj_G0cmvYRmq1vshnh7UVQqxfvPuHid, team_UmmqnPfj1CVsWFcDNkEg5hqL. Stable app origin is https://beebizy-studio-preview.vercel.app; public config was checked. Vercel CLI needs require_escalated network. Production Secrets cannot be exported;12Secret values, including Google/Resend/Clerk, remain runtime-only. Do not weaken their type or ask the user to paste them. No broad .env export was made.

Successful migration command: vercel env run --environment production --project <id> --scope <team> -- npm run db:migrate. Native verification: same prefix then -- ./node_modules/.bin/tsx scripts/verify-conference.ts. Using node --import failed because the CLI parsed that flag itself; do not repeat that invocation.

No new app deployment or Git commit/push has occurred at this checkpoint. Native temporary workspaces were removed. Original local preview’s five QA choices remain in its original key; the newer first-visit sample has one choice, and a separate local organizer draft has one session/sponsor. Those are device-only fixtures.

## Pre-promotion checkpoint

Local feature commits:422207b(domain/schema),2fc7880(server/adapters),56148e3(UI). Refreshed origin/main remains5ab5ce5, no newer work was lost. Actual Studio alias still uses dpl_9DotMAHGNYC9snbi4HnhnfNGgagf; verified before promotion.

First unpromoted production-target candidate: https://beebizy-b2b-d9xiytgq3-taranggoyal2000-8594s-projects.vercel.app. DO NOT PROMOTE: review identified Node per-file import spelling issues in new data modules. Relative explicit .ts imports now emit correct .js paths. API compiler also exposed two pre-existing shared-code typing issues (unknown response JSON, browser window reference); guarded without changing intended behavior. Added typecheck:api to verify/CI. Root+API typechecks, lint,828tests/111files and build now pass.

Independent read-only review identified concurrent first-publish token rotation and stale ExtraEditor recovery. Fixed with SQL coalesce of existing share_token under the event lock, plus persisted content baseRevision and explicit recovery choice. Focused re-review found both resolved and no additional Critical/Required issue. Native SQL verification now includes concurrent first publishes returning the same link, and passed.

A server startup smoke invocation (`vercel env run ... -- node /private/tmp/beebizy-conference-api-emit/smoke.mjs`) unexpectedly created a separate new Vercel project/deployment instead of running the intended local check. Do not repeat it. Use direct remote API health checks for emitted-runtime proof, not that invocation. Main Beebizy project link and alias are unchanged. Test project is smoke, prj_dFKMKxpo7pYOHKMxsFtHQ4mwe6lu, deployment dpl_6aGSpSZ1zfZBRKQxjnqgXmcaAKfp, alias smoke-five-xi.vercel.app. It has Vercel Authentication protection and no environment variables (read-only env-name audit confirmed). No production secrets or customer records were copied into its environment. Cleanup permission is pending in request_user_input_async; the deployment skill requires asking before undoing a new project's first deployment. Do not delete it without that reply. This is not a browser takeover; ordinary code/deployment work remains possible.

Next: commit current corrections, deploy a corrected candidate to the existing Beebizy project with --prod --skip-domain, verify actual API status including old RSVP route, promote only the corrected candidate, then run real UI/email/Google/ICS checks in signed-in Chrome4 tab1644066068. Clean the smoke project once the user approves and complete PR/CI/main/release evidence.
