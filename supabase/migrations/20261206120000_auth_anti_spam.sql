-- Auth OTP anti-spam, progressive backoff, separate existing/new budgets, email suppressions,
-- and lightweight hourly observability (designed to stay < 1 MB in Postgres even under flood).
--
-- Privacy: stores only SHA-256 hashes of emails/domains — never raw addresses.
-- Access: service_role only (called by auth-send-email, auth-before-signup, resend-webhook,
-- notify-invite, and metrics-digest). Zero grants to anon/authenticated.

-- ── 1. Compact UPSERT rate-limit buckets (1 row per hash, never append-only) ─

create table public.auth_otp_buckets (
  key_hash          text primary key,
  sent_window       smallint not null default 0,
  window_start      timestamptz not null default now(),
  unverified_streak smallint not null default 0,
  last_sent_at      timestamptz,
  frozen_until      timestamptz,
  freeze_count      smallint not null default 0,
  blocked_total     integer not null default 0,
  updated_at        timestamptz not null default now()
);
alter table public.auth_otp_buckets enable row level security;
revoke all on public.auth_otp_buckets from anon, authenticated;
create index auth_otp_buckets_updated on public.auth_otp_buckets (updated_at);

-- ── 2. Hourly aggregates (24 rows/day, ~60 KB/month) ─────────────────────────

create table public.auth_otp_hourly (
  hour               timestamptz primary key,
  sent_existing      integer not null default 0,
  sent_new           integer not null default 0,
  blocked_cooldown   integer not null default 0,
  blocked_streak     integer not null default 0,
  blocked_budget     integer not null default 0,
  blocked_suppressed integer not null default 0,
  blocked_disposable integer not null default 0,
  bounces            integer not null default 0,
  complaints         integer not null default 0,
  alerted_at         timestamptz
);
alter table public.auth_otp_hourly enable row level security;
revoke all on public.auth_otp_hourly from anon, authenticated;

-- ── 3. Hard-bounced / spam-complained email hashes ───────────────────────────

create table public.email_suppressions (
  email_hash text primary key,
  reason     text not null check (reason in ('bounce', 'complaint')),
  created_at timestamptz not null default now()
);
alter table public.email_suppressions enable row level security;
revoke all on public.email_suppressions from anon, authenticated;

-- ── Internal helper: bump one hourly counter & decide whether to alert ───────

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
  v_recent_signins integer := 0;
  v_should_alert boolean := false;
begin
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

  -- Check zero-conversion anomaly only when volume is already elevated (avoids scanning auth.users on normal traffic).
  if v_sent >= 15 and (v_row.alerted_at is null or v_row.alerted_at < now() - interval '30 minutes') then
    select count(*) into v_recent_signins
      from auth.users
     where last_sign_in_at > now() - interval '30 minutes';
  end if;

  if (v_row.alerted_at is null or v_row.alerted_at < now() - interval '30 minutes')
     and (
       p_force_alert
       or v_blocked >= 10
       or v_row.blocked_budget >= 3
       or v_row.blocked_streak >= 3
       or v_row.complaints >= 1
       or v_row.bounces >= 3
       or (v_sent >= 15 and v_recent_signins = 0)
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
    'hour', v_row.hour,
    'sent_existing', v_row.sent_existing,
    'sent_new', v_row.sent_new,
    'blocked_cooldown', v_row.blocked_cooldown,
    'blocked_streak', v_row.blocked_streak,
    'blocked_budget', v_row.blocked_budget,
    'blocked_suppressed', v_row.blocked_suppressed,
    'blocked_disposable', v_row.blocked_disposable,
    'bounces', v_row.bounces,
    'complaints', v_row.complaints
  );
end $$;
revoke execute on function public._auth_otp_bump_hour(text, boolean) from anon, authenticated, public;

-- ── 4. Before User Created check (blocks spam before auth.users insert) ──────

