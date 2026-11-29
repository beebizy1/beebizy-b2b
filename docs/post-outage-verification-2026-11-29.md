# Post-outage functional verification

The existing November 20 Studio deployment was tested after the November 29 hosting recovery. No application deployment was required for these checks.

Real RSVP and free-ticket checkout confirmations reached the operator's Gmail inbox from hello@beebizy.com. The RSVP used the actual browser form; free checkout returned 201 and persisted a paid, zero-amount order with no Stripe session.

The user approved temporarily changing the existing synthetic Jordan HubSpot contact's firstname and restoring it. Both changes propagated automatically into Beebizy, with no manual sync, no sync error and 201 registrations retained in the demo event. This verifies company portal 247905640, not SCU's separately owned HubSpot account.

The actual Google Calendar Settings catch-up action succeeded. A description change in the existing TEST ONLY demo event appeared in Google; a Google-origin change reached the saved Beebizy event about 1.3 seconds later through the webhook. The exact original description was restored and verified. This verifies the currently connected work Calendar, not every user's connection.

Payments/Deposits SQL verification passed: a synthetic $500 contract minus a $100 paid deposit left $400; final-paid without a payer failed validation; an explicit synthetic final-payment record reduced outstanding to $0. No money moved. An invalid signature against the deployed Stripe webhook returned 400.

Paid checkout is not ready. It returned 409 because the organizer has not connected ticket payouts. The configured production Stripe key was checked narrowly in memory and Stripe returned 401/api_key_expired. It is a test key, and live charging remains locked. Self-serve subscription checkout also remains intentionally disabled. Do not bypass those gates or claim that free checkout proves paid processing. An authenticated company Stripe connection, valid test credentials and authorized sandbox payout onboarding are required before a full paid checkout/webhook/refund test. No live charge was authorized or made.

All 32 focused tests across billing, commerce, HubSpot and Calendar passed; type checking and lint passed. The new isolated QA workspace and its records were removed after private evidence capture. Carlin's 53 registrations and the old 201-person HubSpot demo were preserved. The complete operator-facing report is Downloads/Beebizy Functional Verification - November 29 2026.md. Private QA evidence in Downloads must never be committed or uploaded.
