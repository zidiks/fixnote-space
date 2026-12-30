# Measuring Fixnote

## Boundaries

Cloudflare Web Analytics supplies traffic and field performance. The [site banner](../apps/landing/src/components/ConsentScript.astro) saves `fixnote.consent.v3` in the browser. Statistics enables PostHog EU. Allow all also loads GA4 and X on the site. Earlier refusals remain in force. Earlier grants did not cover matching site visits to app sessions, so the v3 banner asks again. Use Cookies in the footer to change the choice.

PostHog receives a 90-day random visitor ID in `localStorage` (`fixnote.visitor.v1`, cleared on withdrawal) as `distinct_id` (`user_<visitor>`) with `$process_person_profile: true`, a UUIDv7 tab session ID (`$session_id`, rotated at 23 hours) in `sessionStorage`, a random view ID and a bounded property set (`$host`, `$device_type`, `$locale`, `$referring_domain`). Campaign labels must contain no personal data. The Worker uses Cloudflare country and continent and drops raw UA, IP, query, fragment and full referrer. Review access logs and retention separately.

## Website to web app

1. With site statistics enabled, the [landing script](../apps/landing/src/scripts/measure.ts) counts an explicit click on `https://app.fixnote.space` as `open_web_app`. For any app link without an existing fragment, it generates a fresh UUID for this click, sends it as `properties.handoff` and temporarily appends `#fn_visit=<handoff>.<visitor>` to the link (preserving path and query). Links with an existing fragment (`#gift=…`, `#invites`, `#s=…`) keep their destination untouched.
2. The app removes the fragment immediately. It holds the transition code and site visitor ID in memory for up to 30 minutes while awaiting its own choice, `fixnote.usage.v2` in Settings → Data. A refusal drops both. With permission, a fresh browser installation adopts the site visitor ID as its 90-day `journey` so landing and web app events appear on the same PostHog Person profile, and records `landing_arrived` with the matching `handoff`. Returning signed-in users merge the site visitor into `acct_<account_alias>` via `$identify`. The [app report guide](app-analytics.md) covers later sessions, Error Tracking (`$exception`) and optional account matching across devices.
3. Count distinct matched codes to measure observed transitions. Use the site click's `view` to recover its page, CTA and available campaign fields. The referring domain comes from the associated page view. A matched transition tells you that the app reported arrival. An unmatched click can reflect no permission, a failed load, a reload before consent, an old client, a blocked request or a reporting period that excludes one end. Never count every unmatched click as a bounce.

Direct app visits and tagged X gift links can skip the site entirely. Tagged gifts have [separate server counters](../supabase/functions/gift-metrics/README.md#x-ads-on-the-existing-new-year-gift) and their own seven-day association with registrations or redemptions. No landing click is required.

## Installer requests

The landing Worker serves only the three installer paths and the beacon.
The updater manifest remains a static redirect. Installer responses are never
cached. Missing user agents and explicit crawlers get 403. A GET from the site
with same-origin navigation, user activation (except Safari), no prefetch,
no automation and no Chrome below 90 gets 302. Other browsers get 307.
The Cloudflare digest counts GET 302 responses only, including repeated clicks, and the Worker also emits an unsampled cookieless `installer_download` event (`$process_person_profile: false`, `platform`, `visitor_country`, `visitor_continent`) on each 302 redirect so the daily Telegram digest avoids Cloudflare's 1:10 ABR sampling distortion on low-traffic days. For site visits, `metrics-digest` sums all returned Cloudflare RUM groups, filters self-referrals, and reconciles against the 14-day series and consented PostHog `$pageview` visitors when Cloudflare RUM samples to 0. Neither headers nor a redirect prove completion.
Historical counts before this change also include traffic now handled separately.
PostHog `download_click` remains the consented link-click metric. Neither the installer nor the redirect carries a handoff. A direct download cannot be attributed to an install, first launch or signup by joining these records. A later gift link opened in an existing desktop app is a separate, observable path when both apps permit analytics.

## Reports

- Active seconds count visible time up to 30 seconds from start or most recent input or scroll. Elapsed time includes background time. Hidden tabs pause visible time. Section visibility overlaps, so section times do not sum to page time.
- Each hide emits a cumulative snapshot. Group by view and take maxima before computing medians. A missing summary is unknown. A demo click measures a click on a preview, never autoplay. Home paths are normalized across languages.
- The daily registration cohort groups surviving auth rows by creation day in Minsk and reports their current progress through confirmed email, keys and existence of a synced note row, including tombstones. Repeated OTP sends are counted separately. Completed signups are dated by key publication in the daily report, series and cohorts. A delayed confirmation can affect a past cohort. These figures are distinct from an app sign-in, a session refresh or confirmed local storage of the private key.

## Rollout

1. Follow the [app rollout order](app-analytics.md#deployment-and-verification) for the database, event receiver and clients. Deploy the site assets and Worker together. Keep `POSTHOG_API_KEY` in the Worker secrets and verify that both sides report to PostHog EU project 381138.
2. Run `node scripts/landing-dashboards.mjs` and `node scripts/app-dashboards.mjs` locally to preview the queries. Use the PostHog plugin to create or update reports. Keep app and journey reports private. Inspect the three site dashboards and compare `visitor_country` with Cloudflare by day. Older geo fields are unchanged.
3. For the daily report, apply registration metrics migrations before deploying `metrics-digest`. Its optional PostHog line needs `POSTHOG_PROJECT_ID` and a separate read-only `POSTHOG_QUERY_TOKEN` in Edge Function secrets. Failure or missing credentials omit this line. Never put personal PostHog credentials in the Worker or client.
4. Check Cloudflare mobile and desktop p75 LCP, INP and CLS by landing URL over comparable traffic windows. Local Lighthouse is only a lab check. Test decline, statistics, allow all and withdrawal with requests intercepted. Run `node --experimental-strip-types --test scripts/verify-landing-worker.mjs` for proxy and installer rules, `node --experimental-strip-types scripts/verify-landing-handoff.mjs` for real browser clicks and `node --experimental-strip-types scripts/verify-app-journey.mjs` for the site-to-app transition.
