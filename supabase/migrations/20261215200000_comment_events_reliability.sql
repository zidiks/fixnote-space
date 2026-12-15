-- Fix comment notification reliability:
-- 1. Repair notify_comment's sync_pulses upsert (sync_pulses columns are (user_id, at), not (user_id, topic, bumped_at)).
-- 2. Clean up unread comment_events when a shared-folder note is soft-deleted via delete_folder_note.
-- 3. Restrict comment_events SELECT policy so events for deleted notes or revoked/left shares never linger as ghost badges.

drop policy if exists "comment_events: own" on public.comment_events;
create policy "comment_events: own" on public.comment_events
  for select to authenticated
  using (
    recipient_id = auth.uid()
    and public.shared_active_role(shared_note_id) is not null
    and exists (
      select 1 from public.shared_notes sn
       where sn.id = comment_events.shared_note_id
         and sn.deleted_at is null
    )
  );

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
  with cleared as (
    delete from public.comment_events
     where shared_note_id = p_note
    returning recipient_id
  )
  insert into public.sync_pulses (user_id, at)
  select distinct recipient_id, now() from cleared
  on conflict (user_id) do update set at = excluded.at;
end $$;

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
  ),
  pulsed as (
    select recipient_id from upgraded
    union
    select recipient_id from inserted
  )
  insert into public.sync_pulses (user_id, at)
  select distinct recipient_id, now() from pulsed
  on conflict (user_id) do update set at = excluded.at;
end $$;
