-- The numbers of one day (Minsk), plus totals as of now.
create or replace function public.metrics_day(p_day date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with b as (
    select (p_day::timestamp at time zone 'Europe/Minsk') as t0,
           ((p_day + 1)::timestamp at time zone 'Europe/Minsk') as t1
  ),
  ms as (
    select (extract(epoch from t0) * 1000)::bigint as m0,
           (extract(epoch from t1) * 1000)::bigint as m1
      from b
  )
  select jsonb_build_object(
    'day', p_day,
    -- Snapshot of users who first requested signup on p_day. Retries reuse one user.
    -- A synced note may predate signup on the device. Never use client created_at here.
    'registration', (
      select jsonb_build_object(
        'started', count(*),
        'confirmed', count(u.email_confirmed_at),
        'completed', count(k.user_id),
        'synced', count(*) filter (where k.user_id is not null and exists (
          select 1 from public.notes n where n.user_id = k.user_id
        ))
      )
      from auth.users u
      left join public.user_keys k on k.user_id = u.id and u.email_confirmed_at is not null
      where u.created_at >= b.t0 and u.created_at < b.t1
    ),
    'accounts', (select count(*) from public.user_keys),
    'signups', (select count(*) from public.user_keys, b where created_at >= t0 and created_at < t1),
    'active_day', (select count(*) from public.account_days where day = p_day),
    'active_7', (select count(distinct user_id) from public.account_days
                  where day > p_day - 7 and day <= p_day),
    'active_7_before', (select count(distinct user_id) from public.account_days
                         where day > p_day - 14 and day <= p_day - 7),
    'pro', (select count(*) from public.subscriptions s where public.plan_of(s.user_id) = 'pro'),
    -- Mirror plan_of's paid windows, including prepaid time over a trial.
    'paid_pro', (select count(*) from public.subscriptions s
      where (s.status = 'active' and coalesce(s.current_period_end, 'infinity') > now())
         or (s.status in ('past_due', 'canceled') and s.current_period_end > now())
         or s.prepaid_until > now()),
    'trialing', (select count(*) from public.subscriptions s
                  where s.status = 'trialing' and s.trial_ends_at > now()
                    and not public.prepaid_now(s.user_id)),
    'trials', (select count(*) from public.plan_events, b
                where kind = 'trial' and at >= t0 and at < t1),
    'first_paid', (select count(*) from public.plan_events, b
                    where kind = 'paid' and at >= t0 and at < t1),
    'renewed', (select count(*) from public.plan_events, b
                 where kind = 'renewed' and at >= t0 and at < t1),
    'canceled', (select count(*) from public.plan_events, b
                  where kind = 'canceled' and at >= t0 and at < t1),
    'card_payments', (select coalesce(jsonb_agg(jsonb_build_object(
                         'currency', paid_currency, 'count', n, 'sum', total)), '[]')
                        from (select paid_currency, count(*) as n, sum(paid_amount) as total
                                from public.card_orders, b
                               where status = 'paid' and paid_at >= t0 and paid_at < t1
                               group by paid_currency) c),
    'suby_payments', (select count(*) from public.billing_events, b
                       where type = 'payment.succeeded' and created_at >= t0 and created_at < t1),
    'notes_new', (select count(*) from public.notes, ms
                   where created_at >= m0 and created_at < m1 and deleted_at is null),
    'notes_changed', (select count(*) from public.notes, b
                       where server_updated_at >= t0 and server_updated_at < t1),
    'notes_accounts', (select count(distinct user_id) from public.notes, b
                        where server_updated_at >= t0 and server_updated_at < t1),
    'ai_requests', (select coalesce(sum(requests), 0) from public.ai_usage where day = p_day),
    'ai_hard', (select coalesce(sum(hard_requests), 0) from public.ai_usage where day = p_day),
    'ai_accounts', (select count(*) from public.ai_usage where day = p_day and requests > 0),
    'shared_new', (select count(*) from public.shared_notes, b
                    where created_at >= t0 and created_at < t1),
    'shared_total', (select count(*) from public.shared_notes),
    'links_new', (select count(*) from public.shares, b where created_at >= t0 and created_at < t1),
    'capture_new', (select coalesce(jsonb_object_agg(channel, n), '{}')
                      from (select channel, count(*) as n from public.capture_links, b
                             where created_at >= t0 and created_at < t1 group by channel) c),
    'capture_total', (select coalesce(jsonb_object_agg(channel, n), '{}')
                        from (select channel, count(*) as n from public.capture_links
                               group by channel) c)
  )
  from b
$$;
revoke execute on function public.metrics_day(date) from anon, authenticated, public;

-- Only the tagged X promotion uses this RPC. A random visit token survives
-- email verification in the same tab. No raw URL or X click ID.
create table public.gift_x_visits (
  visit uuid primary key,
  gift_id uuid not null references public.pro_gifts(id) on delete cascade,
  creative text check (creative in ('ny27_a','ny27_b','ny27_c')),
  opened_at timestamptz not null default now(),
  signup_user uuid unique references auth.users(id) on delete set null
);
create index gift_x_visits_opened on public.gift_x_visits(opened_at);
create index gift_x_visits_gift on public.gift_x_visits(gift_id);
alter table public.gift_x_visits enable row level security;
revoke all on public.gift_x_visits from public, anon, authenticated;

-- The existing RPC is authoritative for eligibility, locking and redemption.
-- Keep telemetry errors outside the gift transaction's critical path.
create function public.pro_gift_x(p_id uuid, p_visit uuid, p_claim boolean default false, p_account uuid default null, p_creative text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb := public.pro_gift(p_id, p_claim, p_account);
  u uuid := auth.uid();
  first_seen timestamptz;
  variant text;
  opened boolean := false;
  registered boolean := false;
  activated boolean := result->>'state' = 'success';
  new_account boolean := false;
begin
  if p_visit is null or result->>'state' not in ('ready','success') then return result; end if;
  begin
    if not exists (
      select 1 from public.pro_gifts g join public.pro_gift_campaigns c using (campaign)
      where g.id=p_id and c.kind in ('shared','unlimited') and g.recipient_email is null
    ) then return result; end if;

    -- Repeated previews (including after login) reuse the first valid visit.
    if not p_claim then
      -- Only these links may be shown again for "Open in browser".
      result := result || '{"public_campaign":true}'::jsonb;
      insert into public.gift_x_visits(visit, gift_id, creative)
      values(p_visit,p_id,case when p_creative in ('ny27_a','ny27_b','ny27_c') then p_creative end)
      on conflict (visit) do nothing;
      opened := found;
    end if;
    select opened_at, creative into first_seen, variant from public.gift_x_visits
    where visit=p_visit and gift_id=p_id and opened_at>now()-interval '7 days';
    if not found then return result; end if;

    -- Count a completed new account even if the user leaves before Accept.
    if u is not null and exists (
      select 1 from auth.users a join public.user_keys k on k.user_id=a.id
      where a.id=u and a.created_at>=first_seen and a.email_confirmed_at is not null
        and k.created_at>=first_seen
    ) then
      new_account := true;
      update public.gift_x_visits set signup_user=u
      where visit=p_visit and signup_user is null
        and not exists (select 1 from public.gift_x_visits where signup_user=u);
      registered := found;
    end if;

    -- Only a successful ledger insert can produce 'success'. Retries return 'claimed'.
    insert into public.gift_checks(day,outcome)
      select (now() at time zone 'Europe/Minsk')::date, counter
      from (values ('x_visits',opened), ('x_signups',registered),
                   ('x_activations',activated), ('x_new_activations',activated and new_account)) as counters(metric,include)
      cross join lateral (values (metric), (variant || '_' || metric)) as breakdown(counter)
      where include and counter is not null order by counter
    on conflict (day,outcome) do update set n=public.gift_checks.n+1;
  exception when others then
    raise warning 'gift conversion counters unavailable';
  end;
  return result;
end $$;
revoke all on function public.pro_gift_x(uuid,uuid,boolean,uuid,text) from public;
grant execute on function public.pro_gift_x(uuid,uuid,boolean,uuid,text) to anon,authenticated;

create or replace function public.gift_snapshot(p_ticket uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  d date;
  snapshot jsonb;
begin
  update public.gift_exports set ticket=null
  where ticket=p_ticket and queued_at>now()-interval '10 minutes' and sent_at is null
  returning day into d;
  if d is null then return null; end if;

  with gifts as (
    select g.id,g.created_at,g.max_uses,
      case when g.inviter_id is not null then 'friend'
           when c.kind is not null then 'campaign' else 'manual' end as source,
      case when g.inviter_id is not null then 'friend'
           when c.kind is not null then c.kind
           when g.recipient_email is not null then 'personal'
           when g.max_uses is null then 'unlimited'
           when g.max_uses=1 then 'codes' else 'shared' end as mode,
      coalesce(g.days||'d',g.months||'m') as term
    from public.pro_gifts g left join public.pro_gift_campaigns c using(campaign)
  ), payments as (
    select user_id,min(at) as earliest,min(at) filter(where kind='paid') as first_paid
    from public.plan_events where kind in ('paid','renewed') group by user_id
  ), claims as (
    select a.*,p.earliest,p.first_paid,r.claim_id is not null as rewarded,
      row_number() over(partition by a.user_id order by a.claimed_at,a.id) as seq
    from public.pro_gift_claims a
    left join payments p on p.user_id=a.user_id
    left join public.pro_referral_rewards r on r.claim_id=a.id
  ), units as (
    select *,user_id is not null and seq=1 and (earliest is null or earliest>claimed_at) as eligible
    from claims
  ), links as (
    select g.*,n.uses,n.last_claim,n.d30,g.created_at+interval '720 hours'<=now() as mature
    from gifts g cross join lateral (
      select count(*) as uses,max(a.claimed_at) as last_claim,
        count(*) filter(where a.claimed_at<=g.created_at+interval '720 hours') as d30
      from public.pro_gift_claims a where a.gift_id=g.id
    ) n
  ), supply as (
    select coalesce(source,'all') as source,coalesce(mode,'all') as mode,coalesce(term,'all') as term,
      count(*) as issued,
      count(*) filter(where uses>0) as used,
      count(*) filter(where mode='shared' and uses>=max_uses) as full_links,
      percentile_cont(0.5) within group(order by extract(epoch from (last_claim-created_at))/3600)
        filter(where mode='shared' and uses>=max_uses) as hours_to_full,
      sum(max_uses) filter(where mature and max_uses is not null) as slots30,
      sum(d30) filter(where mature and max_uses is not null) as used30,
      sum(d30) filter(where mature and max_uses is null) as unlimited30
    from links group by grouping sets((),(source,mode,term))
  ), outcomes as (
    -- An orphaned claim is distinct from the grand total, even if every gift was deleted.
    select case when grouping(g.source)=1 then 'all' else coalesce(g.source,'deleted') end as source,
      case when grouping(g.mode)=1 then 'all' else coalesce(g.mode,'unknown') end as mode,
      case when grouping(g.term)=1 then 'all' else coalesce(g.term,'unknown') end as term,
      count(*) as activations,count(distinct user_id) as recipients,
      count(*) filter(where rewarded) as rewards,
      count(*) filter(where referral) as friends,count(distinct sender) as senders,
      count(*) filter(where eligible and claimed_at+interval '720 hours'<=now()) as base30,
      count(*) filter(where eligible and claimed_at+interval '720 hours'<=now()
        and first_paid<=claimed_at+interval '720 hours') as paid30,
      count(*) filter(where eligible and trial_until+interval '336 hours'<=now()) as base14,
      count(*) filter(where eligible and trial_until+interval '336 hours'<=now()
        and first_paid<=trial_until+interval '336 hours') as paid14
    from units left join gifts g on g.id=gift_id group by grouping sets((),(g.source,g.mode,g.term))
  ), combined as (
    select * from supply full join outcomes using(source,mode,term)
  )
  select jsonb_build_object('day',d,'rows',(select jsonb_agg(to_jsonb(c)) from combined c),
    'checks',(select jsonb_object_agg(outcome,n) from
      (select outcome,sum(n) as n from public.gift_checks group by outcome) z))
  into snapshot;
  return snapshot;
end $$;
revoke all on function public.gift_snapshot(uuid) from public,anon,authenticated;
grant execute on function public.gift_snapshot(uuid) to service_role;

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

  -- Keep pending friend invitations valid. Only transient X attribution expires.
  delete from public.gift_x_visits where opened_at < now() - interval '7 days';
end $$;
revoke all on function public.run_retention_cleanup() from public, anon, authenticated;

-- Preserve the existing job identity, schedule, URL and ticket authentication.
do $$
begin
  if exists (select 1 from pg_extension where extname='pg_cron')
     and exists (select 1 from pg_extension where extname='pg_net') then
    perform cron.schedule(
      'fixnote-metrics-digest',
      '0 6 * * *',
      $cron$select net.http_post(
        url := 'https://nsteehqbmljuczxgkvae.supabase.co/functions/v1/metrics-digest',
        headers := jsonb_build_object('x-cron-ticket', public.mint_cron_ticket('metrics-digest')::text),
        timeout_milliseconds := 25000
      )$cron$
    );
  end if;
end $$;
