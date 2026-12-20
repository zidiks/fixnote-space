-- Account-wide E2EE sync for personal link folders and link-to-folder assignments.
--
-- Personal link folder names are sealed client-side with the account folder key (domain-separated
-- from sidebar folders). Assignments store only opaque UUIDs (note_id = personal note id or
-- shared_id for shared links, link_folder_id = null when unassigned back to Personal).
-- Never added to supabase_realtime: writes touch public.sync_pulses for the owner so their other
-- open devices pull immediately with minimal egress.

-- ── Personal link folders ────────────────────────────────────────────────────

create table public.link_folders (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name_sealed       text not null check (length(name_sealed) < 4096),
  sort              double precision not null default 0,
  created_at        bigint not null,
  updated_at        bigint not null,
  deleted_at        bigint,
  version           integer not null default 1,
  seq               bigint not null default nextval('public.sync_seq'),
  server_updated_at timestamptz not null default now()
);
create index link_folders_user_seq on public.link_folders (user_id, seq);

alter table public.link_folders enable row level security;
create policy "no oauth clients" on public.link_folders
  as restrictive for all to authenticated
  using (not public.is_oauth_client()) with check (not public.is_oauth_client());
create policy "link_folders: read own" on public.link_folders
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.link_folders from anon;
revoke insert, update, delete, truncate on public.link_folders from authenticated;

create or replace function public.push_link_folder(p_row jsonb, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid       uuid := auth.uid();
  folder_id uuid := (p_row ->> 'id')::uuid;
  cur       public.link_folders;
  res       public.link_folders;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform public.require_pro(uid);

  select * into cur from public.link_folders where id = folder_id for update;

  if not found then
    insert into public.link_folders
      (id, user_id, name_sealed, sort, created_at, updated_at, deleted_at, version)
    values
      (folder_id, uid, p_row ->> 'name_sealed',
       coalesce((p_row ->> 'sort')::double precision, 0),
       (p_row ->> 'created_at')::bigint,
       (p_row ->> 'updated_at')::bigint,
       (p_row ->> 'deleted_at')::bigint,
       p_base_version + 1)
    returning * into res;

    insert into public.sync_pulses (user_id, at) values (uid, now())
    on conflict (user_id) do update set at = excluded.at;

    return jsonb_build_object('ok', true, 'version', res.version, 'seq', res.seq);
  end if;

  if cur.user_id <> uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if cur.version <> p_base_version then
    return jsonb_build_object('ok', false, 'current', to_jsonb(cur) - 'user_id');
  end if;

  update public.link_folders set
    name_sealed       = p_row ->> 'name_sealed',
    sort              = coalesce((p_row ->> 'sort')::double precision, 0),
    updated_at        = (p_row ->> 'updated_at')::bigint,
    deleted_at        = (p_row ->> 'deleted_at')::bigint,
    version           = cur.version + 1,
    seq               = nextval('public.sync_seq'),
    server_updated_at = now()
  where id = folder_id
  returning * into res;

  insert into public.sync_pulses (user_id, at) values (uid, now())
  on conflict (user_id) do update set at = excluded.at;

  return jsonb_build_object('ok', true, 'version', res.version, 'seq', res.seq);
end $$;

revoke all on function public.push_link_folder(jsonb, integer) from public, anon;
grant execute on function public.push_link_folder(jsonb, integer) to authenticated;

-- ── Link-to-folder assignments ───────────────────────────────────────────────
-- Composite PK (user_id, note_id) allows multiple users to categorize the same shared link
-- independently in their own personal link folders.

create table public.link_folder_items (
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  note_id           uuid not null,
  link_folder_id    uuid,
  updated_at        bigint not null,
  version           integer not null default 1,
  seq               bigint not null default nextval('public.sync_seq'),
  server_updated_at timestamptz not null default now(),
  primary key (user_id, note_id)
);
create index link_folder_items_user_seq on public.link_folder_items (user_id, seq);

alter table public.link_folder_items enable row level security;
create policy "no oauth clients" on public.link_folder_items
  as restrictive for all to authenticated
  using (not public.is_oauth_client()) with check (not public.is_oauth_client());
create policy "link_folder_items: read own" on public.link_folder_items
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.link_folder_items from anon;
revoke insert, update, delete, truncate on public.link_folder_items from authenticated;

create or replace function public.push_link_folder_item(p_row jsonb, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid     uuid := auth.uid();
  v_note  uuid := (p_row ->> 'note_id')::uuid;
  cur     public.link_folder_items;
  res     public.link_folder_items;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform public.require_pro(uid);

  select * into cur
    from public.link_folder_items
   where user_id = uid and note_id = v_note
   for update;

  if not found then
    insert into public.link_folder_items
      (user_id, note_id, link_folder_id, updated_at, version)
    values
      (uid, v_note, (p_row ->> 'link_folder_id')::uuid,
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

  update public.link_folder_items set
    link_folder_id    = (p_row ->> 'link_folder_id')::uuid,
    updated_at        = (p_row ->> 'updated_at')::bigint,
    version           = cur.version + 1,
    seq               = nextval('public.sync_seq'),
    server_updated_at = now()
  where user_id = uid and note_id = v_note
  returning * into res;

  insert into public.sync_pulses (user_id, at) values (uid, now())
  on conflict (user_id) do update set at = excluded.at;

  return jsonb_build_object('ok', true, 'version', res.version, 'seq', res.seq);
end $$;

revoke all on function public.push_link_folder_item(jsonb, integer) from public, anon;
grant execute on function public.push_link_folder_item(jsonb, integer) to authenticated;
