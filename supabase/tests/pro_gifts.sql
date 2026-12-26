-- Run with psql -v ON_ERROR_STOP=1 against a local migrated Supabase.
begin;
do $$
declare
  payer uuid := gen_random_uuid();
  friend_id uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  next_id uuid;
  gift uuid;
  exhausted constant jsonb := '{"state":"unavailable","reason":"exhausted"}';
  first_link uuid;
  spare uuid;
  previous_link uuid;
  upgraded uuid;
  info jsonb;
  finish timestamptz;
begin
  assert not has_table_privilege('authenticated','public.pro_gifts','select');
  assert not has_table_privilege('anon','public.pro_gift_claims','select');
  assert not has_function_privilege('anon','public.my_pro_invite(text)','execute');
  insert into auth.users(id,email,email_confirmed_at)
    values(payer,payer||'@example.org',now()),(friend_id,friend_id||'@example.org',now());
  insert into public.user_keys(user_id,public_key,key_check)
    values(payer,repeat('a',44),'test'),(friend_id,repeat('b',44),'test');
  insert into public.pro_gifts(recipient_email,message,months,expires_at)
    values(payer||'@example.org','private',6,now()+interval '1 day') returning id into gift;
  info := public.pro_gift(gift);
  assert info->>'state'='login' and (info->>'expires_at')::timestamptz=now()+interval '1 day';
  assert not (info ?| array['message','signature','recipient_email']);
  assert not exists(select from public.pro_gift_claims where gift_id=gift);
  perform set_config('request.jwt.claim.sub',friend_id::text,true);
  assert public.pro_gift(gift,true,friend_id)->>'state'='wrong';
  perform set_config('request.jwt.claim.sub',payer::text,true);
  insert into public.subscriptions(user_id,status,trial_ends_at)
    values(payer,'trialing',now()+interval '4 days');
  assert public.my_pro_invite() is null;
  assert public.pro_gift(gift,true,friend_id)->>'state'='login';
  assert public.pro_gift(gift,null,null)->>'state'='unavailable';
  finish := (public.pro_gift(gift,true,payer)->>'until')::timestamptz;
  assert finish = now()+interval '4 days'+interval '6 months';
  assert public.pro_gift(gift,true,payer)->>'state'='claimed';
  assert not exists(select from public.plan_events where user_id=payer and kind in ('paid','renewed'));
  info := public.my_pro_invite();
  assert info->>'days'='14' and info->>'show'='true';
  assert not exists(select from public.pro_gifts where inviter_id=payer);
  first_link := split_part(public.my_pro_invite('issue')->>'single_use_link','=',2)::uuid;
  spare := split_part(public.my_pro_invite('issue')->>'single_use_link','=',2)::uuid;
  assert first_link<>spare and public.my_pro_invite()->>'remaining'='10';
  assert public.pro_gift(first_link,true,payer)->>'state'='wrong';
  assert public.my_pro_invite('dismiss')->>'show'='false';
  update public.pro_invite_prompts set dismissed_at=now()-interval '8 days' where owner_id=auth.uid();
  assert public.my_pro_invite()->>'show'='true';
  assert public.my_pro_invite('dismiss')->>'show'='false';
  update public.pro_invite_prompts set dismissed_at=now()-interval '8 days' where owner_id=auth.uid();
  assert public.my_pro_invite()->>'show'='false';
  update public.subscriptions set prepaid_until=now()+interval '1 month' where user_id=payer;
  assert public.my_pro_invite()->>'months'='1';
  update public.subscriptions set founding_member=true where user_id=payer;
  assert public.my_pro_invite()->>'months'='3';
  update public.subscriptions set founding_member=false where user_id=payer;
  insert into public.card_orders(user_id,plan,amount,status,period_start,period_end)
    values(payer,'year',60,'paid',now(),now()+interval '1 year');
  info := public.my_pro_invite('issue');
  upgraded := split_part(info->>'single_use_link','=',2)::uuid;
  assert info->>'months'='3' and upgraded<>first_link;
  insert into public.pro_gifts(max_uses) values(null) returning id into gift;
  assert public.pro_gift(gift)->>'state'='paid';
  assert public.pro_gift(gift,true,payer)->>'state'='paid';
  -- The review account has long-running Pro. Don't offer a claim it cannot use,
  -- and do not spend a friend's one-use link or award a referral on preview.
  insert into auth.users(id,email,email_confirmed_at) values(reviewer,reviewer||'@example.org',now());
  insert into public.user_keys(user_id,public_key,key_check) values(reviewer,repeat('r',44),'test');
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  insert into public.subscriptions(user_id,status,current_period_end)
    values(reviewer,'active',now()+interval '2 years');
  assert public.pro_gift(first_link) = '{"state":"paid"}'::jsonb;
  assert public.pro_gift(first_link,true,reviewer)->>'state'='paid';
  assert not exists(select from public.pro_gift_claims where gift_id=first_link);
  assert public.referral_months_this_year(payer)=0;
  update public.subscriptions set status='canceled',current_period_end=now()-interval '1 day'
    where user_id=reviewer;
  assert public.pro_gift(first_link)->>'state'='ready';
  perform set_config('request.jwt.claim.sub',friend_id::text,true);
  assert public.pro_gift(first_link)->>'days'='14';
  assert (public.pro_gift(first_link,true,friend_id)->>'until')::timestamptz=now()+interval '14 days';
  assert public.pro_gift(upgraded,true,friend_id)->>'state'='used';
  assert public.pro_gift(upgraded)->>'state'='used';
  assert public.my_pro_invite()->>'days'='14';
  assert public.my_pro_invite('share')->>'show'='false';
  update public.subscriptions set prepaid_until=now()+interval '1 month' where user_id=friend_id;
  assert public.referral_months_this_year(payer)=1;
  update public.subscriptions set prepaid_until=now()+interval '2 months' where user_id=friend_id;
  assert public.referral_months_this_year(payer)=1;
  assert (select bonus_until=finish+interval '1 month' from public.subscriptions where user_id=payer);
  for i in 2..11 loop
    next_id := gen_random_uuid();
    insert into auth.users(id,email,email_confirmed_at) values(next_id,next_id||'@example.org',now());
    insert into public.user_keys(user_id,public_key,key_check) values(next_id,repeat('c',44),'test');
    perform set_config('request.jwt.claim.sub',next_id::text,true);
    assert public.pro_gift(first_link,true,next_id)=exhausted;
    if previous_link is not null then
      assert public.pro_gift(previous_link,true,next_id)=exhausted;
    end if;
    info := public.pro_gift(upgraded,true,next_id);
    previous_link := upgraded;
    perform set_config('request.jwt.claim.sub',payer::text,true);
    upgraded := split_part(public.my_pro_invite('issue')->>'single_use_link','=',2)::uuid;
    perform set_config('request.jwt.claim.sub',next_id::text,true);
    if i<=10 then
      if i=10 then assert upgraded is null; upgraded:=spare; end if;
      assert (info->>'until')::timestamptz=now()+interval '3 months';
      update public.subscriptions set status='active',provider='suby',suby_plan='year',
        current_period_end=now()+interval '1 year' where user_id=next_id;
      assert public.my_pro_invite()->>'months'='3';
      assert public.referral_months_this_year(payer)=least(3,i);
    else
      assert upgraded is null;
      assert public.pro_gift(spare)=exhausted;
      assert public.pro_gift(spare,true,next_id)=exhausted;
      assert public.pro_gift(first_link)=exhausted;
    end if;
  end loop;
  assert (select count(*)=1 from public.plan_events where user_id=payer and kind in ('paid','renewed'));
  perform set_config('request.jwt.claim.sub',payer::text,true);
  assert public.my_pro_invite()->>'earned'='3';
  update public.subscriptions set prepaid_until=now()+interval '1 year' where user_id=payer;
  assert (select bonus_start=prepaid_until and bonus_until>bonus_start from public.subscriptions where user_id=payer);
  update public.subscriptions set status='canceled',current_period_end=now(),prepaid_until=now() where user_id=payer;
  assert public.my_plan()->>'status'='bonus';
  assert public.plan_of(payer)='pro';
  perform set_config('request.jwt.claim.sub',next_id::text,true);
  update public.pro_gifts set revoked=true where id=gift;
  assert public.pro_gift(gift,true,next_id)='{"state":"unavailable"}'::jsonb;
  update public.pro_gifts set revoked=false,expires_at=now()-interval '1 day' where id=gift;
  assert public.pro_gift(gift,true,next_id)='{"state":"unavailable"}'::jsonb;
end $$;
-- Legacy paid Suby accounts in 0.2.12 retry read once after checking billing.
do $$
declare
  legacy uuid := gen_random_uuid();
  info jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values(legacy,legacy||'@example.org',now());
  perform set_config('request.jwt.claim.sub',legacy::text,true);
  insert into public.subscriptions(user_id,status,provider,current_period_end)
    values(legacy,'active','suby',now()+interval '6 months');
  assert public.my_pro_invite()->>'needs_plan'='true';
  info := public.my_pro_invite();
  assert info->>'months'='1' and info->>'show'='true';
  assert not exists(select from public.pro_gifts where inviter_id=legacy);
  assert public.my_pro_invite('issue')->>'single_use_link' is not null;
  assert (select months=1 and max_uses=1 from public.pro_gifts where inviter_id=legacy);
  assert (select suby_plan is null from public.subscriptions where user_id=legacy);
  delete from public.plan_events where user_id=legacy;
  assert public.my_pro_invite('issue') is null;
  update public.subscriptions set suby_plan='year' where user_id=legacy;
  assert public.my_pro_invite()->>'months'='3';
  update public.subscriptions set current_period_end=now() where user_id=legacy;
  assert public.my_pro_invite() is null;
end $$;
rollback;
