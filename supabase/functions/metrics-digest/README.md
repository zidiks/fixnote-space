# Optional Fixnote Overview export

The [Overview dashboard](https://eu.posthog.com/project/381138/dashboard/1206927)
is separate from the shared site dashboard. Keep public sharing off. Check membership
of the PostHog project before enabling export. Anyone with access to events may see
the counts even if they cannot open this dashboard.

## Enable

1. Confirm the existing daily Telegram digest runs in the Fixnote project and
   the registration metrics migration is installed. No new database grants are needed.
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
Values 1–4 are omitted. Zero can be shown. Some funnel and retention cells are
also omitted to avoid small differences. Suppression does not guarantee anonymity,
especially when comparing consecutive snapshots. Do not publish these tables.
Use the report day to deduplicate. Never sum snapshots such as active_7 across days.
Registration measures the state of accounts started that day at report time.
Signups count first key publications that day, including earlier starts.
The integration counts are linked accounts, not message volume.
No offline activity is measured and there is no join to website visitor identifiers.
