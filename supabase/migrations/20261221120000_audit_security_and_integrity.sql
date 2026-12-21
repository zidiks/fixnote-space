-- Audit Wave 1: Security hardening, billing/gift integrity, revision history safety,
-- anti-spam atomicity, and cron ticket authentication.
-- Designed to be 100% backward-compatible with currently deployed desktop/web/extension clients.

-- ── 1. Revoke unauthenticated EXECUTE on internal SECURITY DEFINER & trigger functions (#5, #19) ──

revoke all on function public.pulse_shared_note(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.shared_notes_pulse() from public, anon, authenticated;
revoke all on function public.shared_folders_pulse() from public, anon, authenticated;
revoke all on function public.note_activity() from public, anon, authenticated;
revoke all on function public.subscriptions_plan_events() from public, anon, authenticated;

do $$ begin
  if to_regprocedure('public.shares_before_write()') is not null then
    revoke all on function public.shares_before_write() from public, anon, authenticated;
  end if;
end $$;

-- Fix mutable search_path on helper functions (#19).
create or replace function public.stronger_role(a text, b text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when a = 'owner' or b = 'owner' then 'owner'
    when a = 'admin' or b = 'admin' then 'admin'
    when a = 'edit' or b = 'edit' then 'edit'
    else coalesce(a, b)
  end
$$;
revoke all on function public.stronger_role(text, text) from public, anon;
grant execute on function public.stronger_role(text, text) to authenticated;

create or replace function public.shared_file_note(p_name text)
returns uuid
language sql
stable
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1] = 'shared'
     and (storage.foldername(p_name))[2] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then ((storage.foldername(p_name))[2])::uuid
  end
$$;
revoke all on function public.shared_file_note(text) from public, anon;
grant execute on function public.shared_file_note(text) to authenticated;

create or replace function public.is_oauth_client()
returns boolean
language sql
stable
set search_path = ''
as $$ select coalesce(auth.jwt() ->> 'client_id', '') <> '' $$;

create or replace function public.guard_oauth_clients()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if public.is_oauth_client()
     and coalesce(current_setting('request.path', true), '') <> '/rpc/remote_mcp_allowed' then
    raise exception 'oauth_client_not_allowed'
      using errcode = '42501', hint = 'AI apps reach FixNote through mcp.fixnote.space';
  end if;
end $$;

create or replace function public.metrics_today()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Europe/Minsk')::date $$;
revoke all on function public.metrics_today() from public, anon, authenticated;

-- Revoke TRUNCATE, REFERENCES, TRIGGER from authenticated on older tables (#19).
revoke truncate, references, trigger on
  public.user_keys,
  public.capture_links,
  public.inbox_items,
  public.device_pairings,
  public.shares,
  public.subscriptions,
  public.ai_usage,
  public.card_orders
from authenticated;

-- ── 2. Storage policies: enforce can_upload() on UPDATE & deleted_at on shared read (#13, #19) ──

drop policy if exists "attachments: replace own" on storage.objects;
create policy "attachments: replace own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.can_upload()
  )
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and public.can_upload()
  );

drop policy if exists "attachments: read shared" on storage.objects;
create policy "attachments: read shared" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'attachments'
    and public.shared_active_role(public.shared_file_note(name)) is not null
    and exists (
      select 1 from public.shared_notes sn
       where sn.id = public.shared_file_note(name)
         and sn.deleted_at is null
    )
  );

-- ── 3. Shared roles: 30-day invite expiry & owner-lockout prevention (#19, #31) ──

create or replace function public.shared_folder_role(p_folder uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.shared_folder_members
   where folder_id = p_folder
     and user_id = auth.uid()
     and (accepted or invited_at > now() - interval '30 days')
$$;

create or replace function public.shared_role(p_note uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select public.stronger_role(
    case
      when exists (select 1 from public.shared_notes n where n.id = p_note and n.owner_id = auth.uid())
        then 'owner'
      else (select role from public.shared_note_members
             where note_id = p_note and user_id = auth.uid()
               and (accepted or invited_at > now() - interval '30 days'))
    end,
    (select public.shared_folder_active_role(n.folder_id)
       from public.shared_notes n where n.id = p_note))
$$;

create or replace function public.shared_active_role(p_note uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select public.stronger_role(
    case
      when exists (select 1 from public.shared_notes n where n.id = p_note and n.owner_id = auth.uid())
        then 'owner'
      else (select role from public.shared_note_members
             where note_id = p_note and user_id = auth.uid() and accepted)
    end,
    (select public.shared_folder_active_role(n.folder_id)
       from public.shared_notes n where n.id = p_note))
$$;

-- ── 4. Billing, plans, gifts, referrals & storage-cleanup integrity (#15, #16) ──

alter table public.subscriptions
  add column if not exists revoked_subscription_id text;

-- Prevent NULL current_period_end from becoming 'infinity' for canceled/past_due rows (#15).
create or replace function public.pro_base_end(s public.subscriptions) returns timestamptz
language sql stable set search_path = '' as $$
  select greatest(
    now(),
    coalesce(s.prepaid_until, '-infinity'),
    case
      when s.status = 'trialing' then coalesce(s.trial_ends_at, '-infinity')
      when s.status = 'active' then coalesce(s.current_period_end, 'infinity')
      else coalesce(s.current_period_end, '-infinity')
    end
  )
$$;

create or replace function public.move_pro_bonus() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  next_start timestamptz := public.pro_base_end(new);
  old_start  timestamptz := greatest(now(), coalesce(old.bonus_start, now()));
begin
  if old.bonus_until is not null
     and isfinite(old.bonus_until)
     and isfinite(next_start)
     and old.bonus_until > now()
     and next_start <> old_start then
    new.bonus_until := next_start + (old.bonus_until - old_start);
    new.bonus_start := next_start;
  end if;
  return new;
end $$;

create or replace function public.plan_of(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_user is null then 'free'
    when exists (
      select 1 from public.subscriptions s
       where s.user_id = p_user
         and ((s.status = 'trialing' and s.trial_ends_at > now())
           or (s.status = 'active' and coalesce(s.current_period_end, 'infinity') > now())
           or (s.status in ('past_due', 'canceled') and s.current_period_end > now())
           or s.prepaid_until > now()
           or s.bonus_until > now())
    ) then 'pro'
    else 'free'
  end
$$;

create or replace function public.suby_renews(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.subscriptions s
     where s.user_id = p_user
       and s.provider = 'suby'
       and s.status in ('active', 'past_due')
       and (s.status = 'active' or s.current_period_end > now())
  )
$$;

create or replace function public.storage_limit(p_user uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.plan_of(p_user) <> 'pro' then 0
    when not public.prepaid_now(p_user)
      and not coalesce((select bonus_start <= now() and bonus_until > now() from public.subscriptions where user_id = p_user), false)
      and exists (select 1 from public.subscriptions s
                   where s.user_id = p_user and s.status = 'trialing')
      then c.trial_storage_bytes
    else c.storage_bytes end
  from public.plan_config c
$$;

-- Fix files_delete_at to honor referral bonus_until and only inspect top-level user objects (#16).
create or replace function public.files_delete_at(p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, storage
as $$
  select case
    when public.plan_of(p_user) = 'pro' or public.had_subscription(p_user) then null
    when not exists (
      select 1 from storage.objects o
       where o.bucket_id = 'attachments'
         and o.name like p_user::text || '/%'
         and array_length(storage.foldername(o.name), 1) = 1
    ) then null
    else greatest(
      coalesce((select trial_ends_at from public.subscriptions where user_id = p_user), '-infinity'),
      coalesce((select bonus_until from public.subscriptions where user_id = p_user), '-infinity'),
      coalesce((select created_at from auth.users where id = p_user), now())
    ) + make_interval(days => c.free_files_days)
  end
  from public.plan_config c
$$;

-- Fix files_due to only return accounts with top-level user objects (prevents protected/ starvation) (#16).
create or replace function public.files_due(p_limit integer default 200)
returns setof uuid
language sql
stable
security definer
set search_path = public, storage
as $$
  select u.id
    from auth.users u
   where exists (
     select 1 from storage.objects o
      where o.bucket_id = 'attachments'
        and o.name like u.id::text || '/%'
        and array_length(storage.foldername(o.name), 1) = 1
   )
     and public.files_delete_at(u.id) <= now()
   limit p_limit
$$;

-- Fix inviter account deletion FK violation (23503) and preserve friends' claims (#16).
alter table public.pro_referral_rewards
  drop constraint if exists pro_referral_rewards_claim_id_fkey;
alter table public.pro_referral_rewards
  add constraint pro_referral_rewards_claim_id_fkey
  foreign key (claim_id) references public.pro_gift_claims(id) on delete cascade;

alter table public.pro_gift_claims
  alter column gift_id drop not null;
alter table public.pro_gift_claims
  drop constraint if exists pro_gift_claims_gift_id_fkey;
alter table public.pro_gift_claims
  add constraint pro_gift_claims_gift_id_fkey
  foreign key (gift_id) references public.pro_gifts(id) on delete set null;

-- Add OAuth client guard to pro_gift wrapper (#19).
create or replace function public.pro_gift(p_id uuid, p_claim boolean default false, p_account uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  outcome_key text;
begin
  if auth.uid() is not null and public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  result := public.pro_gift_core(p_id, p_claim, p_account);
  if p_claim is null then return result; end if;
  outcome_key := case
    when result->>'reason' = 'exhausted' then case when p_claim then 'lost' else 'exhausted' end
    when p_claim then case when result->>'state' = 'success' then 'accepted' else 'blocked' end
    when result->>'state' in ('ready', 'login') then 'available'
    when result->>'state' = 'claimed' then 'claimed'
    else 'unavailable' end;
  begin
    if pg_try_advisory_xact_lock(741932, hashtext(outcome_key)) then
      insert into public.gift_checks(day, outcome)
        values((now() at time zone 'Europe/Minsk')::date, outcome_key)
      on conflict(day, outcome) do update set n = public.gift_checks.n + 1;
    end if;
  exception when others then
    raise warning 'gift counter unavailable';
  end;
  return result;
end $$;

-- ── 5. Revision history hardening (#12) ──

create index if not exists note_revisions_user_note_server
  on public.note_revisions (user_id, note_id, server_created_at desc, id desc);
create index if not exists shared_note_revisions_note_server
  on public.shared_note_revisions (shared_id, server_created_at desc, id desc);

create or replace function public.push_note_revision(p_row jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_id       uuid := (p_row ->> 'id')::uuid;
  v_note_id  uuid := (p_row ->> 'note_id')::uuid;
  v_source   text := coalesce(p_row ->> 'source', 'edit');
  v_author   text := coalesce(p_row ->> 'author', '');
  v_max_ms   bigint := (extract(epoch from now() + interval '5 minutes') * 1000)::bigint;
  v_at       bigint := least(greatest(coalesce((p_row ->> 'created_at')::bigint, 0), 0), v_max_ms);
  v_cur      record;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform public.require_pro(v_uid);
  if v_source not in ('edit', 'collab', 'sync', 'ai', 'restore') then
    raise exception 'invalid source';
  end if;
  if not exists (select 1 from public.notes where id = v_note_id and user_id = v_uid) then
    raise exception 'note not found' using errcode = '42501';
  end if;

  select user_id, note_id into v_cur from public.note_revisions where id = v_id for update;
  if found and (v_cur.user_id <> v_uid or v_cur.note_id <> v_note_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.note_revisions
    (id, user_id, note_id, wrapped_key, ciphertext, source, author, created_at)
  values
    (v_id, v_uid, v_note_id, p_row ->> 'wrapped_key', p_row ->> 'ciphertext',
     v_source, v_author, v_at)
  on conflict (id) do update set
    wrapped_key       = excluded.wrapped_key,
    ciphertext        = excluded.ciphertext,
    source            = excluded.source,
    author            = excluded.author,
    created_at        = excluded.created_at,
    server_created_at = now()
  where public.note_revisions.user_id = v_uid
    and public.note_revisions.note_id = v_note_id;

  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Prune by trusted server_created_at so a crafted created_at can never wipe history.
  delete from public.note_revisions
   where id in (
     select id from public.note_revisions
      where user_id = v_uid and note_id = v_note_id
      order by server_created_at desc, id desc
      offset 50
      for update skip locked
   );
end $$;

create or replace function public.push_shared_revision(
  p_id         uuid,
  p_shared     uuid,
  p_ciphertext text,
  p_source     text,
  p_created_at bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_email   text;
  v_owner   uuid;
  v_deleted timestamptz;
  v_max_ms  bigint := (extract(epoch from now() + interval '5 minutes') * 1000)::bigint;
  v_at      bigint := least(greatest(coalesce(p_created_at, 0), 0), v_max_ms);
  v_cur     record;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if coalesce(public.shared_active_role(p_shared), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  if p_source not in ('edit', 'collab', 'sync', 'ai', 'restore') then
    raise exception 'invalid source';
  end if;
  select owner_id, deleted_at into v_owner, v_deleted from public.shared_notes where id = p_shared;
  if not found or v_deleted is not null then
    raise exception 'deleted';
  end if;
  if not public.is_pro(v_owner) then
    raise exception 'pro required' using errcode = '42501';
  end if;

  select shared_id, author_id into v_cur
    from public.shared_note_revisions
   where id = p_id
   for update;
  if found and (v_cur.shared_id <> p_shared or v_cur.author_id <> v_uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_email := coalesce((select email from auth.users where id = v_uid), '');

  insert into public.shared_note_revisions
    (id, shared_id, ciphertext, source, author_id, author_email, created_at)
  values
    (p_id, p_shared, p_ciphertext, p_source, v_uid, v_email, v_at)
  on conflict (id) do update set
    ciphertext        = excluded.ciphertext,
    source            = excluded.source,
    created_at        = excluded.created_at,
    server_created_at = now()
  where public.shared_note_revisions.shared_id = p_shared
    and public.shared_note_revisions.author_id = v_uid;

  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  delete from public.shared_note_revisions
   where id in (
     select id from public.shared_note_revisions
      where shared_id = p_shared
      order by server_created_at desc, id desc
      offset 50
      for update skip locked
   );
end $$;

-- Allow any active editor/admin/owner of a shared note to scrub a protected secret from any revision (#12).
create or replace function public.redact_shared_revision(
  p_id         uuid,
  p_shared     uuid,
  p_ciphertext text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_deleted timestamptz;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if coalesce(public.shared_active_role(p_shared), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  select deleted_at into v_deleted from public.shared_notes where id = p_shared;
  if not found or v_deleted is not null then
    raise exception 'deleted';
  end if;

  update public.shared_note_revisions
     set ciphertext = p_ciphertext
   where id = p_id
     and shared_id = p_shared;
end $$;
revoke all on function public.redact_shared_revision(uuid, uuid, text) from public, anon;
grant execute on function public.redact_shared_revision(uuid, uuid, text) to authenticated;

-- Clean up shared_note_revisions when a folder note is soft-deleted or reset (#12, #16).
create or replace function public.delete_folder_note(p_note uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder uuid;
begin
  if public.is_oauth_client() then raise exception 'forbidden' using errcode = '42501'; end if;
  select folder_id into v_folder from public.shared_notes where id = p_note;
  if v_folder is null
     or coalesce(public.shared_folder_active_role(v_folder), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  update public.shared_notes set deleted_at = now(), state = null, updated_at = now()
   where id = p_note and deleted_at is null;
  delete from public.shared_note_revisions where shared_id = p_note;
  with cleared as (
    delete from public.comment_events
     where shared_note_id = p_note
    returning recipient_id
  )
  insert into public.sync_pulses (user_id, at)
  select distinct recipient_id, now() from cleared
  on conflict (user_id) do update set at = excluded.at;
end $$;

-- ── 6. Atomic AI quota reserve & reconcile for llm-proxy (#14) ──

create or replace function public.ai_reserve(
  p_user uuid,
  p_est_tokens integer,
  p_requests integer default 1,
  p_hard boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day     date := (now() at time zone 'utc')::date;
  v_first   date := date_trunc('month', now() at time zone 'utc')::date;
  v_resets  date := (date_trunc('month', now() at time zone 'utc')::date + interval '1 month')::date;
  v_cfg     public.plan_config;
  v_plan    text;
  v_sub     public.subscriptions;
  v_limit   bigint;
  v_used    bigint;
  v_today   integer;
  v_global  bigint;
  v_est     integer := greatest(coalesce(p_est_tokens, 0), 0);
  v_req     integer := greatest(coalesce(p_requests, 0), 0);
begin
  select * into v_cfg from public.plan_config limit 1;
  v_plan := public.plan_of(p_user);
  if v_plan <> 'pro' then
    return jsonb_build_object('ok', false, 'reason', 'plan', 'used', 0, 'limit', 0, 'resets_at', v_resets);
  end if;

  -- Serialize concurrent requests for the same user on today's ai_usage row.
  insert into public.ai_usage (user_id, day, tokens, requests, hard_requests)
  values (p_user, v_day, 0, 0, 0)
  on conflict (user_id, day) do nothing;

  select requests into v_today
    from public.ai_usage
   where user_id = p_user and day = v_day
   for update;

  select * into v_sub from public.subscriptions where user_id = p_user;
  v_limit := case
    when v_sub.status = 'trialing'
     and not public.prepaid_now(p_user)
     and not coalesce(v_sub.bonus_start <= now() and v_sub.bonus_until > now(), false)
      then v_cfg.ai_trial_tokens
    else v_cfg.ai_month_tokens
  end;

  select coalesce(sum(tokens), 0) into v_used
    from public.ai_usage
   where user_id = p_user and day >= v_first;

  if v_used >= v_limit then
    return jsonb_build_object('ok', false, 'reason', 'month', 'used', v_used, 'limit', v_limit, 'resets_at', v_resets);
  end if;

  if v_req > 0 and v_today >= v_cfg.ai_day_requests then
    return jsonb_build_object('ok', false, 'reason', 'day', 'used', v_used, 'limit', v_limit, 'resets_at', v_resets);
  end if;

  select coalesce(sum(tokens), 0) into v_global
    from public.ai_usage
   where day >= v_first;

  if v_global >= v_cfg.ai_global_month_tokens then
    return jsonb_build_object('ok', false, 'reason', 'busy', 'used', v_used, 'limit', v_limit, 'resets_at', v_resets);
  end if;

  update public.ai_usage
     set tokens = tokens + v_est,
         requests = requests + v_req,
         hard_requests = hard_requests + case when p_hard and v_req > 0 then v_req else 0 end
   where user_id = p_user and day = v_day;

  return jsonb_build_object(
    'ok', true,
    'reason', null,
    'used', v_used + v_est,
    'limit', v_limit,
    'resets_at', v_resets,
    'reserved', v_est
  );
end $$;

create or replace function public.ai_reconcile(
  p_user uuid,
  p_token_delta integer
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_usage
     set tokens = greatest(0, tokens + p_token_delta)
   where user_id = p_user
     and day = (now() at time zone 'utc')::date
$$;

revoke all on function public.ai_reserve(uuid, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.ai_reconcile(uuid, integer) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ai_reserve(uuid, integer, integer, boolean) to service_role;
    grant execute on function public.ai_reconcile(uuid, integer) to service_role;
  end if;
end $$;

-- ── 7. Anti-spam: canonical suppression, FOR UPDATE hourly budget, disposable check, invite dedup, resend dedup (#17) ──

create or replace function public.is_disposable_domain(p_domain text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with d as (select lower(btrim(coalesce(p_domain, ''))) as host)
  select exists (
    select 1 from public.disposable_domains x, d
     where d.host = x.domain or d.host like '%.' || x.domain
  )
$$;
revoke all on function public.is_disposable_domain(text) from public, anon, authenticated;

create or replace function public.is_email_suppressed(p_email_hash text, p_canon_hash text default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.email_suppressions
     where email_hash = p_email_hash
        or (p_canon_hash is not null and p_canon_hash <> '' and email_hash = p_canon_hash)
  )
$$;
revoke all on function public.is_email_suppressed(text, text) from public, anon, authenticated;

-- Update auth_check_signup to check canonical suppressions and lock hourly budget row (#17).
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
  if exists (
    select 1 from public.email_suppressions
     where email_hash = p_email_hash or email_hash = p_canon_hash
  ) then
    v_stats := public._auth_otp_bump_hour('blocked_suppressed');
    return jsonb_build_object('allowed', false, 'reason', 'suppressed', 'retry_after', 0, 'stats', v_stats);
  end if;

  if p_is_disposable then
    v_stats := public._auth_otp_bump_hour('blocked_disposable');
    return jsonb_build_object('allowed', false, 'reason', 'disposable', 'retry_after', 0, 'stats', v_stats);
  end if;

  select * into v_canon from public.auth_otp_buckets where key_hash = 'canon:' || p_canon_hash;
  if found and v_canon.frozen_until is not null and v_canon.frozen_until > v_now then
    v_retry := greatest(1, ceil(extract(epoch from v_canon.frozen_until - v_now))::integer);
    update public.auth_otp_buckets
       set blocked_total = blocked_total + 1, updated_at = v_now
     where key_hash = v_canon.key_hash;
    v_stats := public._auth_otp_bump_hour('blocked_streak');
    return jsonb_build_object('allowed', false, 'reason', 'frozen', 'retry_after', v_retry, 'stats', v_stats);
  end if;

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

  insert into public.auth_otp_hourly (hour) values (v_hour) on conflict do nothing;
  select coalesce(sent_new, 0) into v_sent_new
    from public.auth_otp_hourly
   where hour = v_hour
   for share;
  if coalesce(v_sent_new, 0) >= p_new_hourly_budget then
    v_retry := greatest(60, ceil(extract(epoch from (v_hour + interval '1 hour') - v_now))::integer);
    v_stats := public._auth_otp_bump_hour('blocked_budget', true);
    return jsonb_build_object('allowed', false, 'reason', 'new_budget', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  return jsonb_build_object('allowed', true);
end $$;

-- Update auth_check_and_record_otp to check canonical suppression + lock auth_otp_hourly FOR UPDATE (#17).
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
  if exists (
    select 1 from public.email_suppressions
     where email_hash = p_email_hash or email_hash = p_canon_hash
  ) then
    v_stats := public._auth_otp_bump_hour('blocked_suppressed');
    return jsonb_build_object('allowed', false, 'reason', 'suppressed', 'retry_after', 0, 'stats', v_stats);
  end if;

  insert into public.auth_otp_buckets (key_hash, window_start, updated_at)
  values (v_email_key, v_now, v_now), (v_canon_key, v_now, v_now)
  on conflict do nothing;

  select * into v_canon from public.auth_otp_buckets where key_hash = v_canon_key for update;
  select * into v_email from public.auth_otp_buckets where key_hash = v_email_key for update;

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

  -- Decay streak after 6h silence, but preserve freeze_count for 24h so escalation works.
  if v_email.last_sent_at is not null and v_email.last_sent_at < v_now - interval '6 hours' then
    v_streak := 0;
    if v_email.last_sent_at < v_now - interval '24 hours' then
      v_freeze_count := 0;
    end if;
  end if;
  if v_canon.last_sent_at is not null and v_canon.last_sent_at < v_now - interval '6 hours' then
    v_canon_streak := 0;
    if v_canon.last_sent_at < v_now - interval '24 hours' then
      v_canon_freeze_count := 0;
    end if;
  end if;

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

  if v_streak >= 5 then
    v_freeze_interval := case
      when v_freeze_count <= 0 then interval '6 hours'
      when v_freeze_count = 1 then interval '24 hours'
      else interval '72 hours'
    end;
    v_retry := extract(epoch from v_freeze_interval)::integer;
    update public.auth_otp_buckets
       set frozen_until = v_now + v_freeze_interval,
           freeze_count = v_freeze_count + 1,
           unverified_streak = 0,
           blocked_total = blocked_total + 1,
           updated_at = v_now
     where key_hash = v_email_key;
    v_stats := public._auth_otp_bump_hour('blocked_streak', true);
    return jsonb_build_object('allowed', false, 'reason', 'unverified_freeze', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  if v_canon_streak >= 8 then
    v_freeze_interval := case
      when v_canon_freeze_count <= 0 then interval '6 hours'
      else interval '24 hours'
    end;
    v_retry := extract(epoch from v_freeze_interval)::integer;
    update public.auth_otp_buckets
       set frozen_until = v_now + v_freeze_interval,
           freeze_count = v_canon_freeze_count + 1,
           unverified_streak = 0,
           blocked_total = blocked_total + 1,
           updated_at = v_now
     where key_hash = v_canon_key;
    v_stats := public._auth_otp_bump_hour('blocked_streak', true);
    return jsonb_build_object('allowed', false, 'reason', 'canon_freeze', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  if v_email.last_sent_at is not null and v_streak > 0 then
    v_cooldown_sec := case
      when v_streak = 1 then 30
      when v_streak = 2 then 60
      else 300
    end;
    v_elapsed_sec := floor(extract(epoch from (v_now - v_email.last_sent_at)))::integer;
    if v_elapsed_sec < v_cooldown_sec then
      v_retry := greatest(1, v_cooldown_sec - v_elapsed_sec);
      update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_email_key;
      v_stats := public._auth_otp_bump_hour('blocked_cooldown');
      return jsonb_build_object('allowed', false, 'reason', 'cooldown', 'retry_after', v_retry, 'stats', v_stats);
    end if;
  end if;

  if v_email.window_start <= v_now - interval '1 hour' then
    v_sent_window := 0;
    v_window_start := v_now;
  else
    v_sent_window := v_email.sent_window;
    v_window_start := v_email.window_start;
  end if;
  if v_sent_window >= 6 then
    v_retry := greatest(60, ceil(extract(epoch from (v_window_start + interval '1 hour') - v_now))::integer);
    update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_email_key;
    v_stats := public._auth_otp_bump_hour('blocked_cooldown');
    return jsonb_build_object('allowed', false, 'reason', 'hourly_cap', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  if v_canon.window_start <= v_now - interval '1 hour' then
    v_canon_window := 0;
    v_canon_window_start := v_now;
  else
    v_canon_window := v_canon.sent_window;
    v_canon_window_start := v_canon.window_start;
  end if;
  if v_canon_window >= 8 then
    v_retry := greatest(60, ceil(extract(epoch from (v_canon_window_start + interval '1 hour') - v_now))::integer);
    update public.auth_otp_buckets set blocked_total = blocked_total + 1, updated_at = v_now where key_hash = v_canon_key;
    v_stats := public._auth_otp_bump_hour('blocked_cooldown');
    return jsonb_build_object('allowed', false, 'reason', 'canon_hourly_cap', 'retry_after', v_retry, 'stats', v_stats);
  end if;

  -- Lock the hourly budget row FOR UPDATE to prevent concurrent signup burst bypass (#17).
  insert into public.auth_otp_hourly (hour) values (v_hour) on conflict do nothing;
  select * into v_hour_row from public.auth_otp_hourly where hour = v_hour for update;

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

-- Invite notification DB-backed dedup + expiry/deleted checks (#17).
alter table public.shared_note_members add column if not exists notified_at timestamptz;
alter table public.shared_folder_members add column if not exists notified_at timestamptz;

create or replace function public.claim_invite_notification(
  p_kind text,
  p_shared uuid,
  p_recipient uuid,
  p_actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_email text;
begin
  if p_kind = 'note' then
    update public.shared_note_members m
       set notified_at = now()
      from public.shared_notes n
     where m.note_id = p_shared
       and m.user_id = p_recipient
       and n.id = m.note_id
       and n.owner_id = p_actor
       and n.deleted_at is null
       and not m.accepted
       and m.invited_at > now() - interval '30 days'
       and (m.notified_at is null or m.notified_at < now() - interval '10 minutes')
     returning m.role, m.email into v_role, v_email;
  elsif p_kind = 'folder' then
    update public.shared_folder_members m
       set notified_at = now()
      from public.shared_folders f
     where m.folder_id = p_shared
       and m.user_id = p_recipient
       and f.id = m.folder_id
       and f.owner_id = p_actor
       and not m.accepted
       and m.invited_at > now() - interval '30 days'
       and (m.notified_at is null or m.notified_at < now() - interval '10 minutes')
     returning m.role, m.email into v_role, v_email;
  else
    return null;
  end if;

  if not found then
    return null;
  end if;
  return jsonb_build_object('role', v_role, 'email', v_email);
end $$;
revoke all on function public.claim_invite_notification(text, uuid, uuid, uuid) from public, anon, authenticated;

-- Resend webhook replay deduplication (#17).
create table if not exists public.resend_webhook_events (
  svix_id text primary key,
  seen_at timestamptz not null default now()
);
alter table public.resend_webhook_events enable row level security;
revoke all on public.resend_webhook_events from public, anon, authenticated;

create or replace function public.claim_resend_event(p_svix_id text)
returns boolean
language sql
security definer
set search_path = public
as $$
  with ins as (
    insert into public.resend_webhook_events (svix_id)
    values (p_svix_id)
    on conflict do nothing
    returning 1
  )
  select exists (select 1 from ins)
$$;
revoke all on function public.claim_resend_event(text) from public, anon, authenticated;

-- ── 8. Atomic extension request claim (#28) & approve_device_pairing null check (#19) ──

create or replace function public.claim_extension_request(p_id uuid, p_secret_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.extension_requests;
begin
  select * into v_row from public.extension_requests where id = p_id for update;
  if not found then
    return jsonb_build_object('state', 'gone');
  end if;
  if v_row.secret_hash <> p_secret_hash then
    return jsonb_build_object('state', 'forbidden');
  end if;
  if v_row.expires_at < now() then
    delete from public.extension_requests where id = p_id;
    return jsonb_build_object('state', 'expired');
  end if;
  if v_row.status = 'pending' then
    return jsonb_build_object('state', 'pending');
  end if;
  delete from public.extension_requests where id = p_id;
  if v_row.status = 'denied' then
    return jsonb_build_object('state', 'denied');
  end if;
  return jsonb_build_object('state', 'approved', 'user_id', v_row.user_id, 'label', v_row.label);
end $$;
revoke all on function public.claim_extension_request(uuid, text) from public, anon, authenticated;

create or replace function public.approve_device_pairing(p_id uuid, p_sealed text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_oauth_client() then raise exception 'forbidden' using errcode = '42501'; end if;
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if p_sealed is null or length(p_sealed) = 0 or length(p_sealed) > 512 then
    raise exception 'invalid payload';
  end if;
  update public.device_pairings
     set sealed_secret = p_sealed, approved_at = now()
   where id = p_id
     and user_id = auth.uid()
     and sealed_secret is null
     and expires_at > now();
  return found;
end $$;

-- ── 9. Comment events: unique unread index + action-based rate limit (#31) ──

-- Remove any pre-existing duplicate unread rows before creating unique index.
delete from public.comment_events a
 using public.comment_events b
 where a.read_at is null
   and b.read_at is null
   and a.shared_note_id = b.shared_note_id
   and a.thread_id = b.thread_id
   and a.recipient_id = b.recipient_id
   and a.id < b.id;

drop index if exists public.comment_events_unread_lookup;
create unique index comment_events_unread_lookup
  on public.comment_events (shared_note_id, thread_id, recipient_id)
  where read_at is null;

create or replace function public.notify_comment(
  p_note uuid,
  p_thread text,
  p_mentions uuid[] default '{}',
  p_is_reply boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder uuid;
  v_deleted timestamptz;
  v_email text;
  v_recent integer;
begin
  if public.is_oauth_client() then raise exception 'forbidden' using errcode = '42501'; end if;
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if coalesce(public.shared_active_role(p_note), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  select folder_id, deleted_at into v_folder, v_deleted from public.shared_notes where id = p_note;
  if not found or v_deleted is not null then raise exception 'deleted'; end if;

  -- Count distinct comment actions (not fan-out recipient rows) so large folders don't hit 30/min on 1 comment.
  select count(distinct (shared_note_id, thread_id, date_trunc('second', created_at))) into v_recent
    from public.comment_events
   where actor_id = auth.uid()
     and created_at > now() - interval '1 minute';
  if v_recent >= 30 then
    raise exception 'rate limited' using errcode = 'P0001';
  end if;

  select coalesce(email, '') into v_email from auth.users where id = auth.uid();

  with recipients as (
    select
      u,
      case
        when u = any(coalesce(p_mentions, '{}'::uuid[])) then 'mention'
        when p_is_reply then 'reply'
        else 'comment'
      end as kind
    from (
      select distinct u from (
        select m.user_id as u
          from public.shared_note_members m
         where m.note_id = p_note and m.accepted
        union all
        select fm.user_id as u
          from public.shared_folder_members fm
         where v_folder is not null and fm.folder_id = v_folder and fm.accepted
      ) s
      where u is not null and u <> auth.uid()
    ) d
  ),
  upgraded as (
    update public.comment_events ce
       set kind = 'mention',
           actor_id = auth.uid(),
           actor_email = v_email,
           created_at = now()
      from recipients r
     where ce.shared_note_id = p_note
       and ce.thread_id = p_thread
       and ce.recipient_id = r.u
       and ce.read_at is null
       and r.kind = 'mention'
       and ce.kind <> 'mention'
    returning ce.recipient_id
  ),
  inserted as (
    insert into public.comment_events
      (shared_note_id, thread_id, actor_id, actor_email, recipient_id, kind)
    select p_note, p_thread, auth.uid(), v_email, r.u, r.kind
      from recipients r
    on conflict (shared_note_id, thread_id, recipient_id) where read_at is null do nothing
    returning recipient_id
  ),
  pulsed as (
    select recipient_id from upgraded
    union
    select recipient_id from inserted
  )
  insert into public.sync_pulses (user_id, at)
  select distinct recipient_id, now() from pulsed
  on conflict (user_id) do update set at = excluded.at;
end $$;

-- ── 10. Single-use pg_cron tickets for metrics-digest & storage-cleanup (#16, #18) ──

create table if not exists public.cron_tickets (
  ticket     uuid primary key default gen_random_uuid(),
  job        text not null,
  created_at timestamptz not null default now()
);
alter table public.cron_tickets enable row level security;
revoke all on public.cron_tickets from public, anon, authenticated;

create or replace function public.mint_cron_ticket(p_job text)
returns uuid
language sql
security definer
set search_path = public
as $$
  insert into public.cron_tickets (job) values (p_job) returning ticket
$$;
revoke all on function public.mint_cron_ticket(text) from public, anon, authenticated;

create or replace function public.consume_cron_ticket(p_job text, p_ticket uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  with del as (
    delete from public.cron_tickets
     where ticket = p_ticket
       and job = p_job
       and created_at > now() - interval '10 minutes'
    returning 1
  )
  select exists (select 1 from del)
$$;
revoke all on function public.consume_cron_ticket(text, uuid) from public, anon, authenticated;

-- Grants for service_role on new functions.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.is_disposable_domain(text) to service_role;
    grant execute on function public.is_email_suppressed(text, text) to service_role;
    grant execute on function public.claim_invite_notification(text, uuid, uuid, uuid) to service_role;
    grant execute on function public.claim_resend_event(text) to service_role;
    grant execute on function public.claim_extension_request(uuid, text) to service_role;
    grant execute on function public.consume_cron_ticket(text, uuid) to service_role;
  end if;
end $$;

-- Update pg_cron jobs to attach single-use tickets (hosted project only).
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net')
     and exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'fixnote-storage-cleanup',
      '23 3 * * *',
      $cron$select net.http_post(
        url := 'https://nsteehqbmljuczxgkvae.supabase.co/functions/v1/storage-cleanup',
        headers := jsonb_build_object('x-cron-ticket', public.mint_cron_ticket('storage-cleanup')::text)
      )$cron$
    );
    perform cron.schedule(
      'fixnote-metrics-digest',
      '0 6 * * *',
      $cron$select net.http_post(
        url := 'https://nsteehqbmljuczxgkvae.supabase.co/functions/v1/metrics-digest',
        headers := jsonb_build_object('x-cron-ticket', public.mint_cron_ticket('metrics-digest')::text)
      )$cron$
    );
  end if;
end $$;

-- ── 11. Ensure EVERY public RLS table + storage/realtime has InitPlan-wrapped "no oauth clients" (#19, #35) ──

do $$
declare
  t record;
begin
  for t in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    execute format('drop policy if exists "no oauth clients" on public.%I', t.relname);
    execute format(
      'create policy "no oauth clients" on public.%I as restrictive for all to authenticated
         using (not (select public.is_oauth_client())) with check (not (select public.is_oauth_client()))',
      t.relname
    );
  end loop;
end $$;

drop policy if exists "no oauth clients" on storage.objects;
create policy "no oauth clients" on storage.objects
  as restrictive for all to authenticated
  using (not (select public.is_oauth_client())) with check (not (select public.is_oauth_client()));

drop policy if exists "no oauth clients" on realtime.messages;
create policy "no oauth clients" on realtime.messages
  as restrictive for all to authenticated
  using (not (select public.is_oauth_client())) with check (not (select public.is_oauth_client()));
