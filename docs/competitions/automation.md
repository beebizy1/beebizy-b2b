# Competition automation

Use the local Aiden-inspired Product Craft skill for a guided, evidence-backed workflow, and the existing CI/review pipeline for implementation verification. This is not an official Aiden product or an unrestricted coding-agent swarm.

The first release automates balanced judge assignment and deadline reminders. An owner/admin chooses an explicit judge pool, review counts and reminder policy, then approves the saved rules. Autosave never activates a rule. Any subsequent rules or competition-settings revision requires approval again. Pause is immediate for new work; work already submitted to an external provider cannot be recalled.

Assignments start only inside the configured virtual/live windows. Only submitted applications are eligible; live assignments require an organizer-selected finalist/winner. Self-review, declared conflicts, inactive judges and duplicate assignments are excluded. Results, winners, feedback release and money movement remain explicit organizer actions.

Reminders default to preparation of recipient drafts. An organizer can explicitly approve automatic sending for the chosen judge pool and approved template. One reminder per judge/round/deadline, only while reviews remain incomplete. Reminders never go to founders or unrelated contacts. Two failed automatic attempts require review. Missing dates, a short judge pool or provider failure appear as needs-attention states.

A private scheduled queue checks approved workflows every 15 minutes. SQL revision/lease fences and stable outbox IDs prevent overlapping workers from duplicating work. No AI model is used. Existing customer workflows stay off by default.

Implementation checks: deterministic planner tests, adapter/router contracts, real isolated SQL concurrency and authorization checks, local desktop and 390px flow checks, separate correctness/standards review, full CI and staged deployment verification. These gates run without live provider credentials in CI. The feature was promoted after actual staged HTTP and queue verification on November 29. The scheduled path delivered one test reminder to the verified operator Gmail; manual replay did not duplicate it. See `release-2026-11-29.md` for deployment and cleanup evidence.
