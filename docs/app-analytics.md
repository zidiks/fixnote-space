# App analytics

The web app and the Tauri app use the same [client](../apps/web/src/lib/analytics.ts) and [event vocabulary](../supabase/functions/_shared/app-metrics.ts). Detailed events go through the [app-metrics function](../supabase/functions/app-metrics/handler.ts) to PostHog EU project 381138. Keep all four app dashboards internal. The public Overview uses a different, daily aggregate.

## Following a journey

Start with [Путь пользователя](https://eu.posthog.com/project/381138/dashboard/1248951). Select the reporting period, inspect conversion from the landing page and compare web and desktop usage. Review [Воронка подарка](https://eu.posthog.com/project/381138/dashboard/1248953), [Продукт и UX](https://eu.posthog.com/project/381138/dashboard/1248954) and [Подписки и оплата](https://eu.posthog.com/project/381138/dashboard/1248955) for individual steps. A last recorded action is the last observable point within the filter. A person can continue offline, block a request, withdraw consent or return outside the period. Version `0.0.0` is reserved for transport diagnostics and excluded from app reports.

| Scope | Match on | What the match establishes |
| --- | --- | --- |
| [Website → web app](analytics.md#website-to-web-app) | `properties.handoff` on `open_web_app` and `landing_arrived` | A click on the plain app URL and an app arrival with the same one-time code. The site has its own v3 statistics choice. The app requires its own v2 permission. |
| Web gift → desktop gift | `properties.handoff` on `gift_open_app` and `desktop_arrived` | A consenting web app adds a fresh code to the native gift link. The receiving desktop app reports it only with its own permission. The link still delivers the gift without measurement. This handoff does not transfer the X visit ID. |
| One session | `distinct_id` and `properties.seq` | Actions in client order. Reloading, closing the app or 30 minutes without a measured action starts a new session on the next action. |
| One browser profile or native app | `properties.journey` | A random value in `fixnote.journey.v2` links consenting sessions on this installation within one fixed 90-day UTC window. Clearing app storage, signing out of a ready account or withdrawing permission can break this chain sooner. |
| One signed-in account on several devices | `properties.account_alias` on `account_linked` | Group journeys only where each client obtained and reported the same temporary server alias. Each device requires permission and a successful account lookup. |

The [account migration](../supabase/migrations/20261226092720_app_journeys_and_public_gift.sql) defines `app_metrics_link()`. The signed-in app requests its own alias through the authenticated Supabase client. The function derives the account from the call, takes no user ID and excludes OAuth clients. The restricted table `app_metric_aliases` holds the current mapping. PostHog receives a random alias on `account_linked`. The account ID and email stay out of these events.

The app and server rotate the journey and alias on the same UTC schedule, using whole 90-day intervals since the Unix epoch. A visit near the end of a window may have only a few hours of continuity. Rotation limits future matches and does not delete historical records in PostHog. When pg_cron is installed, `fixnote-usage-expiry` removes mappings from past periods daily. Re-enabling analytics creates a fresh local journey. Signing back into the same account within the window can still yield the same server alias.

Anonymous sessions on unrelated devices have no shared account key. A direct installer download has no transfer code, so it cannot establish a download-to-launch or download-to-signup conversion. A later sign-in can link consenting app journeys without identifying the installer click. Count observed paths separately from unique paying accounts and people.

## What to look at first

| Question | Report | Interpretation |
| --- | --- | --- |
| Where did a gift visitor stop? | Gift journey, newcomers, email and setup | Compare consecutive columns within one row. Both a view and all previous steps are required. Separate returning accounts and people who did not need to type an email. |
| Did the email reach the recipient? | Gift journey, code sent to code started | A successful OTP request means the provider accepted it. Only delivery logs can confirm delivery. Resends and verification failures are separate. |
| Is the claim screen confusing? | Gift journey, closes by step, retries, last observed step | A close on done is a success. An open-app handoff can continue elsewhere. The last event after 30 minutes without gift activity is a clue, not proof of abandonment. |
| Did anyone benefit after claiming? | Gift journey, first note after claiming | Observe claim, note creation and edit in the same session. This misses existing notes and use on another device. |
| Where should we investigate a regression? | Product and UX, failures, retries and duration | Compare failures with starts on the same platform and version. Inspect repeat attempts, empty searches and unfinished flows before drawing conclusions. |
| Are people paying? | Business, daily server counts | Paid Pro, trials and all Pro access are different. Only server data confirms payments. Opening a checkout or coming back from the browser cannot prove payment. |

## Counting rules

- The app emits one event type, `fixnote_app_v1`. Its `action` is an allowlisted name. Count a session with `distinct_id` and an action with `(distinct_id, properties.seq)`. The dashboard uses sequence numbers for ordered funnels, including across out-of-order HTTP deliveries. Server timestamps approximate receipt only.
- The app stores the choice `fixnote.usage.v2` in Settings → Data per browser or native app. It honors a v1 refusal. A v1 grant did not cover linked journeys and needs a new choice. The [site choice](analytics.md#boundaries) is separate. No optional app activity is queued before permission. Granting permission on an open gift records the current view and visible stage. Earlier actions are never replayed.
- An incoming transfer code can wait in memory for up to 30 minutes. A refusal discards it. There is no event for a refusal. Switching off analytics ends collection on that client, clears its local journey ID, discards pending events and cancels in-flight sends where possible. Local-only mode suspends collection. Previously delivered events remain subject to project retention.
- `flow` separates the gift and account UIs. `channel` and the optional creative code describe the latest gift opened in this session. Opening a new gift changes that context. The first session marker can precede the gift. Filter on the gift view for campaign analysis. Creative codes are limited to ny27_a, ny27_b and ny27_c. Multiple gifts in one session can share a segment.
- `action_repeated` counts another attempt at selected operations in less than ten seconds. `duration` groups request-to-outcome times into five buckets split at 1, 3, 10 and 30 seconds. Cancellations, slow operations and repeats can all be intentional. `unexpected_error` is capped at one per 30 seconds and has no message or stack.
- Note previews and background tidy runs are excluded. Edits are deduplicated for the open editor. Search tracks a search, a settled empty result and an explicit open. No search string, document ID, filename, content, audio, transcript, credentials, DOM, screen or raw URL is part of the schema.
- The existing [X gift counters](../supabase/functions/gift-metrics/README.md) are independent. Tagged visits use a separate tab token that the backend can associate with registration or redemption for up to seven days. The optional switch does not control that attribution. Review its own consent requirements before running ads. Latest cumulative X totals must never be summed across dates.
- For signup, retention and financial totals use `fixnote_daily_v1`. For gift redemptions use `fixnote_gifts_v1`. Do not divide optional events by these totals and interpret the result as a conversion rate. Compare known cohorts and series with the same coverage.

## Deployment and verification

1. Review access to the EU project, data retention and gateway logs. Apply `20261226092720_app_journeys_and_public_gift.sql` after the earlier gift and metrics migrations. Check the grants on `app_metrics_link()` and the expiry job.
2. Deploy `app-metrics` with `verify_jwt=true` before the clients. Set `POSTHOG_PROJECT_ID=381138` and the existing server-only `FIXNOTE_OVERVIEW_PROJECT_TOKEN` in Edge Function secrets. Clients use the fixed public project JWT from `VITE_SUPABASE_ANON_KEY` as a bearer token even when signed in. Keep service-role keys, signing secrets and user access tokens out of this transport. Only the separate account RPC needs the user's authenticated session.
3. Publish the updated privacy pages in all three languages, v3 site consent, the landing Worker and the v2 web client together. Include the same app changes in the signed desktop release. Test a direct campaign gift alongside a personal invitation. Check the app and Tauri origins, preflight for Authorization and the public JWT. Origin checks and a public token cannot prove an event came from a person. Keep gateway quotas in addition to the handler's per-instance limits.
4. Run `node scripts/app-dashboards.mjs` to preview the queries locally. Use the PostHog plugin to create or update the four private dashboards. Keep `{filters}` in the HogQL so the dashboard date range applies. Check that the selected dates cover both sides of each transfer and any account linkage. Changing dates cannot restore missing activity or make old codes valid again.
5. Check the web app and a signed desktop build separately. Test refusal, consent, reload, withdrawal, local-only mode and the same test account on two opted-in clients. Verify that only approved fields arrive in PostHog. Event requests omit browser cookies and referrers. The proxy omits the client IP and user agent from its PostHog payload. Intermediaries still see connection metadata. Batches live in memory only, so closing the app, rate limits, offline use and delivery failures can cause gaps.

## Local checks

Run `node --experimental-strip-types scripts/verify-app-journey.mjs` for a landing click, consent, reload, withdrawal and a first refusal. Run `node scripts/verify-gift-flow.mjs` and `node scripts/verify-product-events.mjs` for gift and product events. They intercept remote requests. The dev switch only works with `VITE_SUPABASE_URL=https://stub.invalid`. The Deno handler tests inject a fake transport. Use synthetic data throughout.
