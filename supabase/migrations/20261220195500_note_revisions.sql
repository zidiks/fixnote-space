-- Cloud E2EE revision history for personal and shared notes.
--
-- Revisions are sealed on the client (personal revisions with the account wrap key + per-revision
-- data key; shared revisions with the shared note's key) so the server only ever sees ciphertext.
-- Never added to supabase_realtime: clients push dirty revisions during sync and pull a note's
-- history on demand when opening the History panel, keeping server egress minimal.
-- Each RPC caps stored revisions to the latest 50 per note.

-- ── Personal note revisions ──────────────────────────────────────────────────

create table public.note_revisions (
  id                uuid primary key,
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  note_id           uuid not null,
  wrapped_key       text not null check (length(wrapped_key) < 512),
  ciphertext        text not null check (length(ciphertext) < 4 * 1024 * 1024),
  source            text not null default 'edit'
                      check (source in ('edit', 'collab', 'sync', 'ai', 'restore')),
  author            text not null default '' check (length(author) < 320),
  created_at        bigint not null,
  server_created_at timestamptz not null default now()
);
create index note_revisions_user_note
  on public.note_revisions (user_id, note_id, created_at desc);

alter table public.note_revisions enable row level security;
create policy "no oauth clients" on public.note_revisions
  as restrictive for all to authenticated
  using (not public.is_oauth_client()) with check (not public.is_oauth_client());
create policy "note_revisions: read own" on public.note_revisions
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.note_revisions from anon;
revoke insert, update, delete, truncate on public.note_revisions from authenticated;

create or replace function public.push_note_revision(p_row jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_id      uuid := (p_row ->> 'id')::uuid;
  v_note_id uuid := (p_row ->> 'note_id')::uuid;
  v_source  text := coalesce(p_row ->> 'source', 'edit');
  v_author  text := coalesce(p_row ->> 'author', '');
  v_at      bigint := (p_row ->> 'created_at')::bigint;
  v_cur     record;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  perform public.require_pro(v_uid);
  if v_source not in ('edit', 'collab', 'sync', 'ai', 'restore') then
    raise exception 'invalid source';
  end if;

  select user_id, note_id into v_cur from public.note_revisions where id = v_id for update;
  if found and (v_cur.user_id <> v_uid or v_cur.note_id <> v_note_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.note_revisions
    (id, user_id, note_id, wrapped_key, ciphertext, source, author, created_at)
  values
    (v_id, v_uid, v_note_id, p_row ->> 'wrapped_key', p_row ->> 'ciphertext',
     v_source, v_author, v_at)
  on conflict (id) do update set
    wrapped_key       = excluded.wrapped_key,
    ciphertext        = excluded.ciphertext,
    source            = excluded.source,
    author            = excluded.author,
    created_at        = excluded.created_at,
    server_created_at = now();

  delete from public.note_revisions
   where user_id = v_uid
     and note_id = v_note_id
     and id not in (
       select id from public.note_revisions
        where user_id = v_uid and note_id = v_note_id
        order by created_at desc, server_created_at desc
        limit 50
     );
end $$;

revoke all on function public.push_note_revision(jsonb) from public, anon;
grant execute on function public.push_note_revision(jsonb) to authenticated;

-- ── Shared note revisions ────────────────────────────────────────────────────

create table public.shared_note_revisions (
  id                uuid primary key,
  shared_id         uuid not null references public.shared_notes (id) on delete cascade,
  ciphertext        text not null check (length(ciphertext) < 4 * 1024 * 1024),
  source            text not null default 'edit'
                      check (source in ('edit', 'collab', 'sync', 'ai', 'restore')),
  author_id         uuid not null default auth.uid(),
  author_email      text not null default '' check (length(author_email) < 320),
  created_at        bigint not null,
  server_created_at timestamptz not null default now()
);
create index shared_note_revisions_note
  on public.shared_note_revisions (shared_id, created_at desc);

alter table public.shared_note_revisions enable row level security;
create policy "no oauth clients" on public.shared_note_revisions
  as restrictive for all to authenticated
  using (not public.is_oauth_client()) with check (not public.is_oauth_client());
create policy "shared_note_revisions: members read" on public.shared_note_revisions
  for select to authenticated
  using (
    public.shared_active_role(shared_id) is not null
    and exists (
      select 1 from public.shared_notes sn
       where sn.id = shared_note_revisions.shared_id
         and sn.deleted_at is null
    )
  );
revoke all on public.shared_note_revisions from anon;
revoke insert, update, delete, truncate on public.shared_note_revisions from authenticated;

create or replace function public.push_shared_revision(
  p_id         uuid,
  p_shared     uuid,
  p_ciphertext text,
  p_source     text,
  p_created_at bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_email   text;
  v_deleted timestamptz;
  v_cur     record;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if coalesce(public.shared_active_role(p_shared), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  if p_source not in ('edit', 'collab', 'sync', 'ai', 'restore') then
    raise exception 'invalid source';
  end if;
  select deleted_at into v_deleted from public.shared_notes where id = p_shared;
  if not found or v_deleted is not null then
    raise exception 'deleted';
  end if;

  select shared_id, author_id into v_cur
    from public.shared_note_revisions
   where id = p_id
   for update;
  if found and (v_cur.shared_id <> p_shared or v_cur.author_id <> v_uid) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_email := coalesce((select email from auth.users where id = v_uid), '');

  insert into public.shared_note_revisions
    (id, shared_id, ciphertext, source, author_id, author_email, created_at)
  values
    (p_id, p_shared, p_ciphertext, p_source, v_uid, v_email, p_created_at)
  on conflict (id) do update set
    ciphertext        = excluded.ciphertext,
    source            = excluded.source,
    created_at        = excluded.created_at,
    server_created_at = now();

  delete from public.shared_note_revisions
   where shared_id = p_shared
     and id not in (
       select id from public.shared_note_revisions
        where shared_id = p_shared
        order by created_at desc, server_created_at desc
        limit 50
     );
end $$;

revoke all on function public.push_shared_revision(uuid, uuid, text, text, bigint) from public, anon;
grant execute on function public.push_shared_revision(uuid, uuid, text, text, bigint) to authenticated;
