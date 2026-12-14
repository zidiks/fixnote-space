begin;
do $$
declare
  t uuid;
  s jsonb;
  g uuid;
  u uuid;
  c jsonb;
begin
  assert not has_function_privilege('anon','public.pro_gift_core(uuid,boolean,uuid)','execute');
  assert not has_function_privilege('authenticated','public.gift_snapshot(uuid)','execute');
  assert not has_table_privilege('anon','public.gift_checks','select');
  insert into public.pro_gift_campaigns(campaign,kind,quantity) values ('metrics-private-label','shared',5);
  select id into g from public.pro_gifts where campaign='metrics-private-label';
  update public.pro_gifts set created_at=now()-interval '100 days' where id=g;
  for i in 1..5 loop
    u:=gen_random_uuid();
    insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.org',now());
    insert into public.user_keys(user_id,public_key,key_check) values(u,repeat('a',44),'test');
    perform set_config('request.jwt.claim.sub',u::text,true);
    assert public.pro_gift(g)->>'state'='ready';
    assert public.pro_gift(g,true,u)->>'state'='success';
    update public.pro_gift_claims set claimed_at=now()-interval '95 days',trial_until=now()-interval '35 days'
      where gift_id=g and user_id=u;
    if i<4 then
      insert into public.plan_events(user_id,kind,at) values(u,'paid',now()-interval '85 days');
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub','',true);
  assert public.pro_gift(g)->>'reason'='exhausted';
  insert into public.gift_exports(day) values(current_date+100) returning ticket into t;
  s:=public.gift_snapshot(t);
  assert public.gift_snapshot(t) is null;
  assert (s->'checks'->>'exhausted')::int>=1;
  assert position('metrics-private-label' in s::text)=0;
  assert position(g::text in s::text)=0;
  select value into c from jsonb_array_elements(s->'rows') where value->>'mode'='shared' and value->>'term'='3m';
  assert (c->>'paid30')::int>=3 and (c->>'used30')::int>=5 and (c->>'base14')::int>=5;
end $$;
rollback;
