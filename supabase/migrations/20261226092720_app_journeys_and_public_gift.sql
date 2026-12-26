-- One opaque alias per consenting signed-in account in each fixed 90-day UTC window.
-- No caller-supplied identity. Only the authenticated app can request its own alias.
create table public.app_metric_aliases (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  period integer not null,
  alias uuid not null unique default gen_random_uuid()
);
alter table public.app_metric_aliases enable row level security;
revoke all on public.app_metric_aliases from public, anon, authenticated;

create function public.app_metrics_link()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  bucket integer := floor(extract(epoch from statement_timestamp()) / 7776000)::integer;
  code uuid;
begin
  if owner is null or public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select a.alias into code from public.app_metric_aliases a
    where a.owner_id=owner and a.period=bucket;
  if code is null then
    insert into public.app_metric_aliases as a (owner_id, period)
    values (owner, bucket)
    on conflict (owner_id) do update
      set alias=case when a.period=excluded.period then a.alias else excluded.alias end,
          period=excluded.period
      where a.period <= excluded.period
    returning alias into code;
  end if;
  return jsonb_build_object('period',bucket,'alias',code);
end $$;
revoke all on function public.app_metrics_link() from public, anon, authenticated;
grant execute on function public.app_metrics_link() to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('fixnote-usage-expiry','0 0 * * *',
      $cleanup$delete from public.app_metric_aliases where period < floor(extract(epoch from now()) / 7776000)::integer$cleanup$);
  end if;
end $$;

-- Give the direct, untagged preview the same campaign marker as pro_gift_x,
-- keeping personal invitations, claim handling, counters and OAuth guard unchanged.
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
  if not p_claim and result->>'state'='ready' and exists (
    select 1 from public.pro_gifts g join public.pro_gift_campaigns c using (campaign)
    where g.id=p_id and c.kind in ('shared','unlimited')
      and g.recipient_email is null and g.inviter_id is null
  ) then
    result := result || '{"public_campaign":true}'::jsonb;
  end if;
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
