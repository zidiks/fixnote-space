-- Isolated fixtures, including two tabs with the same JWT and a separate device.
begin;
do $$
declare
  u uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  item uuid;
begin
  assert not has_function_privilege('anon','public.claim_capture_inbox(uuid)','execute');
  assert not has_function_privilege('anon','public.advance_capture_inbox(uuid,uuid,boolean)','execute');
  assert not has_table_privilege('authenticated','public.inbox_items','UPDATE');
  insert into auth.users(id,email,email_confirmed_at,created_at) values(u,u||'@example.org',now(),now());
  insert into auth.sessions(id,user_id,created_at,updated_at) values(a,u,now(),now()),(b,u,now(),now());
  insert into public.extension_receivers(user_id,session_id) values(u,a);
  insert into public.inbox_items(user_id,channel,sealed,free_clip)
    values(u,'extension','free',true) returning id into item;
  perform set_config('test.item',item::text,true);
  perform set_config('test.session',a::text,true);
  perform set_config('test.a',gen_random_uuid()::text,true);
  perform set_config('test.b',gen_random_uuid()::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',b)::text,true);
end $$;

set local role authenticated;
do $$
declare
  a uuid := current_setting('test.a')::uuid;
  b uuid := current_setting('test.b')::uuid;
  item uuid := current_setting('test.item')::uuid;
begin
  assert not exists (select from public.claim_capture_inbox(b)), 'wrong Free receiver';
  assert not exists (select from public.inbox_imports), 'empty poll acquired lease';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'session_id',current_setting('test.session'))::text,true);
  assert (select "freeClip" and id = item from public.claim_capture_inbox(a));
  assert not exists (select from public.claim_capture_inbox(b)), 'second tab received same clip';
  assert not exists (select from public.inbox_items), 'legacy reader saw active batch';
  delete from public.inbox_items;
  assert not found, 'legacy reader deleted active batch';
  assert not public.advance_capture_inbox(b,item,true), 'failed claimant acknowledged';
  assert public.advance_capture_inbox(a,item,false), 'owner cannot renew';
  -- A failed save releases the lease but retains the delivery for a retry.
  delete from public.inbox_imports where token = a;
  assert (select count(*)=1 from public.claim_capture_inbox(b));
  update public.inbox_imports set expires_at = now() - interval '1 second';
  assert not public.advance_capture_inbox(b,item,true), 'expired lease acknowledged';
  assert (select count(*)=1 from public.claim_capture_inbox(a)), 'crashed importer blocked retry';
  delete from public.inbox_imports where token = b;
  assert not found, 'stale release removed new lease';
  assert not public.advance_capture_inbox(b,item,true);
  assert public.advance_capture_inbox(a,item,true);
  delete from public.inbox_imports where token = a;
  assert not exists (select from public.claim_capture_inbox(b)), 'delivery replayed';
end $$;
reset role;

do $$
declare u uuid := auth.uid();
begin
  insert into public.subscriptions(user_id,status,trial_ends_at) values(u,'trialing',now()+interval '1 day')
    on conflict (user_id) do update set status=excluded.status,trial_ends_at=excluded.trial_ends_at;
  insert into public.inbox_items(user_id,channel,sealed) values
    (u,'extension','article'),(u,'extension','quote'),(u,'extension','bookmark');
end $$;
set local role authenticated;
do $$
declare
  a uuid := current_setting('test.a')::uuid;
  b uuid := current_setting('test.b')::uuid;
  ids uuid[];
  item uuid;
begin
  perform set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'client_id','test')::text,true);
  assert not exists (select from public.claim_capture_inbox(a)), 'OAuth client received data';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'session_id',current_setting('test.session'))::text,true);
  select array_agg(id) into ids from public.claim_capture_inbox(a);
  assert cardinality(ids)=3;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',auth.uid(),'session_id',gen_random_uuid())::text,true);
  assert not exists (select from public.claim_capture_inbox(b)), 'second Pro device received batch';
  foreach item in array ids loop
    assert public.advance_capture_inbox(a,item,true);
  end loop;
  delete from public.inbox_imports where token = a;
  assert not exists (select from public.inbox_items);
end $$;
reset role;
rollback;
