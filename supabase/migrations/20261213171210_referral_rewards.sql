-- Only server-side billing and Table Editor can set these attributes.
alter table public.subscriptions
  add column founding_member boolean not null default false,
  add column suby_plan text check (suby_plan in ('month','year')),
  add column bonus_start timestamptz,
  add column bonus_until timestamptz;
alter table public.pro_gifts alter column months drop not null,
  add column days integer,
  add constraint gift_duration check (
    (days is null and months is not null) or
    (days is not distinct from 14 and months is null and inviter_id is not null)
  );

-- Separate ledger: a bonus never increases prepaid_until or generates a payment.
create table public.pro_referral_rewards (
  claim_id bigint primary key references public.pro_gift_claims(id),
  sender uuid not null references auth.users on delete cascade,
  awarded_at timestamptz not null default now()
);
create index referral_reward_year on public.pro_referral_rewards(sender,awarded_at);
alter table public.pro_referral_rewards enable row level security;
revoke all on public.pro_referral_rewards from public,anon,authenticated;

create function public.referral_months_this_year(u uuid) returns integer
language sql stable security definer set search_path='' as $$
  select count(*)::integer from public.pro_referral_rewards
   where sender=u and awarded_at >= (date_trunc('year',now() at time zone 'UTC') at time zone 'UTC')
$$;

-- The bonus follows all independently granted time. A renewal moves the unused
-- part forward; a cancellation does not rewrite the provider's paid period.
create function public.pro_base_end(s public.subscriptions) returns timestamptz
language sql stable set search_path='' as $$
  select greatest(now(),s.prepaid_until,
    case when s.status='trialing' then s.trial_ends_at else coalesce(s.current_period_end,'infinity') end)
$$;
create function public.move_pro_bonus() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  next_start timestamptz := public.pro_base_end(new);
begin
  if old.bonus_until>now() and next_start<>greatest(now(),old.bonus_start) then
    new.bonus_until:=next_start+(old.bonus_until-greatest(now(),old.bonus_start));
    new.bonus_start:=next_start;
  end if;
  return new;
end $$;
create trigger move_pro_bonus before update of prepaid_until,status,current_period_end,trial_ends_at
  on public.subscriptions for each row when (old.bonus_until is not null) execute function public.move_pro_bonus();

create function public.award_pro_referral() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  claim public.pro_gift_claims;
  s public.subscriptions;
  starts timestamptz;
begin
  select * into claim from public.pro_gift_claims
    where user_id=new.user_id and referral and claimed_at<=new.at;
  if claim.sender is null or claim.sender=new.user_id then return null; end if;
  if exists(select from public.plan_events where user_id=new.user_id
      and kind in ('paid','renewed') and id<>new.id) then return null; end if;
  -- Serialize all friends of the same sender before counting the annual allowance.
  select * into s from public.subscriptions where user_id=claim.sender for update;
  if not found or public.referral_months_this_year(claim.sender)>=3 then return null; end if;
  insert into public.pro_referral_rewards(claim_id,sender)
    values(claim.id,claim.sender) on conflict do nothing;
  if not found then return null; end if;
  starts:=public.pro_base_end(s);
  update public.subscriptions set
    bonus_start=case when bonus_until>now() then bonus_start else starts end,
    bonus_until=greatest(starts,bonus_until)+interval '1 month',updated_at=now()
    where user_id=claim.sender;
  return null;
end $$;
create trigger award_pro_referral after insert on public.plan_events
  for each row when (new.kind='paid') execute function public.award_pro_referral();
revoke all on function public.award_pro_referral(),public.move_pro_bonus(),
  public.pro_base_end(public.subscriptions),public.referral_months_this_year(uuid)
  from public,anon,authenticated;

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
           or (s.status in ('active', 'past_due', 'canceled')
               and coalesce(s.current_period_end, 'infinity') > now())
           or s.prepaid_until > now() or s.bonus_until > now())
    ) then 'pro'
    else 'free'
  end
$$;

