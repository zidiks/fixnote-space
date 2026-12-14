-- Local only. No emails are sent.
begin;
do $$
declare
  u uuid := gen_random_uuid();
  mail text := u||'@example.org';
  first_id uuid;
  second_id uuid;
begin
  assert not has_table_privilege('authenticated','public.pro_gift_campaigns','insert');
  assert not has_table_privilege('anon','public.pro_gift_mail_merge','select');
  assert not has_table_privilege('authenticated','public.pro_gift_campaign_status','select');
  assert not has_table_privilege('authenticated','public.pro_gift_mail_merge','select');
  insert into auth.users(id,email,email_confirmed_at) values(u,mail,now());
  insert into public.user_keys(user_id,public_key,key_check) values(u,repeat('a',44),'test');
  perform set_config('request.jwt.claim.sub',u::text,true);
  insert into public.email_suppressions(email_hash,reason) values
    (encode(sha256(convert_to('blocked@example.org','UTF8')),'hex'),'complaint');
  insert into public.pro_gift_campaigns(campaign,recipients,expires_at,message,signature)
  values ('test-personal',upper(mail)||E'; blocked@example.org\r\n '||mail,now()+interval '2 days','secret letter','Team');
  assert (select recipients is null from public.pro_gift_campaigns where campaign='test-personal');
  assert (select count(*)=2 from public.pro_gift_campaign_status where campaign='test-personal');
  assert (select count(*)=1 from public.pro_gift_mail_merge where campaign='test-personal');
  assert (select email=mail and position(link in body)>0 and position('secret letter' in body)=0
      and position('UTC' in body)>0 and position('С любовью, команда Fixnote' in body) between 1 and position(link in body)
      and position('href="'||link||'"' in html_body)>0 and position('secret letter' in html_body)=0
      and position('С любовью, команда <img src="https://fixnote.space/fixnote-wordmark.png" alt="Fixnote"' in html_body) between 1 and position(link in html_body)
      and position('UTC' in html_body)>0 and regexp_count(html_body,'<img')=1
      and position(mail in html_body)=0 from public.pro_gift_mail_merge where campaign='test-personal');
  select id into first_id from public.pro_gifts where campaign='test-personal' and recipient_email=mail;
  assert public.pro_gift(first_id)->>'message'='secret letter';
  assert public.pro_gift(first_id,true,u)->>'state'='success';
  assert not exists(select from public.pro_gift_mail_merge where campaign='test-personal');
  begin
    insert into public.pro_gift_campaigns(campaign,recipients) values('test-invalid',mail||',invalid');
    raise exception 'Unexpected campaign' using errcode='23514';
  exception when raise_exception then null;
  end;
  assert not exists(select from public.pro_gift_campaigns where campaign='test-invalid');
  insert into public.pro_gift_campaigns(campaign,kind,quantity,months,locale) values
    ('test-codes','codes',3,1,'es'),('test-shared','shared',25,6,'en'),
    ('test-open','unlimited',null,12,'ru');
  assert (select count(*)=3 from public.pro_gift_mail_merge where campaign='test-codes');
  assert (select remaining=25 from public.pro_gift_campaign_status where campaign='test-shared');
  assert (select max_uses is null from public.pro_gift_campaign_status where campaign='test-open');
  assert (select bool_and(position('Con cariño, el equipo de <img' in html_body)>0 and
    position(link in body)>0 and position('UTC' in html_body)=0) from public.pro_gift_mail_merge where campaign='test-codes');
  assert (select position('With love, the <img' in html_body)>0 and subject like '%6 months%' from public.pro_gift_mail_merge where campaign='test-shared');
  select id into first_id from public.pro_gifts where campaign='test-codes' limit 1;
  select id into second_id from public.pro_gifts where campaign='test-codes' and id<>first_id limit 1;
  assert public.pro_gift(first_id,true,u)->>'state'='success';
  assert public.pro_gift(second_id,true,u)->>'state'='unavailable';
  assert (select count(*)=2 from public.pro_gift_mail_merge where campaign='test-codes');
  assert (select activations=1 and available_uses=2 from public.pro_gift_campaign_summary where campaign='test-codes');
  assert (select available_uses is null from public.pro_gift_campaign_summary where campaign='test-open');
  assert (select suppressed_links=1 and ready_links=0 from public.pro_gift_campaign_summary where campaign='test-personal');
  update public.pro_gift_campaigns set revoked=true where campaign='test-codes';
  assert not exists(select from public.pro_gift_mail_merge where campaign='test-codes');
  assert (select bool_and(revoked) from public.pro_gifts where campaign='test-codes');
  assert public.pro_gift(first_id,true,u)->>'state'='claimed';
  update public.pro_gifts set expires_at=now()-interval '1 hour' where campaign='test-shared';
  assert not exists(select from public.pro_gift_mail_merge where campaign='test-shared');
  assert public.pro_gift((select id from public.pro_gifts where campaign='test-open'))->>'state'='ready';
  update public.pro_gifts set revoked=true where campaign='test-open';
  assert not exists(select from public.pro_gift_mail_merge where campaign='test-open');
end $$;

-- Viewing a shared link does not reserve the last gift.
do $$
declare
  exhausted constant jsonb := '{"state":"unavailable","reason":"exhausted"}';
  gift_uuid uuid;
  u uuid;
begin
  insert into public.pro_gift_campaigns(campaign,kind,quantity,message)
    values ('test-limit','shared',2,'private message');
  select id into gift_uuid from public.pro_gifts where campaign='test-limit';
  for i in 1..2 loop
    u := gen_random_uuid();
    insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.org',now());
    insert into public.user_keys(user_id,public_key,key_check) values(u,repeat('a',44),'test');
    perform set_config('request.jwt.claim.sub',u::text,true);
    assert public.pro_gift(gift_uuid)->>'state'='ready';
    assert public.pro_gift(gift_uuid,true,u)->>'state'='success';
    assert public.pro_gift(gift_uuid)->>'state'='claimed';
  end loop;
  perform set_config('request.jwt.claim.sub','',true);
  assert public.pro_gift(gift_uuid)=exhausted;
  u := gen_random_uuid();
  insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.org',now());
  insert into public.user_keys(user_id,public_key,key_check) values(u,repeat('a',44),'test');
  perform set_config('request.jwt.claim.sub',u::text,true);
  assert public.pro_gift(gift_uuid)=exhausted;
  assert public.pro_gift(gift_uuid,true,u)=exhausted;
  assert (select count(*)=2 from public.pro_gift_claims where gift_id=gift_uuid);
  assert not exists(select from public.subscriptions where user_id=u);
  update public.pro_gifts set expires_at=now()-interval '1 hour' where id=gift_uuid;
  assert public.pro_gift(gift_uuid)='{"state":"unavailable"}'::jsonb;
  update public.pro_gifts set revoked=true,expires_at=now()+interval '1 day' where id=gift_uuid;
  assert public.pro_gift(gift_uuid)='{"state":"unavailable"}'::jsonb;
end $$;
rollback;
