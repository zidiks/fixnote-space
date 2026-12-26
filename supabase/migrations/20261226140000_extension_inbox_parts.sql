-- The clipper stages sealed binary chunks independently of the small inbox manifest.
-- Only committing that manifest wakes clients. Never publish this table to Realtime.
create table public.inbox_parts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  item_id uuid references public.inbox_items(id) on delete cascade,
  sealed text not null check (octet_length(sealed) between 1 and 1500000),
  created_at timestamptz not null default now()
);
-- Ciphertext is incompressible. TOAST keeps the data out of the quota and claim scans.
alter table public.inbox_parts alter column sealed set storage external;
create index inbox_parts_user on public.inbox_parts(user_id);
create index inbox_parts_item on public.inbox_parts(item_id) where item_id is not null;
create index inbox_parts_expiry on public.inbox_parts(created_at) where item_id is null;

alter table public.inbox_parts enable row level security;
revoke all on public.inbox_parts from public, anon, authenticated, service_role;
grant select(id, item_id, sealed) on public.inbox_parts to authenticated;
create policy "inbox_parts: read own committed" on public.inbox_parts
  for select to authenticated using (user_id = (select auth.uid()) and item_id is not null);
create policy "no oauth clients" on public.inbox_parts as restrictive for all to authenticated
  using (not (select public.is_oauth_client())) with check (not (select public.is_oauth_client()));

-- Only the extension function may write, after resolving its browser token to p_user.
-- Serialize the quota check and insert even when several tabs upload concurrently.
create function public.stage_extension_part(p_user uuid, p_sealed text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  part uuid;
begin
  perform public.require_pro(p_user);
  perform pg_advisory_xact_lock(741933, hashtext(p_user::text));
  -- Also reap on upload for installations without pg_cron.
  delete from public.inbox_parts where user_id = p_user and item_id is null
    and created_at < now() - interval '1 hour';
  -- Bound the entire pending inbox (including committed clips awaiting import).
  if (select count(*) >= 512 or coalesce(sum(octet_length(sealed)), 0) + octet_length(p_sealed) > 268435456
      from public.inbox_parts where user_id = p_user) then
    return null;
  end if;
  insert into public.inbox_parts(user_id, sealed) values (p_user, p_sealed) returning id into part;
  return part;
end $$;
revoke all on function public.stage_extension_part(uuid, text) from public, anon, authenticated;
grant execute on function public.stage_extension_part(uuid, text) to service_role;

-- The inbox_items Pro check and sync pulse run in this same transaction. An invalid
-- set rolls everything back, including successful claims of other chunks in the set.
create function public.save_extension_clip(p_user uuid, p_sealed text, p_parts uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  item uuid;
  claimed integer;
  bytes bigint;
begin
  if coalesce(cardinality(p_parts), 0) not between 1 and 96
     or coalesce(octet_length(p_sealed), 0) not between 1 and 1500000 then
    raise exception 'bad-item' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(741933, hashtext(p_user::text));
  insert into public.inbox_items(user_id, channel, sealed)
    values (p_user, 'extension', p_sealed) returning id into item;
  with attached as (
    update public.inbox_parts set item_id = item
      where id = any(p_parts) and user_id = p_user and item_id is null
        and created_at >= now() - interval '1 hour'
      returning octet_length(sealed) as size
  )
  select count(*), sum(size) into claimed, bytes from attached;
  -- 40 MiB of files plus sealing and base64url. The count also catches duplicate IDs.
  if claimed <> cardinality(p_parts) or bytes > 57000000 then
    raise exception 'bad-parts' using errcode = '22023';
  end if;
end $$;
revoke all on function public.save_extension_clip(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.save_extension_clip(uuid, text, uuid[]) to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('fixnote-extension-part-expiry', '*/15 * * * *',
      $cleanup$delete from public.inbox_parts where item_id is null and created_at < now() - interval '1 hour'$cleanup$);
  end if;
end $$;
