-- One importer per account, including tabs that share the same auth session.
-- Leave ciphertext and media in the queue until the local write succeeds.
create table public.inbox_imports (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  token uuid not null,
  expires_at timestamptz not null
);
alter table public.inbox_imports enable row level security;
revoke all on public.inbox_imports from public, anon, authenticated;
grant select, insert, update(token, expires_at), delete on public.inbox_imports to authenticated;
create policy "manage own import" on public.inbox_imports for all to authenticated
  using (user_id = (select auth.uid()) and not (select public.is_oauth_client()))
  with check (user_id = (select auth.uid()) and not (select public.is_oauth_client())
    and expires_at <= now() + interval '5 minutes');

-- A legacy client polling the table directly must not see an in-progress batch.
-- This only narrows access. The existing owner, OAuth and Free receiver policies
-- still apply to every read and acknowledgement, including inside the RPCs.
create policy "respect active import" on public.inbox_items as restrictive
  for all to authenticated using (not exists (
    select from public.inbox_imports
    where user_id = (select auth.uid()) and expires_at > now()
      and token::text is distinct from current_setting('fixnote.import_token', true)
  ));

create function public.claim_capture_inbox(p_token uuid)
returns table(id uuid, channel text, sealed text, "freeClip" boolean)
language plpgsql security invoker set search_path = '' as $$
begin
  if p_token is null or public.is_oauth_client() then return; end if;
  perform set_config('fixnote.import_token', p_token::text, true);
  -- Most syncs have no deliveries. Avoid writing a lease on an empty poll.
  if not exists (select from public.inbox_items) then return; end if;
  -- Concurrent first polls serialize on the primary key. Re-read the queue
  -- after winning, never use a snapshot fetched before the claim.
  insert into public.inbox_imports as lease (token, expires_at)
    values (p_token, now() + interval '5 minutes')
    on conflict (user_id) do update set token = excluded.token, expires_at = excluded.expires_at
    where lease.expires_at <= now() or lease.token = p_token;
  if not found then return; end if;
  return query select i.id, i.channel, i.sealed, i.free_clip
    from public.inbox_items i order by i.created_at, i.id limit 50;
  if not found then
    delete from public.inbox_imports where token = p_token;
  end if;
end $$;

-- Renew while processing slow clips. A stale tab can neither acknowledge
-- another importer's delivery nor extend a lease that has already expired.
create function public.advance_capture_inbox(p_token uuid, p_item uuid, p_remove boolean)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform set_config('fixnote.import_token', p_token::text, true);
  update public.inbox_imports set expires_at = now() + interval '5 minutes'
    where token = p_token and expires_at > now();
  if not found then return false; end if;
  if p_remove then
    delete from public.inbox_items where id = p_item;
    return found;
  end if;
  return exists (select from public.inbox_items where id = p_item);
end $$;

revoke all on function public.claim_capture_inbox(uuid),
  public.advance_capture_inbox(uuid, uuid, boolean) from public, anon;
grant execute on function public.claim_capture_inbox(uuid),
  public.advance_capture_inbox(uuid, uuid, boolean) to authenticated;
