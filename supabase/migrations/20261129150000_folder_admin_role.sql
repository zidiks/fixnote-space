-- Shared folder roles: Owner / Admin / Moderator (edit) / Reader (view).
--
-- Adds the `admin` role for shared folders while preserving `'edit'` (displayed as Moderator) and
-- `'view'` (displayed as Reader) for full backwards compatibility with existing rows and older
-- clients. Difference between `admin` and `edit` (Moderator): `owner` and `admin` can create, edit,
-- toggle and delete Agent Skills in the folder, whereas `edit` (Moderator) can only edit regular
-- notes and links.

-- 1. Extend CHECK constraint on shared_folder_members.role to include 'admin'.
alter table public.shared_folder_members
  drop constraint if exists shared_folder_members_role_check;
alter table public.shared_folder_members
  add constraint shared_folder_members_role_check
  check (role in ('owner', 'admin', 'edit', 'view'));

-- 2. Role precedence: owner > admin > edit (moderator) > view (reader).
create or replace function public.stronger_role(a text, b text)
returns text
language sql
immutable
as $$
  select case
    when a = 'owner' or b = 'owner' then 'owner'
    when a = 'admin' or b = 'admin' then 'admin'
    when a = 'edit' or b = 'edit' then 'edit'
    else coalesce(a, b)
  end
$$;

