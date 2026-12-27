-- Exercises the real approval RPC and RLS with two sessions of the same account.
begin;
do $$
declare
  u uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  req uuid;
begin
  perform set_config('clip.user',u::text,true);
  perform set_config('clip.a',a::text,true);
  perform set_config('clip.b',b::text,true);
  insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.org',now());
  insert into auth.sessions(id,user_id,created_at,updated_at) values(a,u,now(),now()),(b,u,now(),now());
  insert into public.user_keys(user_id,public_key,key_check) values(u,repeat('a',44),'test');
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claims',json_build_object('sub',u,'session_id',a)::text,true);
  begin
    insert into public.inbox_items(user_id,channel,sealed,free_clip) values(u,'extension','text',true);
    assert false, 'unpaired';
  exception when sqlstate 'FC001' then null;
  end;
  insert into public.extension_requests(secret_hash,label,code) values(repeat('a',64),'Chrome','A142') returning id into req;
  assert public.answer_extension_request(req,true);
  insert into public.inbox_items(user_id,channel,sealed,free_clip) values(u,'extension','text',true);
  begin
    insert into public.inbox_items(user_id,channel,sealed) values(u,'extension','legacy');
    assert false, 'legacy bypass';
  exception when sqlstate 'P0001' then assert sqlerrm = 'pro_required';
  end;
  begin
    insert into public.inbox_items(user_id,channel,sealed) values(u,'telegram','bot');
    assert false, 'bot bypass';
  exception when sqlstate 'P0001' then assert sqlerrm = 'pro_required';
  end;
  begin
    insert into public.inbox_items(user_id,channel,sealed,free_clip) values(u,'extension',repeat('x',1500001),true);
    assert false, 'oversized';
  exception when sqlstate 'FC002' then null;
  end;
  perform set_config('request.jwt.claims',json_build_object('sub',u,'session_id',b)::text,true);
  insert into public.extension_requests(secret_hash,label,code) values(repeat('b',64),'Chrome','B142') returning id into req;
  assert public.answer_extension_request(req,false);
end $$;
set local role authenticated;
do $$
begin
  assert not exists (select 1 from public.inbox_items), 'second app can read';
  delete from public.inbox_items;
  assert not found, 'second app can remove';
  perform set_config('request.jwt.claims',json_build_object('sub',current_setting('clip.user'),'session_id',current_setting('clip.a'))::text,true);
  assert (select count(*)=1 from public.inbox_items), 'selected app cannot see clip';
  assert not has_table_privilege('authenticated','public.extension_receivers','INSERT');
  assert not has_table_privilege('authenticated','public.inbox_items','INSERT');
end $$;
reset role;
do $$
declare req uuid;
begin
  perform set_config('request.jwt.claims',json_build_object('sub',current_setting('clip.user'),'session_id',current_setting('clip.b'))::text,true);
  insert into public.extension_requests(secret_hash,label,code) values(repeat('c',64),'Firefox','B234') returning id into req;
  assert public.answer_extension_request(req,true);
end $$;
set local role authenticated;
do $$
begin
  delete from public.inbox_items where free_clip;
  assert found, 'delivery did not switch on reconnection';
end $$;
reset role;
rollback;
