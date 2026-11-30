# Competition experience refinement

Status: local implementation, not deployed. Branch `codex/competition-experience`, based on `2af0951abeb9bf4e0a25ebaecbde6def9e460fec`. The live Studio remains on `dpl_9ZMtm23qB95S27BctMSQWDVXHkTf`.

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

Browser capture is awaiting manual return of control. Chrome's beebizy.com profile stalled on the sample founder's native 'Submit this application?' dialog. Takeover was requested. Do not use CUA until the user dismisses it and returns control. Do not bypass through another browser driver. An asynchronous question is pending. The user has not confirmed dismissal yet.

After control returns: inspect actual wide/narrow screens, contrast/long titles/keyboard/reduced-motion and empty/error states; run a fresh complete sample workflow with real UI actions; verify draft recovery, score submission, explicit result release and founder privacy. Review/fix visual problems, then stage and test before promotion. Preserve the live customer data and do not assume automated tests prove the visual design.

The capture project is `Downloads/Beebizy Demo Video/Santa Clara Competition Walkthrough`, initialized with HyperFrames 0.9.104. Four initial screenshots came from the old UI and should be replaced with new actual captures. Do not present the old frames as the redesigned product. Use the existing local Kokoro voice engine; no paid AI generation or image generation. Finish a narrated animated MP4 and editable source in Downloads after the real walkthrough is captured.

## Local sample

Chrome beebizy.com profile stores sample program `ca67a480-0ea7-427d-be01-ec88aa11395c`, public token `8b80c8ca-5ae5-4a0d-9965-e50d1bb9d794`, with fictional Maya Chen / Campus Loop. This is browser-demo data, not SCU's live competition. Private grants stay in temporary operator files and browser state; do not commit them. Dates are temporary open demo windows, not official 2027 SCU dates.