create or replace function public.my_plan()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with c as (select * from public.plan_config),
  s as (select * from public.subscriptions where user_id = auth.uid()),
  used as (select public.storage_used(auth.uid()) as bytes),
  p as (select public.prepaid_now(auth.uid()) and not public.suby_renews(auth.uid()) as prepaid)
  select jsonb_build_object(
    'plan', public.plan_of(auth.uid()),
    'status', case
      when public.plan_of(auth.uid()) <> 'pro' then 'free'
      when (select bonus_start<=now() and bonus_until>now() from s) then 'bonus'
      when p.prepaid then 'prepaid'
      else (select status from s) end,
    -- Only for the "Beta" label.
    'beta', coalesce(c.beta_until > now(), false),
    'beta_until', c.beta_until,
    'trial_ends_at', (select trial_ends_at from s),
    'current_period_end', (select current_period_end from s),
    'bonus_until', (select bonus_until from s),
    'prepaid_until', (select prepaid_until from s),
    'canceled', coalesce((select status = 'canceled' from s), false) and not p.prepaid,
    'paid_before', public.had_subscription(auth.uid()),
    'trial_available', public.trial_available(auth.uid()),
    'files_delete_at', case when used.bytes > 0 then public.files_delete_at(auth.uid()) end,
    'ai', public.ai_status(auth.uid()),
    'storage', jsonb_build_object('used', used.bytes, 'limit', public.storage_limit(auth.uid())),
    -- What Pro did for the account, for the note at the end of the trial.
    'usage', jsonb_build_object(
      'notes', (select count(*) from public.notes where user_id = auth.uid() and deleted_at is null),
      'ai_answers', (select coalesce(sum(requests), 0) from public.ai_usage where user_id = auth.uid()),
      'files', used.bytes)
  )
  from c, used, p
$$;