create or replace function public.auth_check_signup(
  p_email_hash text,
  p_canon_hash text,
  p_domain_hash text,
  p_is_major_provider boolean,
  p_is_disposable boolean,
  p_new_hourly_budget integer default 30,
  p_domain_hourly_budget integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_hour timestamptz := date_trunc('hour', v_now);
  v_canon public.auth_otp_buckets;
  v_domain public.auth_otp_buckets;
  v_sent_new integer := 0;
  v_stats jsonb;
  v_retry integer;
begin
  -- 1. Hard-bounced or spam-complained address.
  if exists (select 1 from public.email_suppressions where email_hash = p_email_hash) then
    v_stats := public._auth_otp_bump_hour('blocked_suppressed');
    return jsonb_build_object('allowed', false, 'reason', 'suppressed', 'retry_after', 0, 'stats', v_stats);
  end if;

  -- 2. Disposable / throwaway email domain.
  if p_is_disposable then
    v_stats := public._auth_otp_bump_hour('blocked_disposable');
    return jsonb_build_object('allowed', false, 'reason', 'disposable', 'retry_after', 0, 'stats', v_stats);
  end if;

  -- 3. Soft canonical inbox protection: block new +alias signups only if the canonical inbox
  --    is already frozen from a previous unverified flood.
  select * into v_canon from public.auth_otp_buckets where key_hash = 'canon:' || p_canon_hash;
  if found and v_canon.frozen_until is not null and v_canon.frozen_until > v_now then
    v_retry := greatest(1, ceil(extract(epoch from v_canon.frozen_until - v_now))::integer);
    update public.auth_otp_buckets
       set blocked_total = blocked_total + 1, updated_at = v_now
     where key_hash = v_canon.key_hash;
    v_stats := public._auth_otp_bump_hour('blocked_streak');
    return jsonb_build_object('allowed', false, 'reason', 'frozen', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  -- 4. Custom-domain burst cap (major providers like Gmail/Yandex/iCloud are exempt).
  if not p_is_major_provider and p_domain_hash <> '' then
    select * into v_domain from public.auth_otp_buckets where key_hash = 'domain:' || p_domain_hash;
    if found and v_domain.window_start > v_now - interval '1 hour'
       and v_domain.sent_window >= p_domain_hourly_budget then
      v_retry := greatest(60, ceil(extract(epoch from (v_domain.window_start + interval '1 hour') - v_now))::integer);
      update public.auth_otp_buckets
         set blocked_total = blocked_total + 1, updated_at = v_now
       where key_hash = v_domain.key_hash;
      v_stats := public._auth_otp_bump_hour('blocked_budget');
      return jsonb_build_object('allowed', false, 'reason', 'domain_budget', 'retry_after', v_retry, 'stats', v_stats);
    end if;
  end if;

  -- 5. Separate project-wide hourly budget for NEW signups.
  select coalesce(sent_new, 0) into v_sent_new
    from public.auth_otp_hourly
   where hour = v_hour;
  if coalesce(v_sent_new, 0) >= p_new_hourly_budget then
    v_retry := greatest(60, ceil(extract(epoch from (v_hour + interval '1 hour') - v_now))::integer);
    v_stats := public._auth_otp_bump_hour('blocked_budget', true);
    return jsonb_build_object('allowed', false, 'reason', 'new_budget', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  return jsonb_build_object('allowed', true);
end $$;
revoke execute on function public.auth_check_signup(text, text, text, boolean, boolean, integer, integer)
  from anon, authenticated, public;

-- ── 5. Send Email Hook atomic check & record (1 DB round-trip) ───────────────

create or replace function public.auth_check_and_record_otp(
  p_email_hash text,
  p_canon_hash text,
  p_domain_hash text,
  p_is_existing boolean,
  p_is_major_provider boolean,
  p_last_sign_in_at timestamptz,
  p_existing_hourly_budget integer default 150,
  p_new_hourly_budget integer default 30,
  p_domain_hourly_budget integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_hour timestamptz := date_trunc('hour', v_now);
  v_email_key text := 'email:' || p_email_hash;
  v_canon_key text := 'canon:' || p_canon_hash;
  v_domain_key text := 'domain:' || p_domain_hash;

  v_email public.auth_otp_buckets;
  v_canon public.auth_otp_buckets;
  v_domain public.auth_otp_buckets;
  v_hour_row public.auth_otp_hourly;

  v_streak smallint := 0;
  v_freeze_count smallint := 0;
  v_sent_window smallint := 0;
  v_window_start timestamptz := v_now;
  v_cooldown_sec integer := 0;
  v_elapsed_sec integer := 0;
  v_retry integer := 0;
  v_freeze_interval interval;

  v_canon_streak smallint := 0;
  v_canon_freeze_count smallint := 0;
  v_canon_window smallint := 0;
  v_canon_window_start timestamptz := v_now;

  v_stats jsonb;
begin
  -- 1. Hard-bounced or spam-complained email suppression.
  if exists (select 1 from public.email_suppressions where email_hash = p_email_hash) then
    v_stats := public._auth_otp_bump_hour('blocked_suppressed');
    return jsonb_build_object('allowed', false, 'reason', 'suppressed', 'retry_after', 0, 'stats', v_stats);
  end if;

  -- 2. Lock email & canonical buckets in deterministic key order to avoid deadlocks.
  insert into public.auth_otp_buckets (key_hash, window_start, updated_at)
  values (v_email_key, v_now, v_now), (v_canon_key, v_now, v_now)
  on conflict do nothing;

  select * into v_canon from public.auth_otp_buckets where key_hash = v_canon_key for update;
  select * into v_email from public.auth_otp_buckets where key_hash = v_email_key for update;

  -- Reset streaks when the user actually signed in after the last OTP was sent.
  if p_last_sign_in_at is not null and v_email.last_sent_at is not null and p_last_sign_in_at > v_email.last_sent_at then
    v_streak := 0;
    v_freeze_count := 0;
  else
    v_streak := v_email.unverified_streak;
    v_freeze_count := v_email.freeze_count;
  end if;

  if p_last_sign_in_at is not null and v_canon.last_sent_at is not null and p_last_sign_in_at > v_canon.last_sent_at then
    v_canon_streak := 0;
    v_canon_freeze_count := 0;
  else
    v_canon_streak := v_canon.unverified_streak;
    v_canon_freeze_count := v_canon.freeze_count;
  end if;

  -- Also decay stale streaks naturally after 6 hours of silence.
  if v_email.last_sent_at is not null and v_email.last_sent_at < v_now - interval '6 hours' then
    v_streak := 0;
    v_freeze_count := 0;
  end if;
  if v_canon.last_sent_at is not null and v_canon.last_sent_at < v_now - interval '6 hours' then
    v_canon_streak := 0;
    v_canon_freeze_count := 0;
  end if;

  -- 3. Active freeze check (email or canonical inbox).
  if v_email.frozen_until is not null and v_email.frozen_until > v_now then
    v_retry := greatest(1, ceil(extract(epoch from v_email.frozen_until - v_now))::integer);
    update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_email_key;
    v_stats := public._auth_otp_bump_hour('blocked_streak');
    return jsonb_build_object('allowed', false, 'reason', 'frozen', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  if v_canon.frozen_until is not null and v_canon.frozen_until > v_now then
    v_retry := greatest(1, ceil(extract(epoch from v_canon.frozen_until - v_now))::integer);
    update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_canon_key;
    v_stats := public._auth_otp_bump_hour('blocked_streak');
    return jsonb_build_object('allowed', false, 'reason', 'frozen', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  -- 4. Freeze when > 5 unverified OTPs in a row (i.e. 6th+ attempt without signing in).
  if v_streak >= 5 then
    v_freeze_interval := case when v_freeze_count = 0 then interval '2 hours' else interval '6 hours' end;
    update public.auth_otp_buckets
       set frozen_until = v_now + v_freeze_interval,
           freeze_count = least(10, v_freeze_count + 1),
           unverified_streak = 0,
           blocked_total = blocked_total + 1,
           updated_at = v_now
     where key_hash = v_email_key;
    v_retry := extract(epoch from v_freeze_interval)::integer;
    v_stats := public._auth_otp_bump_hour('blocked_streak');
    return jsonb_build_object('allowed', false, 'reason', 'frozen', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  -- Soft canonical streak protection: allows a couple of mistakes/aliases, freezes after > 5
  -- unverified OTPs hitting the same underlying mailbox across +aliases/dots.
  if v_canon_streak >= 5 then
    v_freeze_interval := case when v_canon_freeze_count = 0 then interval '2 hours' else interval '6 hours' end;
    update public.auth_otp_buckets
       set frozen_until = v_now + v_freeze_interval,
           freeze_count = least(10, v_canon_freeze_count + 1),
           unverified_streak = 0,
           blocked_total = blocked_total + 1,
           updated_at = v_now
     where key_hash = v_canon_key;
    v_retry := extract(epoch from v_freeze_interval)::integer;
    v_stats := public._auth_otp_bump_hour('blocked_streak');
    return jsonb_build_object('allowed', false, 'reason', 'frozen', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  -- 5. Progressive backoff on the same email: 1st = 0s, 2nd = 30s, 3rd = 60s, 4th+ = 300s (5 min).
  v_cooldown_sec := case
    when v_streak <= 0 then 0
    when v_streak = 1 then 30
    when v_streak = 2 then 60
    else 300
  end;

  if v_cooldown_sec > 0 and v_email.last_sent_at is not null then
    v_elapsed_sec := floor(extract(epoch from v_now - v_email.last_sent_at))::integer;
    if v_elapsed_sec < v_cooldown_sec then
      v_retry := greatest(1, v_cooldown_sec - v_elapsed_sec);
      update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_email_key;
      v_stats := public._auth_otp_bump_hour('blocked_cooldown');
      return jsonb_build_object('allowed', false, 'reason', 'cooldown', 'retry_after', v_retry, 'stats', v_stats);
    end if;
  end if;

  -- 6. Soft hourly cap per email (6/h) and canonical inbox (8/h) so repeated sign-in/out loops cannot spam.
  if v_email.window_start > v_now - interval '1 hour' then
    v_sent_window := v_email.sent_window;
    v_window_start := v_email.window_start;
  end if;
  if v_sent_window >= 6 then
    v_retry := greatest(60, ceil(extract(epoch from (v_window_start + interval '1 hour') - v_now))::integer);
    update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_email_key;
    v_stats := public._auth_otp_bump_hour('blocked_cooldown');
    return jsonb_build_object('allowed', false, 'reason', 'email_hourly_cap', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  if v_canon.window_start > v_now - interval '1 hour' then
    v_canon_window := v_canon.sent_window;
    v_canon_window_start := v_canon.window_start;
  end if;
  if v_canon_window >= 8 then
    v_retry := greatest(60, ceil(extract(epoch from (v_canon_window_start + interval '1 hour') - v_now))::integer);
    update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_canon_key;
    v_stats := public._auth_otp_bump_hour('blocked_cooldown');
    return jsonb_build_object('allowed', false, 'reason', 'canon_hourly_cap', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  -- 7. Separate project hourly budgets for existing vs new accounts, plus custom domain cap for new signups.
  insert into public.auth_otp_hourly (hour) values (v_hour) on conflict do nothing;
  select * into v_hour_row from public.auth_otp_hourly where hour = v_hour;

  if p_is_existing then
    if v_hour_row.sent_existing >= p_existing_hourly_budget then
      v_retry := greatest(60, ceil(extract(epoch from (v_hour + interval '1 hour') - v_now))::integer);
      v_stats := public._auth_otp_bump_hour('blocked_budget', true);
      return jsonb_build_object('allowed', false, 'reason', 'existing_budget', 'retry_after', v_retry, 'stats', v_stats);
    end if;
  else
    if not p_is_major_provider and p_domain_hash <> '' then
      insert into public.auth_otp_buckets (key_hash, window_start, updated_at)
      values (v_domain_key, v_now, v_now)
      on conflict do nothing;
      select * into v_domain from public.auth_otp_buckets where key_hash = v_domain_key for update;
      if v_domain.window_start > v_now - interval '1 hour'
         and v_domain.sent_window >= p_domain_hourly_budget then
        v_retry := greatest(60, ceil(extract(epoch from (v_domain.window_start + interval '1 hour') - v_now))::integer);
        update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_domain_key;
        v_stats := public._auth_otp_bump_hour('blocked_budget');
        return jsonb_build_object('allowed', false, 'reason', 'domain_budget', 'retry_after', v_retry, 'stats', v_stats);
      end if;
    end if;

    if v_hour_row.sent_new >= p_new_hourly_budget then
      v_retry := greatest(60, ceil(extract(epoch from (v_hour + interval '1 hour') - v_now))::integer);
      v_stats := public._auth_otp_bump_hour('blocked_budget', true);
      return jsonb_build_object('allowed', false, 'reason', 'new_budget', 'retry_after', v_retry, 'stats', v_stats);
    end if;
  end if;

  -- 8. Allowed: update buckets & hourly counters atomically.
  update public.auth_otp_buckets
     set sent_window = v_sent_window + 1,
         window_start = v_window_start,
         unverified_streak = v_streak + 1,
         freeze_count = v_freeze_count,
         last_sent_at = v_now,
         updated_at = v_now
   where key_hash = v_email_key;

  update public.auth_otp_buckets
     set sent_window = v_canon_window + 1,
         window_start = v_canon_window_start,
         unverified_streak = v_canon_streak + 1,
         freeze_count = v_canon_freeze_count,
         last_sent_at = v_now,
         updated_at = v_now
   where key_hash = v_canon_key;

  if not p_is_existing and not p_is_major_provider and p_domain_hash <> '' then
    update public.auth_otp_buckets
       set sent_window = case when window_start > v_now - interval '1 hour' then sent_window + 1 else 1 end,
           window_start = case when window_start > v_now - interval '1 hour' then window_start else v_now end,
           last_sent_at = v_now,
           updated_at = v_now
     where key_hash = v_domain_key;
  end if;

  v_stats := public._auth_otp_bump_hour(case when p_is_existing then 'sent_existing' else 'sent_new' end);

  -- Compute next expected cooldown so callers/clients know when the next retry will be allowed.
  v_cooldown_sec := case
    when v_streak + 1 = 1 then 30
    when v_streak + 1 = 2 then 60
    else 300
  end;

  return jsonb_build_object(
    'allowed', true,
    'next_cooldown', v_cooldown_sec,
    'streak', v_streak + 1,
    'stats', v_stats
  );
end $$;
revoke execute on function public.auth_check_and_record_otp(text, text, text, boolean, boolean, timestamptz, integer, integer, integer)
  from anon, authenticated, public;

-- ── 6. Email suppression & daily metrics helpers ─────────────────────────────

create or replace function public.record_email_suppression(p_email_hash text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stats jsonb;
begin
  if p_reason not in ('bounce', 'complaint') then
    raise exception 'bad reason';
  end if;
  insert into public.email_suppressions (email_hash, reason)
  values (p_email_hash, p_reason)
  on conflict (email_hash) do update set reason = case
    when public.email_suppressions.reason = 'complaint' or excluded.reason = 'complaint' then 'complaint'
    else excluded.reason
  end;
  v_stats := public._auth_otp_bump_hour(
    case when p_reason = 'complaint' then 'complaints' else 'bounces' end,
    p_reason = 'complaint'
  );
  return jsonb_build_object('ok', true, 'stats', v_stats);
end $$;
revoke execute on function public.record_email_suppression(text, text) from anon, authenticated, public;

create or replace function public.is_email_suppressed(p_email_hash text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.email_suppressions where email_hash = p_email_hash)
$$;
revoke execute on function public.is_email_suppressed(text) from anon, authenticated, public;

-- Daily OTP summary for metrics-digest (Minsk day UTC+3, counts only, zero PII).
create or replace function public.auth_otp_day_stats(p_day date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with bounds as (
    select (p_day::timestamp at time zone 'Europe/Minsk') as s,
           ((p_day + 1)::timestamp at time zone 'Europe/Minsk') as e
  )
  select jsonb_build_object(
    'sent_existing', coalesce(sum(sent_existing), 0),
    'sent_new', coalesce(sum(sent_new), 0),
    'blocked', coalesce(sum(blocked_cooldown + blocked_streak + blocked_budget + blocked_suppressed + blocked_disposable), 0),
    'bounces', coalesce(sum(bounces), 0),
    'complaints', coalesce(sum(complaints), 0)
  )
  from public.auth_otp_hourly, bounds
  where hour >= bounds.s and hour < bounds.e
$$;
revoke execute on function public.auth_otp_day_stats(date) from anon, authenticated, public;

-- Keep tables tiny forever: delete buckets idle > 7 days and hourly stats > 30 days.
create or replace function public.cleanup_auth_otp()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.auth_otp_buckets where updated_at < now() - interval '7 days';
  delete from public.auth_otp_hourly where hour < now() - interval '30 days';
end $$;
revoke execute on function public.cleanup_auth_otp() from anon, authenticated, public;

-- Grants for service_role.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.auth_check_signup(text, text, text, boolean, boolean, integer, integer) to service_role;
    grant execute on function public.auth_check_and_record_otp(text, text, text, boolean, boolean, timestamptz, integer, integer, integer) to service_role;
    grant execute on function public.record_email_suppression(text, text) to service_role;
    grant execute on function public.is_email_suppressed(text) to service_role;
    grant execute on function public.auth_otp_day_stats(date) to service_role;
    grant execute on function public.cleanup_auth_otp() to service_role;
  end if;
end $$;

-- Restrictive OAuth policy parity on all new RLS tables.
do $$
declare
  t text;
begin
  if exists (select 1 from pg_proc where proname = 'is_oauth_client') then
    foreach t in array array['auth_otp_buckets', 'auth_otp_hourly', 'email_suppressions'] loop
      execute format(
        'create policy "no oauth clients" on public.%I as restrictive for all to authenticated
           using (not public.is_oauth_client()) with check (not public.is_oauth_client())', t);
    end loop;
  end if;
end $$;

-- Schedule daily cleanup on hosted Supabase (pg_cron).
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule(
      'fixnote-cleanup-auth-otp',
      '15 3 * * *',
      $cron$select public.cleanup_auth_otp()$cron$
    );
  end if;
end $$;
