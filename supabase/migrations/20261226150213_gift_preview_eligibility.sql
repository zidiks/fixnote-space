-- Keep the existing grant rules, one-use checks and claim locks. Return the same
-- subscription restriction before offering an ineligible account a claim button.
create or replace function public.pro_gift_core(p_id uuid, p_claim boolean default false,p_account uuid default null) returns jsonb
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
  if g.inviter_id is not null and p_claim then
    perform 1 from public.pro_invite_prompts where owner_id=g.inviter_id for update;
    if not found then return jsonb_build_object('state','unavailable'); end if;
  end if;
  if g.revoked or g.expires_at <= clock_timestamp() then
    return jsonb_build_object('state','unavailable');
  end if;
  if (g.max_uses is not null and (select count(*) from public.pro_gift_claims where gift_id=p_id)>=g.max_uses)
      or (g.inviter_id is not null and (select count(*) from public.pro_gift_claims where sender=g.inviter_id)>=10)
    then return jsonb_build_object('state','unavailable','reason','exhausted'); end if;
  select lower(btrim(email)) into mail from auth.users where id=u and email_confirmed_at is not null;
  if u is not null and (mail is null or public.is_disposable_email(mail)
      or lower(btrim(g.recipient_email)) <> mail or g.inviter_id=u)
    then return jsonb_build_object('state','wrong'); end if;
  if g.inviter_id is not null and exists(select from public.pro_gift_claims where user_id=u and referral)
    then return jsonb_build_object('state','used'); end if;
  -- A preview never locks the account or consumes a gift. Recheck under
  -- the original subscription lock at claim time, even after a ready preview.
  if p_claim then
    select * into s from public.subscriptions where user_id=u for update;
  elsif u is not null then
    select * into s from public.subscriptions where user_id=u;
  end if;
  if u is not null and (public.suby_renews(u) or s.prepaid_until > now() or
    (s.status in ('active','past_due','canceled') and coalesce(s.current_period_end,'infinity') > now()))
    then return jsonb_build_object('state','paid'); end if;
  if p_claim is not true then
    if g.recipient_email is not null and mail is null then
      return jsonb_build_object('state','login','months',g.months,'expires_at',g.expires_at);
    end if;
    return jsonb_build_object('state','ready','months',g.months,'days',g.days,'message',g.message,
      'signature',g.signature,'friend',g.inviter_id is not null,'expires_at',g.expires_at);
  end if;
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
revoke all on function public.pro_gift_core(uuid,boolean,uuid) from public,anon,authenticated;
