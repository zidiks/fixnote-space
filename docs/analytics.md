# Measuring Fixnote

## Boundaries

Cloudflare Web Analytics supplies traffic and field performance. Optional landing events start at consent on fixnote.space. The statistics choice enables PostHog EU alone. Allow all also loads GA4 and X. Previous refusals remain in force. A previous grant covered different processing, so the v2 banner asks again. Cookies in the footer changes the choice.

PostHog receives a random identifier scoped to browser session storage, a random view ID and a bounded property set. A duplicated tab may inherit session storage. Count tab sessions and page views separately. Campaign labels must contain no personal data. The Worker uses Cloudflare country and continent and drops raw UA, IP, query, fragment and full referrer. Review access logs and retention separately.

The app never imports this beacon. Tagged X gift links use a [separate server aggregate](../supabase/functions/gift-metrics/README.md#x-ads-on-the-existing-new-year-gift). There is no cross-site identifier, install ping, note telemetry or onboarding event. Download redirects and web launches are separate from signups. Neither a count of offline active people nor a linked download-to-signup conversion can be inferred.

## Installer requests

The landing Worker serves only the three installer paths and the beacon.
The updater manifest remains a static redirect. Installer responses are never
cached. Missing user agents and explicit crawlers get 403. A GET from the site
with same-origin navigation, user activation (except Safari), no prefetch,
no automation and no Chrome below 90 gets 302. Other browsers get 307.
The Cloudflare digest counts GET 302 responses only, including repeated clicks.
This estimates download starts. Neither headers nor a redirect prove completion.
Historical counts before this change also include traffic now handled separately.
PostHog download_click remains the consented link-click metric.

## Reports

- Active seconds count visible time up to 30 seconds from start or most recent input or scroll. Elapsed time includes background time. Hidden tabs pause visible time. Section visibility overlaps, so section times do not sum to page time.
- Each hide emits a cumulative snapshot. Group by view and take maxima before computing medians. A missing summary is unknown. A demo click measures a click on a preview, never autoplay. Home paths are normalized across languages.
- The daily registration cohort groups surviving auth rows by creation day in Minsk and reports their current progress through confirmed email, keys and existence of a synced note row, including tombstones. Repeated OTP sends are counted separately. Completed signups are dated by key publication in the daily report, series and cohorts. A delayed confirmation can affect a past cohort. These figures are distinct from an app sign-in, a session refresh or confirmed local storage of the private key.

## Rollout

1. Deploy the site assets and Worker together. Keep the project's capture key in the Worker secret POSTHOG_API_KEY. The old hash salt is unused.
2. Run `node scripts/landing-dashboards.mjs` to preview queries. With the verified EU project ID in POSTHOG_PROJECT_ID and a temporary setup credential in POSTHOG_SETUP_TOKEN, run `node scripts/landing-dashboards.mjs --apply "$POSTHOG_PROJECT_ID"`. This checks queries before saving insights and skips existing titles. Inspect the three dashboards and compare visitor_country with Cloudflare by day. Older geo fields are unchanged.
3. Apply the registration metrics migration and deploy metrics-digest. The optional PostHog line needs POSTHOG_PROJECT_ID and a separate read-only POSTHOG_QUERY_TOKEN in Edge Function secrets. Failure or missing credentials omit this line. Never use a setup credential in the Worker or client.
4. Check Cloudflare mobile and desktop p75 LCP, INP and CLS by landing URL over comparable traffic windows. Local Lighthouse is only a lab check. Test decline, statistics, allow all and withdrawal with requests intercepted. Run `node --experimental-strip-types --test scripts/verify-landing-worker.mjs` to check the proxy.