create or replace function public.ai_status(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with c as (select * from public.plan_config),
  month as (select date_trunc('month', now() at time zone 'utc')::date as first),
  s as (select * from public.subscriptions where user_id = p_user)
  select jsonb_build_object(
    'used', coalesce((select sum(tokens) from public.ai_usage u, month
                       where u.user_id = p_user and u.day >= month.first), 0),
    'limit', case
      when public.plan_of(p_user) <> 'pro' then 0
      when (select status from s) = 'trialing' and not public.prepaid_now(p_user)
      and not coalesce((select bonus_start<=now() and bonus_until>now() from public.subscriptions where user_id=p_user),false)
        then c.ai_trial_tokens
      else c.ai_month_tokens end,
    'today', coalesce((select requests from public.ai_usage
                        where user_id = p_user and day = (now() at time zone 'utc')::date), 0),
    'day_limit', c.ai_day_requests,
    'resets_at', ((select first from month) + interval '1 month')::date
  )
  from c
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
      and not coalesce((select bonus_start<=now() and bonus_until>now() from public.subscriptions where user_id=p_user),false)
     and exists (select 1 from public.subscriptions s
                  where s.user_id = p_user and s.status = 'trialing' and s.provider is null)
      then c.trial_storage_bytes
    else c.storage_bytes end
  from public.plan_config c
$$;

create or replace function public.my_pro_invite(p_action text default 'read') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  g public.pro_gifts;
  remaining int;
  term int;
  prompt public.pro_invite_prompts;
begin
  if u is null or public.plan_of(u) <> 'pro' then return null; end if;
  -- term=0 denotes the two-week friend gift. Existing links keep their original term.
  select case
    when s.founding_member then 3
    when exists(select from public.card_orders o where o.user_id=u and o.status='paid'
      and o.plan='year' and o.period_start<=now() and o.period_end>now()) then 3
    when s.provider='suby' and s.status in ('active','canceled')
      and coalesce(s.current_period_end,'infinity')>now() and s.suby_plan='year' then 3
    when s.prepaid_until>now() or (s.provider='suby' and s.status in ('active','canceled')
      and coalesce(s.current_period_end,'infinity')>now() and
       s.suby_plan='month') then 1
    when s.provider='suby' and s.status in ('active','canceled') and s.suby_plan is null
      and coalesce(s.current_period_end,'infinity')>now()
      and exists(select from public.plan_events where user_id=u and kind='paid') then -1
    when (s.status='trialing' and s.trial_ends_at>now() and exists (
      select from public.pro_gift_claims where user_id=u and trial_until=s.trial_ends_at))
      or (s.bonus_start<=now() and s.bonus_until>now()) then 0
    end into term from public.subscriptions s where s.user_id=u;
  if term=-1 then return jsonb_build_object('needs_plan',true); end if;
  if term is null then return null; end if;
  insert into public.pro_invite_prompts(owner_id) values (u) on conflict do nothing;
  select * into prompt from public.pro_invite_prompts where owner_id=u for update;
  select greatest(0,10-count(*)) into remaining from public.pro_gift_claims where sender=u;
  -- Mint only on explicit copy/share. Reading the badge must not allocate a link.
  if p_action='issue' and remaining>0 then
    if (select count(*) from public.pro_gifts where inviter_id=u and created_at > now()-interval '1 minute')>=60 then
      raise exception 'invite_rate_limit';
    end if;
    insert into public.pro_gifts(inviter_id,max_uses,months,days) values (u,1,nullif(term,0),case when term=0 then 14 end)
      returning * into g;
  end if;
  if p_action = 'dismiss' and prompt.dismissals < 2 and
      (prompt.dismissed_at is null or prompt.dismissed_at <= now()-interval '7 days') then
    update public.pro_invite_prompts set dismissals=dismissals+1,dismissed_at=now()
      where owner_id=u returning * into prompt;
  elsif p_action = 'share' and prompt.shared_at is null then
    update public.pro_invite_prompts set shared_at=now() where owner_id=u returning * into prompt;
  end if;
  return jsonb_build_object('months',nullif(term,0),'days',case when term=0 then 14 end,
    'earned',public.referral_months_this_year(u),'single_use_link',g.link,'remaining',remaining,
    'show',remaining=10 and prompt.shared_at is null and prompt.dismissals < 2 and
      (prompt.dismissed_at is null or prompt.dismissed_at <= now()-interval '7 days'));
end $$;

create or replace function public.pro_gift(p_id uuid, p_claim boolean default false,p_account uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  g public.pro_gifts;
  u uuid := auth.uid();
  mail text;
  finish timestamptz;
  s public.subscriptions;
begin
  if p_claim is null then return jsonb_build_object('state','unavailable'); end if;
  if p_claim then
    if u is null or u is distinct from p_account then return jsonb_build_object('state','login'); end if;
    perform 1 from public.user_keys where user_id=u for update;
    if not found then return jsonb_build_object('state','login'); end if;
    select * into g from public.pro_gifts where id=p_id for update;
  else
    select * into g from public.pro_gifts where id=p_id;
  end if;
  if g.id is null then return jsonb_build_object('state','unavailable'); end if;
  if exists(select from public.pro_gift_claims where gift_id=p_id and user_id=u) then
    return jsonb_build_object('state','claimed');
  end if;
  -- Claims are serialized by the user_keys lock above, even for different codes.
  if g.campaign is not null and (
    exists(select from public.pro_gift_campaigns c where c.campaign=g.campaign and c.revoked)
    or exists(select from public.pro_gift_claims a join public.pro_gifts b on b.id=a.gift_id
              where a.user_id=u and b.campaign=g.campaign)
  ) then return jsonb_build_object('state','unavailable'); end if;
  if g.inviter_id is not null then
    if p_claim then
      perform 1 from public.pro_invite_prompts where owner_id=g.inviter_id for update;
      if not found then return jsonb_build_object('state','unavailable'); end if;
    end if;
    if (select count(*) from public.pro_gift_claims where sender=g.inviter_id) >= 10 then
      return jsonb_build_object('state','unavailable');
    end if;
  end if;
  if g.revoked or g.expires_at <= clock_timestamp() or
      (g.max_uses is not null and (select count(*) from public.pro_gift_claims where gift_id=p_id)>=g.max_uses)
    then return jsonb_build_object('state','unavailable'); end if;
  select lower(btrim(email)) into mail from auth.users where id=u and email_confirmed_at is not null;
  if u is not null and (mail is null or public.is_disposable_email(mail)
      or lower(btrim(g.recipient_email)) <> mail or g.inviter_id=u)
    then return jsonb_build_object('state','wrong'); end if;
  if g.inviter_id is not null and exists(select from public.pro_gift_claims where user_id=u and referral)
    then return jsonb_build_object('state','used'); end if;
  if p_claim is not true then
    if g.recipient_email is not null and mail is null then
      return jsonb_build_object('state','login','months',g.months,'expires_at',g.expires_at);
    end if;
    return jsonb_build_object('state','ready','months',g.months,'days',g.days,'message',g.message,
      'signature',g.signature,'friend',g.inviter_id is not null,'expires_at',g.expires_at);
  end if;
  select * into s from public.subscriptions where user_id=u for update;
  if public.suby_renews(u) or s.prepaid_until > now() or
    (s.status in ('active','past_due','canceled') and coalesce(s.current_period_end,'infinity') > now())
    then return jsonb_build_object('state','paid'); end if;
  finish := greatest(now(),case when s.status='trialing' then s.trial_ends_at end)
            + make_interval(months => coalesce(g.months,0),days => coalesce(g.days,0));
  if s.user_id is null then
    insert into public.subscriptions(user_id,status,trial_ends_at) values(u,'trialing',finish);
  else
    update public.subscriptions set status='trialing',trial_ends_at=finish,updated_at=now() where user_id=u;
  end if;
  insert into public.pro_gift_claims(gift_id,user_id,referral,sender,trial_until)
    values(p_id,u,g.inviter_id is not null,g.inviter_id,finish);
  return jsonb_build_object('state','success','until',finish);
end $$;
