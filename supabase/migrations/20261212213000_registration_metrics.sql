-- One completed signup per account at first key publication. Replace the three existing
-- reporting RPCs together. CREATE OR REPLACE preserves service_role execute grants.
create index if not exists user_keys_created_idx on public.user_keys (created_at);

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

-- Signups by week (Monday, Minsk) for the last `p_weeks` full weeks before `p_day`'s week:
-- the funnel, activation in each account's first 7 days, and the share active in each later week.
create or replace function public.metrics_cohorts(p_day date, p_weeks integer default 6)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with weeks as (
    select (date_trunc('week', p_day::timestamp)::date - 7 * g) as w
      from generate_series(1, p_weeks) g
  ),
  people as (
    select u.user_id as id,
           u.created_at,
           date_trunc('week', (u.created_at at time zone 'Europe/Minsk'))::date as w,
           (u.created_at at time zone 'Europe/Minsk')::date as d0
      from public.user_keys u
  ),
  per as (
    select p.w,
           p.id,
           exists (select 1 from public.plan_events e where e.user_id = p.id and e.kind = 'trial')
             as trial,
           exists (select 1 from public.plan_events e
                    where e.user_id = p.id and e.kind in ('paid', 'renewed')) as paid,
           exists (select 1 from public.plan_events e where e.user_id = p.id and e.kind = 'renewed')
             as renewed,
           exists (select 1 from public.plan_events e where e.user_id = p.id and e.kind = 'canceled')
             as canceled,
           (select count(*) from public.notes n
             where n.user_id = p.id
               and n.created_at < (extract(epoch from p.created_at + interval '7 days') * 1000)::bigint)
             >= 5 as notes5,
           (select count(*) from auth.sessions s
             where s.user_id = p.id and s.created_at < p.created_at + interval '7 days') >= 2
             as devices2,
           exists (select 1 from public.ai_usage a
                    where a.user_id = p.id and a.day < (p.created_at + interval '7 days')::date)
             as ai,
           exists (select 1 from public.capture_links c
                    where c.user_id = p.id and c.created_at < p.created_at + interval '7 days')
             as capture,
           array(select distinct ((d.day - p.w) / 7) from public.account_days d
                  where d.user_id = p.id and d.day >= p.w + 7 and d.day < p_day) as later_weeks
      from people p
     where p.w in (select w from weeks)
  )
  select coalesce(jsonb_agg(r order by r->>'week' desc), '[]')
    from (
      select jsonb_build_object(
        'week', w.w,
        'signups', count(per.id),
        'trial', count(*) filter (where per.trial),
        'paid', count(*) filter (where per.paid),
        'renewed', count(*) filter (where per.renewed),
        'canceled', count(*) filter (where per.canceled),
        'notes5', count(*) filter (where per.notes5),
        'devices2', count(*) filter (where per.devices2),
        'ai', count(*) filter (where per.ai),
        'capture', count(*) filter (where per.capture),
        -- Active in week 1, 2, ... after the signup week (only weeks that are over).
        'retention', (select coalesce(jsonb_agg(n order by k), '[]')
                        from (select k, count(*) filter (where k = any (per2.later_weeks)) as n
                                from generate_series(1, ((date_trunc('week', p_day::timestamp)::date - w.w) / 7) - 1) k
                                cross join per per2
                               where per2.w = w.w
                               group by k) r)
      ) as r
        from weeks w
        left join per on per.w = w.w
       group by w.w
    ) x
$$;
revoke execute on function public.metrics_cohorts(date, integer) from anon, authenticated, public;

-- Daily time series for the Telegram metrics-digest trend chart (last N Minsk days up to p_day).
-- Counts only: no note content, no emails, no names.

create or replace function public.metrics_series(p_day date, p_days integer default 14)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with days as (
    select g::date as d
      from generate_series(
             p_day - greatest(least(p_days, 60), 1) + 1,
             p_day,
             interval '1 day'
           ) g
  ),
  bounds as (
    select (min(d)::timestamp at time zone 'Europe/Minsk') as t0,
           ((max(d) + 1)::timestamp at time zone 'Europe/Minsk') as t1,
           min(d) as d0,
           max(d) as d1
      from days
  ),
  signups_by_day as (
    select (u.created_at at time zone 'Europe/Minsk')::date as d,
           count(*) as n
      from public.user_keys u, bounds b
     where u.created_at >= b.t0 and u.created_at < b.t1
     group by 1
  ),
  active_by_day as (
    select a.day as d,
           count(*) as n
      from public.account_days a, bounds b
     where a.day >= b.d0 and a.day <= b.d1
     group by 1
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'day', days.d,
        'signups', coalesce(s.n, 0),
        'active_day', coalesce(a.n, 0)
      )
      order by days.d asc
    ),
    '[]'
  )
    from days
    left join signups_by_day s on s.d = days.d
    left join active_by_day a on a.d = days.d
$$;

revoke execute on function public.metrics_series(date, integer) from anon, authenticated, public;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.metrics_series(date, integer) to service_role;
  end if;
end $$;
