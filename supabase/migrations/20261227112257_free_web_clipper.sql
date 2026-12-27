-- One Free destination per account. A fresh confirmation selects the receiving
-- app session, including for undelivered clips. Token refresh keeps session_id.
-- No session identifiers are sent to the browser extension.
create table public.extension_receivers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id uuid not null
);
alter table public.extension_receivers enable row level security;
revoke all on public.extension_receivers from public, anon, authenticated, service_role;
grant select (user_id) on public.extension_receivers to authenticated;
create policy "only the selected app" on public.extension_receivers
  for select to authenticated using (
    user_id = (select auth.uid())
    and session_id::text = (select auth.jwt() ->> 'session_id')
    and not (select public.is_oauth_client())
  );

-- The existing answer_extension_request RPC authenticates the user, checks
-- the keys, expiry and pending state. Denials and failed approvals cannot switch apps.
create function public.remember_extension_receiver()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  sid uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid;
begin
  if new.user_id = auth.uid() and sid is not null then
    insert into public.extension_receivers(user_id, session_id)
      values (new.user_id, sid)
    on conflict (user_id) do update set session_id = excluded.session_id;
  end if;
  return null;
end $$;
revoke all on function public.remember_extension_receiver() from public, anon, authenticated;
create trigger extension_receiver_approved after update of status on public.extension_requests
  for each row when (old.status = 'pending' and new.status = 'approved')
  execute function public.remember_extension_receiver();

alter table public.inbox_items add column free_clip boolean not null default false;
alter table public.inbox_items add constraint free_clip_channel
  check (not free_clip or channel = 'extension');
-- Also restrict DELETE, so a second device cannot acknowledge someone else's delivery.
-- Normal Pro messages keep their existing owner, OAuth and sync rules.
create policy "Free clip delivery" on public.inbox_items as restrictive
  for all to authenticated using (
    not free_clip or exists (
      select 1 from public.extension_receivers where user_id = (select auth.uid())
    )
  );

-- Only the service can insert. The ordinary inbox path (including both bots)
-- and the separate media upload RPC keep their original Pro requirements.
create function public.check_clip_delivery()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not new.free_clip or new.channel <> 'extension' then
    perform public.require_pro(new.user_id);
    return new;
  end if;
  perform pg_advisory_xact_lock(741934, hashtext(new.user_id::text));
  if not exists (
    select 1 from public.extension_receivers r
    join auth.sessions s on s.id = r.session_id and s.user_id = r.user_id
    where r.user_id = new.user_id
  ) then
    raise exception 'Reconfirm the browser in Fixnote' using errcode = 'FC001';
  end if;
  -- Bound the pending queue, not the number of clips a user may keep locally.
  if octet_length(new.sealed) > 1500000 or exists (
    select 1 from public.inbox_items where user_id = new.user_id and free_clip
    having count(*) >= 100 or coalesce(sum(octet_length(sealed)),0) + octet_length(new.sealed) > 16777216
  ) then
    raise exception 'Open Fixnote to import pending clips' using errcode = 'FC002';
  end if;
  return new;
end $$;
revoke all on function public.check_clip_delivery() from public, anon, authenticated;
drop trigger inbox_items_pro on public.inbox_items;
create trigger inbox_items_pro before insert on public.inbox_items
  for each row execute function public.check_clip_delivery();
