# Optional Fixnote Overview export

The [Overview dashboard](https://eu.posthog.com/project/381138/dashboard/1206927)
is separate from the shared site dashboard. Keep public sharing off. Check membership
of the PostHog project before enabling export. Anyone with access to events may see
the counts even if they cannot open this dashboard.

## Enable

1. Confirm the existing daily Telegram digest runs in the Fixnote project and
   the registration metrics migration is installed. Apply
   `20261225224652_metrics_and_gift_conversions.sql` before updating the exporters.
   With an older database, Telegram shows a dash for the missing paid count and
   the Overview export omits that field.
2. Deploy from the repository root with an authenticated Supabase CLI.

   ```sh
   pnpm exec supabase functions deploy metrics-digest --project-ref nsteehqbmljuczxgkvae
   ```

3. In Supabase Edge Function Secrets, verify POSTHOG_PROJECT_ID is 381138.
   Set FIXNOTE_OVERVIEW_PROJECT_TOKEN to the project token (phc_…) for that
   same EU project. Double-check the destination manually. The numeric ID guards
   configuration but the token determines routing. Do not use a personal API key,
   POSTHOG_QUERY_TOKEN, a database URL or a Supabase key.
4. After the next successful scheduled Telegram report (09:00 Europe/Minsk),
   check for one fixnote_daily_v1 event for yesterday. Its timestamp is noon
   Minsk on the report day. The last two retention columns require a mature
   cohort and the retention table only updates on Mondays.

Remove FIXNOTE_OVERVIEW_PROJECT_TOKEN to stop future exports. This does not
remove historical events. Manual Telegram commands do not export or backfill.
A delivery failure logs a generic error without re-sending Telegram messages.
Check the event in PostHog since an accepted HTTP request alone does not prove ingestion.

## Interpretation

The payload contains one fixed reporting identity and allowlisted counts.
The metrics_and_gift_conversions migration and matching exporter include counts
from zero up, including small registration steps and completed W1/W4 cohorts.
Keep sharing off before deploying. Historical omissions remain unknown.
pro includes all entitlements. paid_pro counts paid access windows (including
prepaid time), excluding trial-only and bonus-only access. card_payments_count
sums the payment counts across currencies, without transmitting amounts.
notes_new, shared_new, ai_hard and suby_payments are daily counts.
The scheduled HTTP request has a 25-second timeout and still uses a one-use ticket.
Use the report day to deduplicate. Never sum snapshots such as active_7 across days.
Registration measures the state of accounts started that day at report time.
Signups count first key publications that day, including earlier starts.
The integration counts are linked accounts, not message volume.
No offline activity is measured and there is no join to website visitor identifiers.
