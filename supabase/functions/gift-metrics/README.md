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
Only allowlisted properties leave the server. Suppression hides 1–4, selected
differences and rows without sufficient volume. Missing cells do not mean zero.
Daily snapshots may reveal small changes by subtraction. Keep access restricted.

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
