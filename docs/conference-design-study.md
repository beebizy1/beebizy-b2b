# PigeonBox reference study for Beebizy Conference

Reference requested by the user: https://usepigeonbox.com/. Public source inspected at commit `f9138892f51aeebd3e2b3f0898aea82ee7e0192e` in https://github.com/aiden-guan/pigeonbox. The live homepage, expanded fictional-mail demo, command palette and computed typography were inspected in the browser. Public code was read, not installed or executed.

The rejected conference preview was too muted and text-heavy, with small utility text, a conventional card list and no strong visual signature. Preserve its working choices/recovery, but replace its composition and hierarchy before continuing backend integration.

## What the reference actually does

- Product tokens distinguish body, metadata, control, reading and display roles. The current extension uses 100/180/260/680ms motion roles and cubic-bezier(.22,1,.36,1), with a reduced-motion override. The live marketing heading uses a native serif around 75px; this is not the product's everyday body type.
- `ui/dispatch-motion.ts` measures stable IDs, subtracts nested parent motion, captures visible positions on interruption, and removes inert exit clones. It animates changes rather than replacing a complete screen with a crossfade.
- `ui/continuity.ts` transfers measured geometry, not sensitive content. Its temporary sheet is inert; the reading text moves separately from the surface. Geometry expires and cancellation cleans up.
- `workspace/PigeonBoxWorkspace.tsx` is shared product content. Data state, request state and presentation state are separate. `workspace/session.ts` protects unfinished, account-scoped input when a view transfers.
- `tests/browser/dispatch.spec.ts` checks the launcher's actual bounds, focused input, return focus, narrow widths and reduced motion. These are behavioral proofs, not just screenshots.

## Beebizy translation

The first two boxed compositions were rejected. The user then chose the most impactful direction and asked for a memorable workflow from scratch. The current design is an open, borderless programme: event identity in the left rail, time-led session rows, details unfolding in place, a hand-drawn SVG date mark, and a short bee handoff only after a saved selection. The bee spritesheet is drawn in Python/Pillow by `scripts/generate_conference_bee.py`, with no generated imagery or copied reference assets.

The welcome explains four actions: choose a day, add sessions, open My agenda, connect a calendar. Guidance follows real selection state and never marks an unconnected calendar complete. Organizer setup starts empty with five stages: create event, add sessions, make it yours, preview, publish/invite. Unfinished text and edits persist locally in the explicit preview. The organizer’s own validated data produces the attendee preview; the final launch explanation does not pretend live publishing has happened.

Keep the Beebizy mark and yellow, own event content, typography roles and mobile layout. Do not reuse PigeonBox's name, bird, artwork, copy, backend or synthetic mail. No generated imagery. The patterns above inform independently authored React/Motion components.

## Product boundaries

The new client app is separate from Santa Clara competitions and the Studio interface, but shares Beebizy's organization backend. Required scope: multi-day parallel sessions, personal RSVPs, Google sync, Apple/Outlook subscriptions, sponsors, exhibitors/booths, venue maps, admin agenda editing, in-app announcements and attendee session/speaker feedback. Competitor references: Cvent Attendee Hub and Whova. The current standalone preview is explicitly fictional; live provider actions remain separate from preview interactions.
