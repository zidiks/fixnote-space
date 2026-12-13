-- Run with psql -v ON_ERROR_STOP=1 against a local migrated Supabase.
begin;
do $$
declare
  payer uuid := gen_random_uuid();
  friend_id uuid := gen_random_uuid();
  next_id uuid;
  gift uuid;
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
  insert into public.pro_gifts(recipient_email,message,months)
    values(payer||'@example.org','private',6) returning id into gift;
  assert not (public.pro_gift(gift) ? 'message');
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
  assert info->>'months'='1' and info->>'show'='true';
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
  info := public.my_pro_invite('issue');
  upgraded := split_part(info->>'single_use_link','=',2)::uuid;
  assert info->>'months'='3' and upgraded<>first_link;
  insert into public.pro_gifts(max_uses) values(null) returning id into gift;
  assert public.pro_gift(gift,true,payer)->>'state'='paid';
  perform set_config('request.jwt.claim.sub',friend_id::text,true);
  assert public.pro_gift(first_link)->>'months'='1';
  assert (public.pro_gift(first_link,true,friend_id)->>'until')::timestamptz=now()+interval '1 month';
  assert public.pro_gift(upgraded,true,friend_id)->>'state'='used';
  assert public.my_pro_invite()->>'months'='1';
  assert public.my_pro_invite('share')->>'show'='false';
  for i in 2..11 loop
    next_id := gen_random_uuid();
    insert into auth.users(id,email,email_confirmed_at) values(next_id,next_id||'@example.org',now());
    insert into public.user_keys(user_id,public_key,key_check) values(next_id,repeat('c',44),'test');
    perform set_config('request.jwt.claim.sub',next_id::text,true);
    assert public.pro_gift(first_link,true,next_id)->>'state'='unavailable';
    if previous_link is not null then
      assert public.pro_gift(previous_link,true,next_id)->>'state'='unavailable';
    end if;
    info := public.pro_gift(upgraded,true,next_id);
    previous_link := upgraded;
    perform set_config('request.jwt.claim.sub',payer::text,true);
    upgraded := split_part(public.my_pro_invite('issue')->>'single_use_link','=',2)::uuid;
    perform set_config('request.jwt.claim.sub',next_id::text,true);
    if i<=10 then
      if i=10 then assert upgraded is null; upgraded:=spare; end if;
      assert (info->>'until')::timestamptz=now()+interval '3 months';
    else
      assert upgraded is null;
      assert public.pro_gift(spare,true,next_id)->>'state'='unavailable';
      assert public.pro_gift(first_link)->>'state'='unavailable';
    end if;
  end loop;
  update public.pro_gifts set revoked=true where id=gift;
  assert public.pro_gift(gift,true,next_id)->>'state'='unavailable';
  update public.pro_gifts set revoked=false,expires_at=now()-interval '1 day' where id=gift;
  assert public.pro_gift(gift,true,next_id)->>'state'='unavailable';
end $$;
rollback;
