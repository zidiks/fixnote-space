-- Run against an isolated database after migrations. No real accounts or media.
begin;
do $$
declare
  alice uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  a uuid;
  b uuid;
  spare uuid;
  item uuid;
  bad uuid[];
begin
  assert not has_column_privilege('anon', 'public.inbox_parts', 'sealed', 'select');
  assert not has_table_privilege('authenticated', 'public.inbox_parts', 'insert,update,delete');
  assert not has_function_privilege('authenticated', 'public.stage_extension_part(uuid,text)', 'execute');
  assert not has_function_privilege('authenticated', 'public.save_extension_clip(uuid,text,uuid[])', 'execute');
  assert has_function_privilege('service_role', 'public.stage_extension_part(uuid,text)', 'execute');
  assert has_function_privilege('service_role', 'public.save_extension_clip(uuid,text,uuid[])', 'execute');

  insert into auth.users(id, email, email_confirmed_at, created_at) values
    (alice, alice || '@example.org', now(), now()), (bob, bob || '@example.org', now(), now());
  insert into public.subscriptions(user_id, status, trial_ends_at) values
    (alice, 'trialing', now() + interval '1 day'), (bob, 'trialing', now() + interval '1 day')
    on conflict (user_id) do update set status = excluded.status, trial_ends_at = excluded.trial_ends_at;

  a := public.stage_extension_part(alice, 'first');
  b := public.stage_extension_part(bob, 'other');
  spare := public.stage_extension_part(alice, 'stale');
  update public.inbox_parts set created_at = now() - interval '2 hours' where id = spare;
  -- No partial publication if a second part is foreign, absent, duplicated or expired.
  foreach bad slice 1 in array array[[a,b], [a,gen_random_uuid()], [a,a], [a,spare]] loop
    begin
      perform public.save_extension_clip(alice, 'manifest', bad);
      assert false, 'accepted invalid parts';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  assert not exists (select from public.inbox_items where user_id = alice);
  assert exists (select from public.inbox_parts where id = a and item_id is null);

  perform public.save_extension_clip(alice, 'manifest', array[a]);
  select id into strict item from public.inbox_items where user_id = alice and channel = 'extension';
  begin
    perform public.save_extension_clip(alice, 'repeat', array[a]);
    assert false, 'reused a claimed part';
  exception when invalid_parameter_value then null;
  end;
  assert public.stage_extension_part(alice, 'unused') is not null;
  assert not exists (select from public.inbox_parts where id = spare);
  insert into public.inbox_parts(user_id, sealed) select bob, 'tiny' from generate_series(1,511);
  assert public.stage_extension_part(bob, 'overflow') is null;

  perform set_config('test.part', a::text, true);
  perform set_config('test.item', item::text, true);
  perform set_config('request.jwt.claim.sub', alice::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', alice)::text, true);
end $$;

set local role authenticated;
do $$
begin
  assert (select count(*) from public.inbox_parts) = 1;
  assert (select sealed from public.inbox_parts
    where id = current_setting('test.part')::uuid and item_id = current_setting('test.item')::uuid) = 'first';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', auth.uid(), 'client_id', 'test')::text, true);
  assert not exists (select from public.inbox_parts);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', auth.uid())::text, true);
  delete from public.inbox_items where id = current_setting('test.item')::uuid;
end $$;
reset role;
do $$ begin
  assert not exists (select from public.inbox_parts where id = current_setting('test.part')::uuid);
end $$;
rollback;
