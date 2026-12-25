# Fixnote · Gifts

[Open Gifts in PostHog EU](https://eu.posthog.com/project/381138/dashboard/1210208). Keep sharing off.
The project receives one cumulative snapshot each day. Date filters select snapshots,
not a new acquisition cohort. Use the latest snapshot in the range. Never sum them.

## Operation

Apply the gift_metrics migration, deploy gift-metrics, then run schedule.sql once
on the production project. It contains the production URL. The function uses the
existing FIXNOTE_OVERVIEW_PROJECT_TOKEN and POSTHOG_PROJECT_ID (381138).
It validates a short-lived, single-use ticket issued by the database. No client
needs the service role or the ticket. The job starts at 09:05 Minsk and retries
at 09:35 only if the daily acknowledgment is missing. To pause, unschedule
fixnote-gift-metrics. Do not remove the shared Overview token.

Check gift_exports.sent_at and confirm fixnote_gifts_v1 in PostHog. The event
timestamp is normalized to noon Minsk. Each day, source, mode and term has a
deterministic event UUID. The all row is the total, never add it to segment rows.
Only allowlisted counters and category labels leave the server. The updated
export includes zeros, small groups and all supported segments. Missing fields on
older snapshots remain unknown. Restrict sharing before deploying this exporter.
When the link was deleted, its activations still appear in the total and in
deleted/unknown/unknown. Unclaimed friend links no longer expire during cleanup.

## Reading the dashboard

- Supply counts all issued links, even expired and revoked ones. A shared link
  can produce many activations. Claims come from the ledger. One recipient may
  have multiple gifts. Deleted accounts no longer count as distinct recipients.
- Modes cover manual links, campaigns and friends. A manual link is classified by
  recipient binding and capacity. The 30-day usage denominator excludes unlimited
  links. Their first 30-day activation count is shown separately. Friend invite
  links share a quota, so link use is different from remaining friend quota.
- Payments are assigned to the first recorded gift per account without earlier
  payments. Both windows start at that activation. Each recipient enters a
  denominator only after 30 days or 14 days beyond the original trial end,
  respectively. Renewals are excluded. Bonuses use actual reward records.
- Preview checks and claim attempts are approximate server counters since
  14 December 2026. Rechecks after login and retries count again. Contended
  samples may be dropped to keep redemption responsive. A failed claim due to
  exhaustion is distinct from an exhausted preview. Neither measures unique people.
- Run deno test in this directory and the three gift SQL tests in a disposable
  migrated database. All SQL tests roll back.

## X Ads on the existing New Year gift

Use `https://app.fixnote.space/?utm_source=x&utm_medium=paid_social&utm_campaign=ny27_gift#gift=<uuid>`.
Only `utm_source=x` and `utm_medium=paid_social` are required for attribution.
Place them before the fragment. All paid X campaigns count toward the same totals.
For the three New Year ads append `&utm_content=ny27_a`, `ny27_b` or `ny27_c`
before the fragment. These are the only creative labels accepted. Each adds
four counters, e.g. `ny27_a_x_signups`. A different approved creative starts a
new visit. Count the overall totals separately from the breakdown. Keep the untagged
URL for other channels. The app removes the tracking query and keeps a random
visit ID in session storage. The existing gift RPC handles
eligibility and claiming. The tagged wrapper only measures public shared/unlimited
campaign gifts. Forwarded tagged links also count. No X SDK runs in the app.

- x_visits counts a ready gift per tagged tab visit, deduplicating repeated previews.
- x_signups counts confirmed accounts created after that preview once keys exist
  and the modal checks again. An existing account can claim without signing up.
- x_activations counts successful claims. x_new_activations is the subset from new accounts.
- Attribution lasts up to seven days within the tab. Reopening from Pending gifts
  keeps the visit. A new untagged link for that gift clears it.
- While a public campaign preview is ready, the address contains the offer and
  channel in the fragment so Open in browser can carry both to Safari or Chrome.
  The new browser counts a separate visit. The address never carries a visit token.
  Native links retain their original format for older desktop builds. Claims via
  that route can only be confirmed in the overall ledger.
- The internal matching table is inaccessible to browser roles and pruned nightly.
  It temporarily holds the visit, gift, opening time and, for new accounts, the user
  ID for deduplication. No visit, account, gift code, twclid or URL is exported.

Deploy `20261225224652_metrics_and_gift_conversions.sql`, then the two exporters
and web client. Check the current Minsk day and running totals in Supabase after
deployment. Before the tagged RPC is installed these counters are unavailable.

```sql
WITH counters(outcome) AS (
  VALUES ('x_visits'), ('x_signups'), ('x_activations'), ('x_new_activations')
), metrics(outcome) AS (
  SELECT outcome FROM counters
  UNION ALL
  SELECT variant || '_' || outcome FROM counters
    CROSS JOIN (VALUES ('ny27_a'), ('ny27_b'), ('ny27_c')) AS ads(variant)
)
SELECT c.outcome,
       coalesce(sum(g.n) FILTER (WHERE g.day = (now() AT TIME ZONE 'Europe/Minsk')::date), 0) AS today,
       coalesce(sum(g.n), 0) AS total
FROM metrics c LEFT JOIN public.gift_checks g USING (outcome)
GROUP BY c.outcome ORDER BY c.outcome;
```

For the latest cumulative PostHog report after the first updated export:

```sql
SELECT properties.report_day, properties.x_visits, properties.x_signups,
       properties.x_activations, properties.x_new_activations
FROM events
WHERE event = 'fixnote_gifts_v1' AND properties.gift_source = 'all'
  AND timestamp >= now() - INTERVAL 30 DAY
ORDER BY timestamp DESC LIMIT 1
```
