# Competition experience refinement

Status: deployed November 30 after the user approved the frontend preview. Branch `codex/competition-experience`, based on `2af0951abeb9bf4e0a25ebaecbde6def9e460fec`. The live Studio remains on `dpl_9ZMtm23qB95S27BctMSQWDVXHkTf`.

The user rejected the competition frontend while we were recording an SCU walkthrough. Refine the working product first, then record the complete founder-to-judging-to-results video. Preserve Beebizy's identity, use Santa Clara's existing logo when the configured organization is Santa Clara University, avoid combining competing accent palettes, and build all visuals in code.

## Implemented direction

- Dedicated public masthead, intentional type hierarchy and split application introduction/start form.
- Founder workspace with three steps: details, pitch, review/submit. Complete document autosave and recovery keys remain unchanged. Locked applications use a summary instead of disabled form fields. Results and feedback have a clear focal point.
- Judge assignment sidebar, separate pitch/scorecard views, accessible native radio scores, draft weighted totals, distinct constructive feedback/private notes, readable completion state.
- Organizer Overview derives its next step from actual program, submission and review state. Compact horizontal navigation replaces numbered button blocks. Applications use a master/detail layout with a selected row and a mobile scroll to the loaded detail.
- Setup subnavigation, quieter draft/version controls, and an automation editor/status layout provide hierarchy without altering approval rules.
- Native browser confirmations replaced for application submission, scorecard/conflict submission, result release/hide and judge revocation. Result-release confirmation retains the displayed record revision for the server's compare-and-swap check. Existing rare award/recovery confirmations remain unchanged.
- Small state transitions and keyboard roving tabs; reduced-motion support. Styling is confined to the competition experience, not Carlin's event registration or the rest of Studio.
- Judge portal includes only the already-public organization name for consistent branding. No new permission, credential, migration or AI call.

## Verification and remaining work

813 tests across 108 files, type checking, lint and production build passed after the core redesign. Tiny copy/docs refinements followed; rerun the relevant final checks before release. No live deployment or customer-data edit occurred.

Earlier Chrome recording stalled at a native submission dialog. The user then explicitly requested a frontend review before continuing the video. That recording activity was closed and a separate in-app browser preview was opened. Do not return to the old Chrome recording workflow or restart the video until the user has reviewed the design. No other browser driver was used.

After control returns: inspect actual wide/narrow screens, contrast/long titles/keyboard/reduced-motion and empty/error states; run a fresh complete sample workflow with real UI actions; verify draft recovery, score submission, explicit result release and founder privacy. Review/fix visual problems, then stage and test before promotion. Preserve the live customer data and do not assume automated tests prove the visual design.

The capture project is `Downloads/Beebizy Demo Video/Santa Clara Competition Walkthrough`, initialized with HyperFrames 0.9.104. Four initial screenshots came from the old UI and should be replaced with new actual captures. Do not present the old frames as the redesigned product. Use the existing local Kokoro voice engine; no paid AI generation or image generation. Finish a narrated animated MP4 and editable source in Downloads after the real walkthrough is captured.

## Local sample

Chrome beebizy.com profile stores sample program `ca67a480-0ea7-427d-be01-ec88aa11395c`, public token `8b80c8ca-5ae5-4a0d-9965-e50d1bb9d794`, with fictional Maya Chen / Campus Loop. This is browser-demo data, not SCU's live competition. Private grants stay in temporary operator files and browser state; do not commit them. Dates are temporary open demo windows, not official 2027 SCU dates.


## Design preview handoff

The user has asked to see and assess the redesigned frontend before any more video work. Four actual desktop screenshots are in `Downloads/Beebizy Competition Design Preview`: founder entrance, three-step application, judge scorecard and organizer Overview. Corresponding interactive tabs were left open in the in-app browser with local sample data. No customer account, message, payment or published deployment was changed.

Observed UI checks: application start, details-to-pitch navigation, complete answer recovery after hot reload, manual judge creation/assignment, private assignment navigation, radio scores and autosave. Visual inspection found that the new draft score used the submitted-only ranking helper; a separate pure preview calculation now displays 85.0/100 for the complete sample while the unsubmitted review remains excluded from official results. Typecheck, lint and 24 focused competition/automation tests pass after this fix, including the new draft-versus-submitted regression. The preceding complete suite passed 813 tests; do not describe that as a new complete 814-test run. Full mobile, keyboard/reduced-motion and submission/result-release browser verification still remain before release.

Current IAB sample uses program `c1370433-930c-433c-843d-ebb6c2dcf90b`, titled Business Pitch Competition, organization Santa Clara University. A fictional Maya/Campus Loop application remains a draft. Fictional Dr. Ana Rivera has one assigned Bright Campus pitch and a saved 85/100 draft scorecard, not submitted. Existing historical QA records are also present. Private grants stay in browser state and are not committed. Wait for the user's design feedback; do not deploy or continue the film merely because the preview was shown.


## Release authorized - November 30

The user approved the shown design and explicitly requested deployment plus a smooth narrated video from all three roles. The previous design-review hold is lifted. The complete suite now passes 814 tests across 108 files, typecheck, lint and build. Browser demo verification passed complete draft recovery, application review/confirmation/submission lock, private judge assignment, 85/100 weighted score, separate public feedback/private notes, scorecard confirmation/lock and explicit finalist release. Before release the founder saw no decision; after release only constructive feedback appeared. Actual local UI captures are retained in the video project's `assets/screens-v2` with a capture ledger. No external message or customer record was changed. Stage and verify the actual deployment before promotion, then finish the video using those observed states. Local capture uses native CUA `getScreenshot`; the alternative `tab.screenshot` disturbed transient page state and should not be used for these frames.


Published release and completed verification: `release-2026-11-30.md`. Earlier design-review holds in this history are superseded by the explicit November 30 deploy-and-video request.
