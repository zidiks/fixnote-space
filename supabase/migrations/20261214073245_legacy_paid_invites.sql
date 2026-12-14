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
  if term is null then return null; end if;
  insert into public.pro_invite_prompts(owner_id) values (u) on conflict do nothing;
  -- v0.2.12 retries read after billing.overview(). Ask once per account.
  -- If Suby still cannot map the product, grant the paid minimum without
  -- writing a guessed plan. A verified year always wins on subsequent calls.
  if term=-1 then
    if found and p_action='read' then
      return jsonb_build_object('needs_plan',true);
    end if;
    term := 1;
  end if;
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
