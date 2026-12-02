# Cvent pricing and Beebizy infrastructure cost research

Researched December 2, 2026. USD, before tax. Read-only research; no accounts, plans, production data or application code changed.

## Findings

Beebizy's present scope can plausibly cost cents or fractions of a cent per registration at scale. A reasonable planning model produces about **$52/month at 1,000 registrations, $90 at 10,000, and $747 at 100,000**. These are whole-service infrastructure estimates, including a production email plan, not measured bills or a capacity guarantee. Heavy polling and larger database responses can increase them substantially.

**$7 is the user's quoted Cvent example, not a verified universal Cvent list price. Cvent's current per-registration profit is unknown.** Its price buys software and service, rather than reimbursement for one database insert. Beebizy can charge much less while still funding support, development and profit.

## What Cvent actually publishes

Cvent's [current pricing page](https://www.cvent.com/en/event-management-software/cvent-pricing) requests a quote. It separates Registration, Attendee Hub and OnArrival, offers Professional and Enterprise packaging, and advertises 24/7 customer support. Enterprise includes additional licenses, API access, MFA and SSO; implementation, event building and other services are also offered. Its [vendor-authored AWS Marketplace pricing dimension](https://aws.amazon.com/marketplace/pp/prodview-qdboyxhrrtzmw) describes an annual license fee plus a per-registrant fee. Neither establishes a universal $7 rate.

Cvent's [Pay-as-you-go signup FAQ](https://accounts.app.cvent.com/paygo/signup?template=paygo-scrollable) describes a different option: a per-registration fee, revenue share and, if used, Cvent Payment Services fees. It directs customers to the launch/billing screen for their actual price. Check the relevant order form and modules before comparing totals.

Why charge much more than server costs? Cvent's product packaging includes enterprise functionality and customer service. Engineering, security work, support, implementation and sales all require funding. Buyer willingness to pay and negotiation also influence a software price; that is an economic interpretation, not a disclosed allocation of the $7 example. Beebizy's external streaming links are a different scope from a package including video production or extensive onsite services.

### What public financials can and cannot tell us

