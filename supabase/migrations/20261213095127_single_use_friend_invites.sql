-- Restrict only friend gifts. Campaign and manual links keep their own limits.
alter table public.pro_gifts
  drop constraint pro_gifts_inviter_id_months_key,
  drop constraint pro_gifts_check1;
update public.pro_gifts set max_uses=1 where inviter_id is not null;
alter table public.pro_gifts add constraint single_use_friend_invite
  check (inviter_id is null or (months in (1,3) and max_uses is not distinct from 1 and recipient_email is null));
create index pro_gift_inviter_created on public.pro_gifts(inviter_id,created_at)
  where inviter_id is not null;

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
  select case when prepaid_until > now() or (provider is not null and status in ('active','canceled')
        and coalesce(current_period_end,'infinity') > now()) then 3
    when status='trialing' and trial_ends_at > now() and exists (
      select from public.pro_gift_claims where user_id=u and trial_until=trial_ends_at
    ) then 1 end into term from public.subscriptions where user_id=u;
  if term is null then return null; end if;
  insert into public.pro_invite_prompts(owner_id) values (u) on conflict do nothing;
  select * into prompt from public.pro_invite_prompts where owner_id=u for update;
  select greatest(0,10-count(*)) into remaining from public.pro_gift_claims where sender=u;
  -- Mint only on explicit copy/share. Reading the badge must not allocate a link.
  if p_action='issue' and remaining>0 then
    if (select count(*) from public.pro_gifts where inviter_id=u and created_at > now()-interval '1 minute')>=60 then
      raise exception 'invite_rate_limit';
    end if;
    insert into public.pro_gifts(inviter_id,max_uses,months) values (u,1,term)
      returning * into g;
  end if;
  if p_action = 'dismiss' and prompt.dismissals < 2 and
      (prompt.dismissed_at is null or prompt.dismissed_at <= now()-interval '7 days') then
    update public.pro_invite_prompts set dismissals=dismissals+1,dismissed_at=now()
      where owner_id=u returning * into prompt;
  elsif p_action = 'share' and prompt.shared_at is null then
    update public.pro_invite_prompts set shared_at=now() where owner_id=u returning * into prompt;
  end if;
  return jsonb_build_object('months',term,'single_use_link',g.link,'remaining',remaining,
    'show',remaining=10 and prompt.shared_at is null and prompt.dismissals < 2 and
      (prompt.dismissed_at is null or prompt.dismissed_at <= now()-interval '7 days'));
end $$;
