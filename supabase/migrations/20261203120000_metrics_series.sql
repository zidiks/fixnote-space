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
      from auth.users u, bounds b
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
