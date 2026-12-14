-- Server-side counters. A preview is an RPC check, including rechecks after login.
create table public.gift_checks (
  day date not null,
  outcome text not null,
  n bigint not null default 1,
  primary key(day,outcome)
);
alter table public.gift_checks enable row level security;
revoke all on public.gift_checks from public,anon,authenticated;

-- Keep the existing contract and claim locks. Only the wrapper is exposed.
alter function public.pro_gift(uuid,boolean,uuid) rename to pro_gift_core;
revoke all on function public.pro_gift_core(uuid,boolean,uuid) from public,anon,authenticated;
create function public.pro_gift(p_id uuid,p_claim boolean default false,p_account uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb := public.pro_gift_core(p_id,p_claim,p_account);
  outcome_key text;
begin
  if p_claim is null then return result; end if;
  outcome_key := case
    when result->>'reason'='exhausted' then case when p_claim then 'lost' else 'exhausted' end
    when p_claim then case when result->>'state'='success' then 'accepted' else 'blocked' end
    when result->>'state' in ('ready','login') then 'available'
    when result->>'state'='claimed' then 'claimed'
    else 'unavailable' end;
  begin
    -- Drop contended samples instead of blocking delivery on telemetry.
    if pg_try_advisory_xact_lock(741932,hashtext(outcome_key)) then
      insert into public.gift_checks(day,outcome)
        values((now() at time zone 'Europe/Minsk')::date,outcome_key)
      on conflict(day,outcome) do update set n=public.gift_checks.n+1;
    end if;
  exception when others then
    raise warning 'gift counter unavailable';
  end;
  return result;
end $$;
revoke all on function public.pro_gift(uuid,boolean,uuid) from public;
grant execute on function public.pro_gift(uuid,boolean,uuid) to anon,authenticated;

-- A one-use ticket from pg_cron authorizes a snapshot. No client credentials.
create table public.gift_exports (
  day date primary key,
  ticket uuid unique default gen_random_uuid(),
  queued_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.gift_exports enable row level security;
revoke all on public.gift_exports from public,anon,authenticated;

create function public.gift_snapshot(p_ticket uuid) returns jsonb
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
      sum(max_uses) filter(where mature and mode<>'unlimited') as slots30,
      sum(d30) filter(where mature and mode<>'unlimited') as used30,
      sum(d30) filter(where mature and mode='unlimited') as unlimited30
    from links group by grouping sets((),(source,mode,term))
  ), outcomes as (
    select coalesce(g.source,'all') as source,coalesce(g.mode,'all') as mode,coalesce(g.term,'all') as term,
      count(*) as activations,count(distinct user_id) as recipients,
      count(*) filter(where rewarded) as rewards,
      count(*) filter(where referral) as friends,count(distinct sender) as senders,
      count(*) filter(where eligible and claimed_at+interval '720 hours'<=now()) as base30,
      count(*) filter(where eligible and claimed_at+interval '720 hours'<=now()
        and first_paid<=claimed_at+interval '720 hours') as paid30,
      count(*) filter(where eligible and trial_until+interval '336 hours'<=now()) as base14,
      count(*) filter(where eligible and trial_until+interval '336 hours'<=now()
        and first_paid<=trial_until+interval '336 hours') as paid14
    from units join gifts g on g.id=gift_id group by grouping sets((),(g.source,g.mode,g.term))
  ), combined as (
    select * from supply left join outcomes using(source,mode,term)
  )
  select jsonb_build_object('day',d,'rows',(select jsonb_agg(to_jsonb(c)) from combined c),
    'checks',(select jsonb_object_agg(outcome,n) from
      (select outcome,sum(n) as n from public.gift_checks group by outcome) z))
  into snapshot;
  return snapshot;
end $$;
revoke all on function public.gift_snapshot(uuid) from public,anon,authenticated;
grant execute on function public.gift_snapshot(uuid) to service_role;
grant select,update on public.gift_exports to service_role;
grant select on public.gift_checks,public.pro_gifts,public.pro_gift_claims,
  public.pro_gift_campaigns,public.pro_referral_rewards,public.plan_events to service_role;
