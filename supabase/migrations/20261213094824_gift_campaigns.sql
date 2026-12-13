-- A single Table Editor insert issues a batch atomically. No mail or network calls.
create table public.pro_gift_campaigns (
  campaign text primary key check (campaign ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  kind text not null default 'personal' check (kind in ('personal','codes','shared','unlimited')),
  months integer not null default 3 check (months in (1,3,6,12)),
  recipients text check (length(recipients) <= 260000),
  quantity integer,
  expires_at timestamptz,
  message text check (length(message)<=280),
  signature text check (length(signature)<=60),
  locale text not null default 'ru' check (locale in ('ru','en','es')),
  revoked boolean not null default false,
  created_at timestamptz not null default now(),
  check (case kind
    when 'codes' then quantity is not null and quantity between 1 and 1000
    when 'shared' then quantity is not null and quantity > 0
    else quantity is null end),
  check (kind='personal' or recipients is null)
);
alter table public.pro_gift_campaigns enable row level security;
revoke all on public.pro_gift_campaigns from public, anon, authenticated;
alter table public.pro_gifts add column campaign text references public.pro_gift_campaigns,
  add constraint campaign_not_referral check (campaign is null or inviter_id is null);
create unique index pro_gifts_campaign_recipient on public.pro_gifts(campaign,recipient_email)
  where campaign is not null;

create function public.issue_pro_gift_campaign() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  emails text[];
begin
  if new.revoked or new.expires_at <= now() then
    raise exception 'Campaign must start active';
  end if;
  if new.kind='personal' then
    select array_agg(distinct lower(btrim(addr))) into emails
    from regexp_split_to_table(new.recipients, E'[,;\r\n]+') addr
    where btrim(addr)<>'';
    if coalesce(cardinality(emails),0) not between 1 and 1000 then
      raise exception 'Enter 1 to 1000 recipient emails';
    end if;
    if exists (select from unnest(emails) addr where length(addr)>254
      or addr !~ '^[a-z0-9_][a-z0-9._%+-]*@[a-z0-9-]+([.][a-z0-9-]+)+$'
      or addr like '%..%' or addr like '%.@%' or public.is_disposable_email(addr)) then
      raise exception 'Invalid or disposable recipient address. Nothing issued.';
    end if;
  end if;

  insert into public.pro_gifts(campaign,months,recipient_email,max_uses,expires_at,message,signature)
  select new.campaign,new.months,emails[i],
    case new.kind when 'shared' then new.quantity when 'unlimited' then null else 1 end,
    new.expires_at,nullif(btrim(new.message),''),nullif(btrim(new.signature),'')
  from generate_series(1,case new.kind when 'personal' then cardinality(emails)
                                      when 'codes' then new.quantity else 1 end) i;
  -- Keep only the normalized recipient on each gift.
  if new.kind='personal' then
    update public.pro_gift_campaigns set recipients=null where campaign=new.campaign;
  end if;
  return null;
end $$;

create function public.update_pro_gift_campaign() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if (to_jsonb(new)-'recipients'-'revoked') is distinct from (to_jsonb(old)-'recipients'-'revoked')
     or new.recipients is not null or (old.revoked and not new.revoked) then
    raise exception 'Issued campaigns are immutable. Revoke and issue a new campaign.';
  end if;
  if new.revoked and not old.revoked then
    update public.pro_gifts set revoked=true where campaign=old.campaign and not revoked;
  end if;
  return new;
end $$;
revoke all on function public.issue_pro_gift_campaign(),public.update_pro_gift_campaign()
  from public,anon,authenticated;
create trigger issue_gifts after insert on public.pro_gift_campaigns
  for each row execute function public.issue_pro_gift_campaign();
create trigger update_gifts before update on public.pro_gift_campaigns
  for each row execute function public.update_pro_gift_campaign();

-- Table Editor / SQL Editor only. Never return addresses or invite links to the app.
create view public.pro_gift_campaign_status with (security_invoker=true) as
select c.campaign,c.kind,g.id,g.recipient_email,g.months,g.max_uses,
  n.claims,g.max_uses-n.claims as remaining,g.expires_at,
  case when c.revoked or g.revoked then 'revoked'
       when g.expires_at<=now() then 'expired'
       when n.claims>=g.max_uses then 'exhausted'
       when g.recipient_email is not null and public.is_email_suppressed(
         encode(sha256(convert_to(g.recipient_email,'UTF8')),'hex')) then 'suppressed'
       else 'ready' end as status
from public.pro_gift_campaigns c join public.pro_gifts g using(campaign)
cross join lateral (select count(*) claims from public.pro_gift_claims where gift_id=g.id) n;

create view public.pro_gift_campaign_summary with (security_invoker=true) as
select campaign,kind,months,count(*) as links,sum(claims)::bigint as activations,
  count(*) filter (where status='ready') as ready_links,
  case when kind='unlimited' and bool_or(status='ready') then null
       else coalesce(sum(remaining) filter (where status='ready'),0)::bigint end as available_uses,
  count(*) filter (where status='suppressed') as suppressed_links
from public.pro_gift_campaign_status group by campaign,kind,months;
revoke all on public.pro_gift_campaign_summary from public,anon,authenticated;

-- Plain text for mail merge. Only export usable links and never include the private letter.
create view public.pro_gift_mail_merge with (security_invoker=true) as
select s.campaign,s.recipient_email as email,g.link,s.months,s.expires_at,
  copy.subject,concat_ws(E'\n\n',copy.subject,copy.instructions,g.link,
    case when s.expires_at is not null then copy.deadline || to_char(s.expires_at at time zone 'UTC','YYYY-MM-DD HH24:MI UTC') end
  ) as body
from public.pro_gift_campaign_status s
join public.pro_gifts g on g.id=s.id
join public.pro_gift_campaigns c on c.campaign=s.campaign
cross join lateral (
  select case c.locale
    when 'ru' then 'Вам в подарок '||s.months||case s.months when 1 then ' месяц' when 3 then ' месяца' else ' месяцев' end||' Fixnote Pro'
    when 'es' then 'Te regalamos '||s.months||case s.months when 1 then ' mes' else ' meses' end||' de Fixnote Pro'
    else 'A gift for you — '||s.months||case s.months when 1 then ' month' else ' months' end||' of Fixnote Pro' end as subject,
    case c.locale
      when 'ru' then 'Откройте ссылку, войдите в Fixnote и примите подарок. Карта не нужна, автопродления нет.'
      when 'es' then 'Abre el enlace, inicia sesión en Fixnote y acepta el regalo. Sin tarjeta ni renovación automática.'
      else 'Open the link, sign in to Fixnote and accept your gift. No card or automatic renewal.' end as instructions,
    case c.locale when 'ru' then 'Примите до ' when 'es' then 'Acepta antes del ' else 'Accept before ' end as deadline
) copy where s.status='ready';
revoke all on public.pro_gift_campaign_status,public.pro_gift_mail_merge from public,anon,authenticated;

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
