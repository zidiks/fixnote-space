-- Table Editor is the issuer. The random id is a bearer secret, kept in the URL fragment.
create table public.pro_gifts (
  id uuid primary key default gen_random_uuid(),
  link text generated always as ('https://app.fixnote.space/#gift=' || id::text) stored,
  months integer not null default 3 check (months in (1,3,6,12)),
  max_uses integer default 1 check (max_uses > 0),
  recipient_email text check (btrim(recipient_email) <> ''),
  message text check (length(message) <= 280),
  signature text check (length(signature) <= 60),
  expires_at timestamptz,
  revoked boolean not null default false,
  inviter_id uuid references auth.users on delete cascade,
  unique(inviter_id,months),
  created_at timestamptz not null default now(),
  check (recipient_email is null or max_uses is not distinct from 1),
  check (inviter_id is null or (months in (1,3) and max_uses is not distinct from 10 and recipient_email is null))
);
create table public.pro_gift_claims (
  id bigint generated always as identity primary key,
  gift_id uuid not null references public.pro_gifts on delete cascade,
  user_id uuid references auth.users on delete set null,
  referral boolean not null,
  sender uuid references auth.users on delete set null,
  claimed_at timestamptz not null default now(),
  trial_until timestamptz not null,
  unique (gift_id,user_id)
);
create index pro_claim_sender on public.pro_gift_claims(sender);
create unique index one_friend_gift on public.pro_gift_claims(user_id) where referral;
alter table public.pro_gifts enable row level security;
alter table public.pro_gift_claims enable row level security;
revoke all on public.pro_gifts, public.pro_gift_claims from public, anon, authenticated;

-- Separate links keep the promised term after upgrading. Both draw on one quota.
create table public.pro_invite_prompts (
  owner_id uuid primary key references auth.users on delete cascade,
  dismissed_at timestamptz,
  dismissals integer not null default 0 check (dismissals between 0 and 2),
  shared_at timestamptz
);
alter table public.pro_invite_prompts enable row level security;
revoke all on public.pro_invite_prompts from public, anon, authenticated;

create function public.my_pro_invite(p_action text default 'read') returns jsonb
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
  insert into public.pro_gifts(inviter_id,max_uses,months) values (u,10,term)
    on conflict (inviter_id,months) do nothing;
  select * into g from public.pro_gifts where inviter_id = u and months=term;
  if g.revoked or g.expires_at <= now() then return null; end if;
  select 10 - count(*) into remaining from public.pro_gift_claims where sender=u;
  if p_action = 'dismiss' and prompt.dismissals < 2 and
      (prompt.dismissed_at is null or prompt.dismissed_at <= now()-interval '7 days') then
    update public.pro_invite_prompts set dismissals=dismissals+1,dismissed_at=now()
      where owner_id=u returning * into prompt;
  elsif p_action = 'share' and prompt.shared_at is null then
    update public.pro_invite_prompts set shared_at=now() where owner_id=u returning * into prompt;
  end if;
  return jsonb_build_object('months',term,'link',g.link,'remaining',remaining,
    'show',remaining=10 and prompt.shared_at is null and prompt.dismissals < 2 and
      (prompt.dismissed_at is null or prompt.dismissed_at <= now()-interval '7 days'));
end $$;

-- Preview never consumes a place. A personal letter is only visible to the verified recipient.
create function public.pro_gift(p_id uuid, p_claim boolean default false,p_account uuid default null) returns jsonb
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
      return jsonb_build_object('state','login','months',g.months);
    end if;
    return jsonb_build_object('state','ready','months',g.months,'message',g.message,
      'signature',g.signature,'friend',g.inviter_id is not null);
  end if;
  select * into s from public.subscriptions where user_id=u for update;
  if public.suby_renews(u) or s.prepaid_until > now() or
    (s.status in ('active','past_due','canceled') and coalesce(s.current_period_end,'infinity') > now())
    then return jsonb_build_object('state','paid'); end if;
  finish := greatest(now(),case when s.status='trialing' then s.trial_ends_at end)
            + make_interval(months => g.months);
  if s.user_id is null then
    insert into public.subscriptions(user_id,status,trial_ends_at) values(u,'trialing',finish);
  else
    update public.subscriptions set status='trialing',trial_ends_at=finish,updated_at=now() where user_id=u;
  end if;
  insert into public.pro_gift_claims(gift_id,user_id,referral,sender,trial_until)
    values(p_id,u,g.inviter_id is not null,g.inviter_id,finish);
  return jsonb_build_object('state','success','until',finish);
end $$;
revoke all on function public.my_pro_invite(text), public.pro_gift(uuid,boolean,uuid) from public, anon, authenticated;
grant execute on function public.my_pro_invite(text) to authenticated;
grant execute on function public.pro_gift(uuid,boolean,uuid) to anon, authenticated;
