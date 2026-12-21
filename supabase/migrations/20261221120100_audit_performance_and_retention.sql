-- Audit Wave 2: Postgres performance (RLS InitPlan / set-returning helpers, indexable storage_used,
-- non-blocking _auth_otp_bump_hour, missing FK & query indexes), Realtime offload to sync_pulses,
-- and nightly retention cleanup.

-- ── 1. Set-returning SECURITY DEFINER helpers for indexable RLS (#35) ──

create or replace function public.my_shared_folder_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select folder_id from public.shared_folder_members
   where user_id = auth.uid()
     and (accepted or invited_at > now() - interval '30 days')
$$;
revoke all on function public.my_shared_folder_ids() from public, anon;
grant execute on function public.my_shared_folder_ids() to authenticated;

create or replace function public.my_shared_note_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.shared_notes where owner_id = auth.uid()
  union
  select note_id from public.shared_note_members
   where user_id = auth.uid()
     and (accepted or invited_at > now() - interval '30 days')
  union
  select n.id
    from public.shared_notes n
    join public.shared_folder_members fm on fm.folder_id = n.folder_id
   where fm.user_id = auth.uid() and fm.accepted
$$;
revoke all on function public.my_shared_note_ids() from public, anon;
grant execute on function public.my_shared_note_ids() to authenticated;

create or replace function public.my_active_shared_note_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.shared_notes
   where deleted_at is null
     and (
       owner_id = auth.uid()
       or id in (
         select note_id from public.shared_note_members
          where user_id = auth.uid() and accepted
       )
       or folder_id in (
         select folder_id from public.shared_folder_members
          where user_id = auth.uid() and accepted
       )
     )
$$;
revoke all on function public.my_active_shared_note_ids() from public, anon;
grant execute on function public.my_active_shared_note_ids() to authenticated;

-- Rewrite RLS policies to use indexable IN (select ...) + wrapped (select auth.uid()).
drop policy if exists "shared_folders: members read" on public.shared_folders;
create policy "shared_folders: members read" on public.shared_folders
  for select to authenticated
  using (id in (select public.my_shared_folder_ids()));

drop policy if exists "shared_folder_members: members read" on public.shared_folder_members;
create policy "shared_folder_members: members read" on public.shared_folder_members
  for select to authenticated
  using (folder_id in (select public.my_shared_folder_ids()));

drop policy if exists "shared_notes: members read" on public.shared_notes;
create policy "shared_notes: members read" on public.shared_notes
  for select to authenticated
  using (id in (select public.my_shared_note_ids()));

drop policy if exists "shared_note_members: members read" on public.shared_note_members;
create policy "shared_note_members: members read" on public.shared_note_members
  for select to authenticated
  using (note_id in (select public.my_shared_note_ids()));

drop policy if exists "comment_events: own" on public.comment_events;
create policy "comment_events: own" on public.comment_events
  for select to authenticated
  using (
    recipient_id = (select auth.uid())
    and shared_note_id in (select public.my_active_shared_note_ids())
  );

drop policy if exists "shared_note_revisions: members read" on public.shared_note_revisions;
create policy "shared_note_revisions: members read" on public.shared_note_revisions
  for select to authenticated
  using (shared_id in (select public.my_active_shared_note_ids()));

drop policy if exists "sync_pulses: own" on public.sync_pulses;
create policy "sync_pulses: own" on public.sync_pulses
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ── 2. Indexable storage_used(p_user) (#35) ──

create or replace function public.storage_used(p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = public, storage
as $$
  select (
    coalesce((
      select sum((o.metadata ->> 'size')::bigint)
        from storage.objects o
       where o.bucket_id = 'attachments'
         and o.name like p_user::text || '/%'
    ), 0)
    +
    coalesce((
      select sum((o.metadata ->> 'size')::bigint)
        from public.shared_notes n
        join storage.objects o
          on o.bucket_id = 'attachments'
         and o.name like 'shared/' || n.id::text || '/%'
       where n.owner_id = p_user
         and n.deleted_at is null
    ), 0)
  )::bigint
$$;
revoke all on function public.storage_used(uuid) from public, anon, authenticated;

-- ── 3. Non-blocking _auth_otp_bump_hour() (#35) ──

create or replace function public._auth_otp_bump_hour(
  p_column text,
  p_force_alert boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hour timestamptz := date_trunc('hour', now());
  v_row public.auth_otp_hourly;
  v_blocked integer;
  v_sent integer;
  v_has_recent_signin boolean := true;
  v_should_alert boolean := false;
begin
  -- Check recent sign-ins BEFORE acquiring the exclusive lock on auth_otp_hourly,
  -- and short-circuit on the first matching row via EXISTS instead of scanning all users.
  select exists (
    select 1 from auth.users where last_sign_in_at > now() - interval '30 minutes'
  ) into v_has_recent_signin;

  insert into public.auth_otp_hourly (hour) values (v_hour) on conflict do nothing;

  if p_column = 'sent_existing' then
    update public.auth_otp_hourly set sent_existing = sent_existing + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'sent_new' then
    update public.auth_otp_hourly set sent_new = sent_new + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'blocked_cooldown' then
    update public.auth_otp_hourly set blocked_cooldown = blocked_cooldown + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'blocked_streak' then
    update public.auth_otp_hourly set blocked_streak = blocked_streak + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'blocked_budget' then
    update public.auth_otp_hourly set blocked_budget = blocked_budget + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'blocked_suppressed' then
    update public.auth_otp_hourly set blocked_suppressed = blocked_suppressed + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'blocked_disposable' then
    update public.auth_otp_hourly set blocked_disposable = blocked_disposable + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'bounces' then
    update public.auth_otp_hourly set bounces = bounces + 1 where hour = v_hour returning * into v_row;
  elsif p_column = 'complaints' then
    update public.auth_otp_hourly set complaints = complaints + 1 where hour = v_hour returning * into v_row;
  else
    select * into v_row from public.auth_otp_hourly where hour = v_hour;
  end if;

  v_blocked := v_row.blocked_cooldown + v_row.blocked_streak + v_row.blocked_budget
               + v_row.blocked_suppressed + v_row.blocked_disposable;
  v_sent := v_row.sent_existing + v_row.sent_new;

  if (v_row.alerted_at is null or v_row.alerted_at < now() - interval '30 minutes')
     and (
       p_force_alert
       or v_blocked >= 10
       or v_row.blocked_budget >= 3
       or v_row.blocked_streak >= 3
       or v_row.complaints >= 1
       or v_row.bounces >= 3
       or (v_sent >= 15 and not v_has_recent_signin)
     ) then
    update public.auth_otp_hourly
       set alerted_at = now()
     where hour = v_hour
       and (alerted_at is null or alerted_at < now() - interval '30 minutes');
    if found then
      v_should_alert := true;
    end if;
  end if;

  return jsonb_build_object(
    'should_alert', v_should_alert,
    'sent_existing', v_row.sent_existing,
    'sent_new', v_row.sent_new,
    'blocked_total', v_blocked,
    'blocked_cooldown', v_row.blocked_cooldown,
    'blocked_streak', v_row.blocked_streak,
    'blocked_budget', v_row.blocked_budget,
    'blocked_suppressed', v_row.blocked_suppressed,
    'blocked_disposable', v_row.blocked_disposable,
    'bounces', v_row.bounces,
    'complaints', v_row.complaints
  );
end $$;

-- ── 4. Missing FK & hot-query indexes (#35) ──

create index if not exists pro_gift_claims_user_id on public.pro_gift_claims (user_id);
create index if not exists comment_events_shared_note on public.comment_events (shared_note_id);
create index if not exists comment_events_recipient on public.comment_events (recipient_id);
create index if not exists capture_codes_user on public.capture_codes (user_id);
create index if not exists capture_codes_expires on public.capture_codes (expires_at);
create index if not exists extension_requests_user on public.extension_requests (user_id) where user_id is not null;
create index if not exists notes_user_live on public.notes (user_id) where deleted_at is null;
create index if not exists notes_server_updated on public.notes (server_updated_at);
create index if not exists notes_created_live on public.notes (created_at) where deleted_at is null;
create index if not exists card_orders_paid_at on public.card_orders (paid_at) where status = 'paid';
create index if not exists billing_events_created on public.billing_events (created_at);

-- Fix UUID join cast in record_session_activity (#35).
create or replace function public.record_session_activity()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.account_days (user_id, day)
  select distinct u.id, public.metrics_today()
    from auth.refresh_tokens t
    join auth.users u
      on t.user_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and u.id = t.user_id::uuid
   where t.created_at > now() - interval '65 minutes'
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ── 5. Offload heavy notes & inbox_items from supabase_realtime to sync_pulses (#36) ──
-- All deployed clients already subscribe to public.sync_pulses (filtered by user_id) and run the
-- exact same requestSync(FAST_SYNC_DELAY) handler, so signaling via sync_pulses is 100% seamless.

create or replace function public.pulse_owner_row()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.sync_pulses (user_id, at)
  values (new.user_id, now())
  on conflict (user_id) do update set at = excluded.at;
  return null;
end $$;
revoke all on function public.pulse_owner_row() from public, anon, authenticated;

drop trigger if exists notes_pulse_owner on public.notes;
create trigger notes_pulse_owner
  after insert or update on public.notes
  for each row execute function public.pulse_owner_row();

drop trigger if exists inbox_items_pulse_owner on public.inbox_items;
create trigger inbox_items_pulse_owner
  after insert on public.inbox_items
  for each row execute function public.pulse_owner_row();

do $$ begin
  if exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notes'
  ) then
    alter publication supabase_realtime drop table public.notes;
  end if;
  if exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'inbox_items'
  ) then
    alter publication supabase_realtime drop table public.inbox_items;
  end if;
end $$;

-- ── 6. Nightly retention cleanup for unbounded tables (#36) ──

create or replace function public.run_retention_cleanup()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Read comment notifications older than 30 days.
  delete from public.comment_events
   where read_at is not null and read_at < now() - interval '30 days';

  -- Expired device pairing requests (> 1 hour past expiry).
  delete from public.device_pairings
   where expires_at < now() - interval '1 hour';

  -- Revisions of personal notes soft-deleted > 30 days ago (preserves Undo window) or orphaned > 1 day.
  delete from public.note_revisions r
   where (
     exists (
       select 1 from public.notes n
        where n.id = r.note_id
          and n.user_id = r.user_id
          and n.deleted_at is not null
          and n.server_updated_at < now() - interval '30 days'
     )
   ) or (
     r.server_created_at < now() - interval '1 day'
     and not exists (
       select 1 from public.notes n
        where n.id = r.note_id and n.user_id = r.user_id
     )
   );

  -- Old webhook dedup markers and expired cron tickets.
  delete from public.resend_webhook_events where seen_at < now() - interval '7 days';
  delete from public.cron_tickets where created_at < now() - interval '1 day';

  -- Unclaimed friend-invite links older than 90 days.
  delete from public.pro_gifts g
   where g.inviter_id is not null
     and g.created_at < now() - interval '90 days'
     and not exists (select 1 from public.pro_gift_claims c where c.gift_id = g.id);
end $$;
revoke all on function public.run_retention_cleanup() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'fixnote-retention-cleanup',
      '41 3 * * *',
      $cron$select public.run_retention_cleanup()$cron$
    );
  end if;
end $$;