For **fiscal 2022**, Cvent reported $630.558m revenue, $247.854m cost of revenue and $382.704m gross profit, a **60.7% GAAP gross margin**. Sales/marketing was $176.959m, R&D $130.620m and G&A $102.544m. Cost of revenue included support/hosting personnel, cloud capacity, licenses, onsite/virtual services, merchant interchange and software amortization. The filing says solution costs were shared rather than tracked by product. These are company-wide historical figures, not registration unit economics. [Cvent 2022 Form 10-K](https://www.sec.gov/Archives/edgar/data/1827075/000095017023007888/cvt-20221231.htm).

Its **2022 net loss was $100.3m**, approximately -15.9% of revenue. Gross margin was therefore not the amount owners kept as net profit. [2022 earnings release filed with the SEC](https://www.sec.gov/Archives/edgar/data/1827075/000095017023007711/cvt-ex99_1.htm).

Blackstone completed the acquisition in June 2023 and Cvent's shares ceased trading. Current internal registration costs and margins are not established by these historical disclosures. [Cvent acquisition announcement](https://www.cvent.com/en/press-release/blackstone-completes-acquisition-cvent). Do not multiply $7 by 60.7% and present the result as current registration profit, or subtract Beebizy's cost estimate from Cvent's price to claim Cvent's profit.

## Current published provider rates

These are current public list prices, not an audit of Beebizy's invoices. The repo records an existing Vercel Pro one-seat plan and Neon Marketplace `launch_v3`; confirm any legacy/Marketplace terms before budgeting from an invoice.

| Provider | Rates used or relevant limits | Primary source |
| --- | --- | --- |
| Vercel Pro | $20/month platform fee includes one deploying seat and $20 monthly infrastructure credit. Credit expires monthly. | [Pro plan](https://vercel.com/docs/plans/pro-plan) |
| Vercel Functions, Washington DC reference region | Active CPU $0.128/hour; memory $0.0106/GB-hour; invocations $0.60/million. Memory continues during I/O; concurrent requests can share an instance. Pro meters usage from the first unit against credit. | [Functions pricing](https://vercel.com/docs/functions/usage-and-pricing) |
| Vercel on-demand network/storage | CDN requests $2/million; browser data transfer $0.15/GB; origin transfer $0.06/GB; Blob storage $0.023/GB-month. Regions differ. | [Regional rates](https://vercel.com/docs/pricing/regional-pricing/iad1) |
| Vercel Queues | Reference rate $0.60/million operations; send/receive/delete/notify etc. count separately, with 4 KiB chunks and some 2x operation multipliers. Callback functions cost extra. | [Regional rates](https://vercel.com/docs/pricing/regional-pricing/iad1), [queue metering](https://vercel.com/docs/queues/pricing) |
| Neon Launch | $0.106/CU-hour; $0.35/GB-month database; history $0.20/GB-month; snapshots $0.09/GB-month; public transfer 500 GB/project/month then $0.10/GB. No monthly minimum; paid usage does not inherit free quotas. | [Neon pricing](https://neon.com/pricing) |
| Resend transactional | Free: 3,000/month but 100/day. Pro: $20/month for 50,000, then $0.90/1,000; also $35/100,000 and larger Scale plans. | [Full official price table](https://resend.com/pricing.md) |
| Resend overages | Must be enabled; charged in started 1,000-email buckets. No daily limit on paid plans does not mean unlimited sending speed. | [Overage mechanics](https://resend.com/changelog/pay-as-you-go-pricing), [rate limits](https://resend.com/docs/api-reference/rate-limit) |
| Clerk | Hobby includes 50,000 monthly retained users. Pro $25/month monthly or $20/month billed annually; first 50,000 included, then starting $0.02/MRU. Clerk Organizations and enterprise connections have separate conditions. | [Clerk pricing](https://clerk.com/pricing) |

Only organizers/staff use Clerk in this design. An attendee accessing a private capability is not thereby a Clerk user. A Beebizy workspace stored only in Beebizy's database is not a billable Clerk Organization. The model assumes organizer/staff counts remain within Hobby limits and no paid auth features; add the actual Clerk plan if required.

Vercel also offers **Flat Rate CDN**, with 1m requests/1 TB included in Pro, then $20/month for 10m requests/50 TB, $100 for 50m/50 TB, $300 for 150m/50 TB. It requires configuration; this research did not verify whether the existing team has it enabled. The estimates below use on-demand network rates so they do not silently assume that entitlement. [Flat Rate CDN](https://vercel.com/docs/pricing/flat-rate-cdn).

### Google Calendar and ICS

Google's current Calendar REST quotas list **10,000 requests/minute/project and 600/minute/user/project**, plus operational limits. Standard Tier does not generate Cloud charges. From **April 1, 2027**, Scaled Tier Calendar REST billing has a **1m successful-request/day allowance per billing account**, then **$0.25/1,000** in the Plus bucket. The 5,000/day limit advertised for MCP is not the Calendar REST limit. [Calendar quotas](https://developers.google.com/workspace/calendar/api/guides/quotas), [unit pricing](https://developers.google.com/workspace/guides/quota-pricing), [rollout dates](https://developers.google.com/workspace/guides/quota-usage-tiers).

Use $0 Google provider spend for the current model; preserve queue throttling and monitor peaks. After enforcement, 2m successful Calendar REST requests in one day on Scaled Tier would cost $250 above the daily allowance. Ordinary private Apple/Outlook ICS feed requests consume Beebizy function/network/database resources in this model; they do not introduce a paid Apple/Outlook API call.

## Reproducible planning model

Assumptions below are estimates, not observed telemetry. N is total registrations across the shared service in a month. A registration is not assumed to be a new organizer account. Existing historical data, attachments and all other Beebizy products may add costs beyond this model.

The current attendee page sets `refetchInterval: 30000` and disables background polling in `src/screens/conference/ConferenceLive.tsx`. Two foreground hours alone generate about 240 reads. The base scenario adds ten other calls per registration. Low usage means short visits; high usage allows eight foreground hours, updates/retries, heavier responses and slower functions.

| Assumption per registration | Low | Base | High |
| --- | ---: | ---: | ---: |
| Transactional emails, including reminders/recovery links | 1 | 3 | 8 |
| Total function calls, including reads/check-in/feed/jobs | 30 | 250 | 1,000 |
| Active CPU per call | 5 ms | 15 ms | 50 ms |
| Wall time / allocated memory per call | 100 ms / 1 GB | 250 ms / 1 GB | 750 ms / 2 GB |
| Mean API response / database result per call | 5 / 10 KB | 25 / 25 KB | 100 / 100 KB |
| Static frontend/media delivered | 3 MB | 10 MB | 20 MB |
| Additional static CDN requests | 20 | 20 | 20 |
| Queue metered operations, averaged across all registrations | 1 | 5 | 20 |

All function requests are counted through the CDN. Memory is conservatively charged without shared-instance savings. API responses are counted for both origin and browser transfer. KB/MB/GB use decimal units for transparent arithmetic. Database egress is counted separately from browser egress. Public/global caching is not assumed for private attendee responses. No hosted video is included.

Database compute is a separate assumption: request count does not determine CU-hours without measurements.

| Monthly registrations | Low CU-hours / DB GB | Base CU-hours / DB GB | High CU-hours / DB GB | Blob GB, all cases |
| ---: | ---: | ---: | ---: | ---: |
| 200 | 10 / 1 | 50 / 1 | 182.5 / 2 | 1 |
| 1,000 | 20 / 1 | 100 / 2 | 365 / 5 | 1 |
| 10,000 | 100 / 2 | 250 / 10 | 730 / 25 | 5 |
| 100,000 | 300 / 10 | 750 / 50 | 3,000 / 100 | 25 |

High's smallest DB assumes 0.25 CU always on for 730 hours. Add history storage equal to half of live DB size and one retained full-size snapshot, giving $0.54 per modeled live DB GB-month. Scheduled workers and frequent traffic can prevent scale-to-zero, even when registrations are low. Storage is retained volume, not just that month's signups; continued accumulation changes this table.

Calculation:

- Functions = calls × (CPU-seconds × $0.128/3,600 + wall-seconds × GB × $0.0106/3,600 + $0.60/1m).
- Network = CDN requests × $2/1m + browser GB × $0.15 + origin GB × $0.06.
- Vercel bill = $20 + max(0, modeled metered usage - $20); credit is applied once across resources. Blob storage and queue operations are included. Tiny Blob operation fees, builds and unrelated workloads are excluded.
- Neon = CU-hours × $0.106 + live DB GB × $0.54 + max(0, DB egress GB - 500) × $0.10.
- Email = $20 + $0.90 × ceil(max(0, emails - 50,000)/1,000). This deliberately holds the smallest paid plan with overages, rather than optimizing plan selection. Higher allowances can lower the bill. It assumes permission to send, functional domain authentication and the relevant quotas; it does not change the current account.

### Whole-service monthly infrastructure estimate

| Registrations/month | Low | Base | High | Base per registration |
| ---: | ---: | ---: | ---: | ---: |
| 200 | $42 | $46 | $60 | $0.229 |
| 1,000 | $43 | $52 | $94 | $0.052 |
| 10,000 | $52 | $90 | $516 | $0.0090 |
| 100,000 | $164 | $747 | $5,302 | $0.0075 |

Rounded totals, not price quotes. Low and high are workload scenarios, not statistical confidence intervals. At 100,000, high assumes 100m function calls, 12 TB browser transfer and 10 TB DB transfer. It intentionally demonstrates the cost of serving large private responses repeatedly.

Base breakdown:

| Registrations/month | Vercel | Neon | Resend | Total |
| ---: | ---: | ---: | ---: | ---: |
| 200 | $20.00 | $5.84 | $20.00 | $45.84 |
| 1,000 | $20.00 | $11.68 | $20.00 | $51.68 |
| 10,000 | $38.34 | $31.90 | $20.00 | $90.24 |
| 100,000 | $382.86 | $119.00 | $245.00 | $746.86 |

The $40 Vercel/email platform floor is paid once per shared service, not once per event. Neon is usage-based rather than a fixed $15 plan. In the base case, an additional 1,000 attendees produces about **$3.82 of Vercel metered consumption before credit**, plus email and DB usage. Once over the modeled email allowance, three emails cost another $2.70/1,000 attendees. DB compute remains measured usage, not an invented fixed per-attendee rate.

If Flat Rate CDN were enabled and appropriate, base 100,000 becomes approximately **$549/month** using the same other assumptions, instead of $747. This is a comparison, not a recommendation to change billing without checking account terms.

### Peak check-in and calendar assumptions

For a 1,000-person event with 80% arriving in 30 minutes, check-in averages 0.44 writes/second. A 10x short burst is 4.4/second. Simultaneously, 1,000 foreground agendas polling every 30 seconds add about 33 reads/second. At 10,000 concurrent attendees, that becomes about 333 reads/second. This makes indexes, connection pooling, bounded payloads and peak load verification more consequential than the cost of an isolated insert. These are arithmetic examples, not proof the current deployment supports that capacity.

For Google sync, assume low/base/high adoption of 10%/25%/50%, respectively, with 5/10/20 selected sessions and one initial plus one full changed-session pass. At a lookup and mutation per session per pass, this is approximately 20/40/80 Calendar requests per connected attendee, or 2/10/40 per registration on average. High 100,000 is 4m total requests/month; spread across days it can remain under the future daily allowance. Concentrated onto one day it may not. Initial lookups returning 404 consume request quota but are excluded from the future successful-response billing count. Queue retries/chunking and Google operational limits must be observed. No-change sessions are skipped by the current sync code's payload-hash check in `src/server/attendeeGoogle.ts`.

The existing repo records a $1 additional Vercel metered-spend budget with production pause. The larger estimates are **not a promise that current spending controls would allow that traffic**. Vercel checks budgets every few minutes; they exclude Marketplace services, seats and separate add-ons. [Spend Management](https://vercel.com/docs/spend-management).

Excluded throughout: payment processing/refunds/chargebacks, SMS, hosted video/CDN streaming, AI inference, hardware/badges, domains, premium SSO/compliance contracts, staff, customer support, engineering, sales, legal/accounting, monitoring add-ons, taxes and unrelated Beebizy workloads. Deterministic registration/agenda/calendar features do not require AI calls. External livestream links keep video delivery on the external provider. Normal email sends are modeled, not Resend's separate automation product.

## Profitable pricing recommendation to test

Offer an honestly limited free entry point and simple flat paid options. Candidate packaging, not a cost-derived market fact:

- **Free:** one active small event, 100 registrations and 300 emails per organization/month, shared Beebizy sender/branding, small media allowance and self-service help. Limits apply across events to avoid unlimited free-event multiplication.
- **$99/event:** up to 1,000 registrations and 3,000 emails, a defined active-event period, normal agenda/check-in/calendar use and a stated support scope.
- **$299/organization/month:** up to 5,000 registrations and 15,000 emails, several events and five organizer/staff accounts. Define retained storage and fair-use API limits. Larger events, custom sender domains, premium SSO, migration/event setup or staffed onsite support get an explicit quote.

Do not meter every normal agenda view to the customer or promise unlimited email/video/support. Start by measuring actual per-event email totals, foreground usage, response sizes, CU-hours and human support time. Retain billing headroom for live events; a tiny spend cap can turn a cheap service into an outage.

Example: ten 1,000-attendee events sold at $99 produce $990 revenue. Against this model's **$90 base infrastructure total**, infrastructure contribution is roughly $900, or 91%. If support takes 15 minutes/event at an assumed loaded $50/hour, another $125 leaves about $775, or 78%, **before engineering, sales, overhead and tax**. The high infrastructure case instead leaves about 48% before support. These are illustrative contribution margins; company net margin is unknown until all costs are included.

This makes a credible position possible: attendees pay nothing; small organizers have a useful free allowance; growing organizers pay a predictable modest software fee. Very low infrastructure costs create pricing room, not a sustainable promise that all service is free forever.