-- 3. Allow owner to invite and assign 'admin', 'edit' (moderator) or 'view' (reader) in folders.
create or replace function public.add_folder_member(
  p_folder uuid, p_user uuid, p_role text, p_wrapped_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
begin
  if public.shared_folder_role(p_folder) is distinct from 'owner' then
    raise exception 'not the owner';
  end if;
  if p_role not in ('admin', 'edit', 'view') then raise exception 'bad role'; end if;
  if p_user = auth.uid() then raise exception 'already the owner'; end if;
  select email into v_email from auth.users where id = p_user;
  if v_email is null then raise exception 'no such user'; end if;
  insert into public.shared_folder_members (folder_id, user_id, email, role, wrapped_key)
    values (p_folder, p_user, v_email, p_role, p_wrapped_key)
    on conflict (folder_id, user_id) do update set role = excluded.role,
      wrapped_key = excluded.wrapped_key,
      invited_at = case when shared_folder_members.accepted then shared_folder_members.invited_at
                        else now() end;
end $$;

create or replace function public.set_folder_role(p_folder uuid, p_user uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.shared_folder_role(p_folder) is distinct from 'owner' then
    raise exception 'not the owner';
  end if;
  if p_role not in ('admin', 'edit', 'view') then raise exception 'bad role'; end if;
  update public.shared_folder_members set role = p_role
   where folder_id = p_folder and user_id = p_user and role <> 'owner';
end $$;

-- 4. Grant 'admin' the same write privileges as 'owner'/'edit' across folder & note RPCs.
create or replace function public.share_note_in_folder(
  p_folder uuid, p_origin uuid, p_folder_key text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_row public.shared_notes;
begin
  if public.is_oauth_client() then
    raise exception 'forbidden';
  end if;
  if auth.uid() is null then
    raise exception 'not signed in';
  end if;
  if coalesce(public.shared_folder_active_role(p_folder), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  select owner_id into v_owner from public.shared_folders where id = p_folder;
  if not found then
    raise exception 'not found';
  end if;
  select * into v_row from public.shared_notes
   where owner_id = v_owner and origin_note_id = p_origin
   for update;
  if not found then
    insert into public.shared_notes (owner_id, origin_note_id, folder_id, folder_key, created_by)
      values (v_owner, p_origin, p_folder, p_folder_key, auth.uid())
      returning id into v_row.id;
    return v_row.id;
  end if;
  if v_row.folder_id is not distinct from p_folder and v_row.deleted_at is null then
    return v_row.id;
  end if;
  if auth.uid() is distinct from v_owner
     and not (
       v_row.deleted_at is not null
       and v_row.folder_id = p_folder
       and v_row.created_by = auth.uid()
       and not exists (select 1 from public.shared_note_members m where m.note_id = v_row.id)
     ) then
    raise exception 'forbidden';
  end if;
  if v_row.deleted_at is null and (
       (v_row.folder_id is not null
          and public.shared_folder_active_role(v_row.folder_id) is distinct from 'owner')
       or exists (select 1 from public.shared_note_members m
                   where m.note_id = v_row.id and m.role <> 'owner')) then
    raise exception 'already shared';
  end if;
  if auth.uid() = v_owner then
    delete from public.shared_note_members where note_id = v_row.id;
  end if;
  update public.shared_notes
     set folder_id = p_folder, folder_key = p_folder_key, deleted_at = null, state = null,
         version = 0, created_by = auth.uid(), updated_at = now()
   where id = v_row.id;
  return v_row.id;
end $$;

create or replace function public.delete_folder_note(p_note uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder uuid;
begin
  select folder_id into v_folder from public.shared_notes where id = p_note;
  if v_folder is null
     or coalesce(public.shared_folder_active_role(v_folder), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  update public.shared_notes set deleted_at = now(), state = null, updated_at = now()
   where id = p_note and deleted_at is null;
end $$;

create or replace function public.save_shared_state(p_note uuid, p_state text, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.shared_notes;
begin
  if coalesce(public.shared_active_role(p_note), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  update public.shared_notes set state = p_state, version = version + 1, updated_at = now()
   where id = p_note and version = p_base_version and deleted_at is null
   returning * into v_row;
  if found then return jsonb_build_object('ok', true, 'version', v_row.version); end if;
  select * into v_row from public.shared_notes where id = p_note;
  if v_row.deleted_at is not null then raise exception 'deleted'; end if;
  return jsonb_build_object('ok', false, 'version', v_row.version, 'state', v_row.state);
end $$;

create or replace function public.save_folder_layout(
  p_folder uuid, p_layout text, p_base_version integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.shared_folders;
begin
  if coalesce(public.shared_folder_active_role(p_folder), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  update public.shared_folders
     set layout = p_layout, layout_version = layout_version + 1, updated_at = now()
   where id = p_folder and layout_version = p_base_version
   returning * into v_row;
  if found then return jsonb_build_object('ok', true, 'version', v_row.layout_version); end if;
  select * into v_row from public.shared_folders where id = p_folder;
  return jsonb_build_object('ok', false, 'version', v_row.layout_version, 'state', v_row.layout);
end $$;

create or replace function public.can_upload_shared(p_note uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.shared_active_role(p_note), '') in ('owner', 'admin', 'edit')
     and exists (
       select 1 from public.shared_notes n
        where n.id = p_note and n.deleted_at is null
          and public.is_pro(n.owner_id)
          and public.storage_used(n.owner_id) < public.storage_limit(n.owner_id))
$$;

create or replace function public.notify_comment(
  p_note uuid,
  p_thread text,
  p_mentions uuid[] default '{}',
  p_is_reply boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder uuid;
  v_deleted timestamptz;
  v_email text;
  v_recent integer;
begin
  if public.is_oauth_client() then raise exception 'forbidden'; end if;
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if coalesce(public.shared_active_role(p_note), '') not in ('owner', 'admin', 'edit') then
    raise exception 'read only';
  end if;
  select folder_id, deleted_at into v_folder, v_deleted from public.shared_notes where id = p_note;
  if not found or v_deleted is not null then raise exception 'deleted'; end if;

  select count(*) into v_recent
    from public.comment_events
   where actor_id = auth.uid()
     and created_at > now() - interval '1 minute';
  if v_recent >= 30 then
    raise exception 'rate limited' using errcode = 'P0001';
  end if;

  select coalesce(email, '') into v_email from auth.users where id = auth.uid();

  with recipients as (
    select
      u,
      case
        when u = any(coalesce(p_mentions, '{}'::uuid[])) then 'mention'
        when p_is_reply then 'reply'
        else 'comment'
      end as kind
    from (
      select distinct u from (
        select m.user_id as u
          from public.shared_note_members m
         where m.note_id = p_note and m.accepted
        union all
        select fm.user_id as u
          from public.shared_folder_members fm
         where v_folder is not null and fm.folder_id = v_folder and fm.accepted
      ) s
      where u is not null and u <> auth.uid()
    ) d
  ),
  upgraded as (
    update public.comment_events ce
       set kind = 'mention',
           actor_id = auth.uid(),
           actor_email = v_email,
           created_at = now()
      from recipients r
     where ce.shared_note_id = p_note
       and ce.thread_id = p_thread
       and ce.recipient_id = r.u
       and ce.read_at is null
       and r.kind = 'mention'
       and ce.kind <> 'mention'
    returning ce.recipient_id
  ),
  inserted as (
    insert into public.comment_events
      (shared_note_id, thread_id, actor_id, actor_email, recipient_id, kind)
    select p_note, p_thread, auth.uid(), v_email, r.u, r.kind
      from recipients r
     where not exists (
       select 1 from public.comment_events ce
        where ce.shared_note_id = p_note
          and ce.thread_id = p_thread
          and ce.recipient_id = r.u
          and ce.read_at is null
     )
    returning recipient_id
  )
  insert into public.sync_pulses (user_id, topic, bumped_at)
  select distinct u, 'comments', now()
    from (
      select recipient_id as u from upgraded
      union
      select recipient_id as u from inserted
    ) touched
  on conflict (user_id, topic) do update set bumped_at = excluded.bumped_at;
end $$;

-- 5. Realtime broadcast send policy includes 'admin'.
drop policy if exists "shared notes: editors send" on realtime.messages;
create policy "shared notes: editors send" on realtime.messages
  for insert to authenticated
  with check (realtime.messages.extension = 'broadcast'
              and public.shared_role_by_topic(realtime.topic()) in ('owner', 'admin', 'edit'));
