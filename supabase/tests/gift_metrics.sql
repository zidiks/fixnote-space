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

-- Exercise the tagged flow without sending email, publishing events, or keeping test data.
begin;
do $$
declare
  visit_id uuid := gen_random_uuid();
  new_user uuid := gen_random_uuid();
  existing_user uuid := gen_random_uuid();
  campaign_gift uuid;
  pending_gift uuid;
  report jsonb;
  ticket_id uuid;
  before_counts jsonb;
  before_total bigint;
begin
  assert not has_table_privilege('anon','public.gift_x_visits','select');
  assert not has_table_privilege('authenticated','public.gift_x_visits','insert');
  select jsonb_object_agg(outcome,n) into before_counts from
    (select outcome,sum(n) as n from public.gift_checks group by outcome) c;
  select count(*) into before_total from public.pro_gift_claims;
  insert into public.pro_gift_campaigns(campaign,kind,months)
    values ('metrics-x-test','unlimited',1);
  select id into campaign_gift from public.pro_gifts where campaign='metrics-x-test';
  perform set_config('request.jwt.claim.sub','',true);
  assert public.pro_gift_x(campaign_gift,visit_id,p_creative=>'ny27_a')->>'state'='ready';
  assert public.pro_gift_x(campaign_gift,visit_id,p_creative=>'ny27_b') @> '{"public_campaign":true}';
  assert public.pro_gift_x(gen_random_uuid(),gen_random_uuid())->>'state'='unavailable';
  insert into auth.users(id,email,email_confirmed_at,created_at)
    values (new_user,new_user||'@example.org',now(),now()),
           (existing_user,existing_user||'@example.org',now(),now()-interval '10 days');
  insert into public.user_keys(user_id,public_key,key_check)
    values(new_user,repeat('a',44),'test'),(existing_user,repeat('b',44),'test');

  perform set_config('request.jwt.claim.sub',new_user::text,true);
  assert public.pro_gift_x(campaign_gift,visit_id)->>'state'='ready';
  assert public.pro_gift_x(campaign_gift,visit_id)->>'state'='ready';
  assert (select signup_user=new_user from public.gift_x_visits where visit=visit_id);
  assert public.pro_gift_x(campaign_gift,visit_id,true,new_user)->>'state'='success';
  assert public.pro_gift_x(campaign_gift,visit_id,true,new_user)->>'state'='claimed';
  perform set_config('request.jwt.claim.sub',existing_user::text,true);
  visit_id := gen_random_uuid();
  assert public.pro_gift_x(campaign_gift,visit_id,p_creative=>'ignored-label')->>'state'='ready';
  assert (select creative is null from public.gift_x_visits where visit=visit_id);
  assert public.pro_gift_x(campaign_gift,visit_id,true,existing_user)->>'state'='success';

  insert into public.pro_gifts(inviter_id,months,max_uses,created_at)
    values (existing_user,1,1,now()-interval '100 days') returning id into pending_gift;
  perform set_config('request.jwt.claim.sub','',true);
  assert not (public.pro_gift_x(pending_gift,gen_random_uuid()) ? 'public_campaign');
  update public.gift_x_visits set opened_at=now()-interval '8 days' where visit=visit_id;
  perform public.run_retention_cleanup();
  assert exists(select 1 from public.pro_gifts where id=pending_gift);
  assert not exists(select 1 from public.gift_x_visits where visit=visit_id);

  -- Reproduce the SET NULL on deletion of a link. Its claims must remain in the total.
  update public.pro_gift_claims set gift_id=null where gift_id=campaign_gift;
  insert into public.gift_exports(day) values(current_date+101) returning ticket into ticket_id;
  report := public.gift_snapshot(ticket_id);
  assert (select count(*)=1 and max((value->>'activations')::bigint)=before_total+2
    from jsonb_array_elements(report->'rows') where value->>'source'='all');
  assert exists(select 1 from jsonb_array_elements(report->'rows')
    where value->>'source'='deleted' and (value->>'activations')::int>=2);
  assert position(visit_id::text in report::text)=0 and position(new_user::text in report::text)=0;
  assert (report->'checks'->>'x_visits')::int = coalesce((before_counts->>'x_visits')::int,0)+2;
  assert (report->'checks'->>'x_signups')::int = coalesce((before_counts->>'x_signups')::int,0)+1;
  assert (report->'checks'->>'x_activations')::int = coalesce((before_counts->>'x_activations')::int,0)+2;
  assert (report->'checks'->>'x_new_activations')::int = coalesce((before_counts->>'x_new_activations')::int,0)+1;
  assert (report->'checks'->>'ny27_a_x_visits')::int = coalesce((before_counts->>'ny27_a_x_visits')::int,0)+1;
  assert (report->'checks'->>'ny27_a_x_signups')::int = coalesce((before_counts->>'ny27_a_x_signups')::int,0)+1;
  assert (report->'checks'->>'ny27_a_x_activations')::int = coalesce((before_counts->>'ny27_a_x_activations')::int,0)+1;
  assert (report->'checks'->>'ny27_a_x_new_activations')::int = coalesce((before_counts->>'ny27_a_x_new_activations')::int,0)+1;
  assert (report->'checks'->>'ny27_b_x_visits') is not distinct from (before_counts->>'ny27_b_x_visits');
end $$;
rollback;
