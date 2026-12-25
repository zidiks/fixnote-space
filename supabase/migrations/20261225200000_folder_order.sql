-- Account-wide personal sidebar folder ordering.
--
-- Composite PK (user_id, folder_key) lets every user keep their own sidebar ordering for both
-- personal folders and shared folders/subfolders (including view-only shared folders), synced
-- across all of that user's devices without affecting any other collaborator.
-- Stores only opaque UUIDs and numeric sort ranks (no folder names or user content).
-- Never added to supabase_realtime: writes touch public.sync_pulses for the owner so their other
-- open devices pull immediately with minimal egress.

create table public.folder_order (
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  folder_key        uuid not null,
  sort              double precision not null default 0,
  updated_at        bigint not null,
  version           integer not null default 1,
  seq               bigint not null default nextval('public.sync_seq'),
  server_updated_at timestamptz not null default now(),
  primary key (user_id, folder_key)
);
create index folder_order_user_seq on public.folder_order (user_id, seq);

alter table public.folder_order enable row level security;
create policy "no oauth clients" on public.folder_order
  as restrictive for all to authenticated
  using (not public.is_oauth_client()) with check (not public.is_oauth_client());
create policy "folder_order: read own" on public.folder_order
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.folder_order from anon;
revoke insert, update, delete, truncate on public.folder_order from authenticated;

create or replace function public.push_folder_order(p_row jsonb, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid       uuid := auth.uid();
  v_key     uuid := (p_row ->> 'folder_key')::uuid;
  cur       public.folder_order;
  res       public.folder_order;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform public.require_pro(uid);

  select * into cur
    from public.folder_order
   where user_id = uid and folder_key = v_key
   for update;

  if not found then
    insert into public.folder_order
      (user_id, folder_key, sort, updated_at, version)
    values
      (uid, v_key, coalesce((p_row ->> 'sort')::double precision, 0),
       (p_row ->> 'updated_at')::bigint,
       p_base_version + 1)
    returning * into res;

    insert into public.sync_pulses (user_id, at) values (uid, now())
    on conflict (user_id) do update set at = excluded.at;

    return jsonb_build_object('ok', true, 'version', res.version, 'seq', res.seq);
  end if;

  if cur.version <> p_base_version then
    return jsonb_build_object('ok', false, 'current', to_jsonb(cur) - 'user_id');
  end if;

  update public.folder_order set
    sort              = coalesce((p_row ->> 'sort')::double precision, 0),
    updated_at        = (p_row ->> 'updated_at')::bigint,
    version           = cur.version + 1,
    seq               = nextval('public.sync_seq'),
    server_updated_at = now()
  where user_id = uid and folder_key = v_key
  returning * into res;

  insert into public.sync_pulses (user_id, at) values (uid, now())
  on conflict (user_id) do update set at = excluded.at;

  return jsonb_build_object('ok', true, 'version', res.version, 'seq', res.seq);
end $$;

revoke all on function public.push_folder_order(jsonb, integer) from public, anon;
grant execute on function public.push_folder_order(jsonb, integer) to authenticated;
