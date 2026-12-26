-- The polling endpoint receives a single JSON object, not a row set.
begin;
do $$
declare
  u uuid := gen_random_uuid();
  req uuid;
  key_hash text := repeat('a',64);
  result jsonb;
begin
  assert not has_function_privilege('authenticated','public.claim_extension_request(uuid,text)','execute');
  assert has_function_privilege('service_role','public.claim_extension_request(uuid,text)','execute');
  insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.org',now());
  insert into public.user_keys(user_id,public_key,key_check) values(u,repeat('a',44),'test');
  perform set_config('request.jwt.claim.sub',u::text,true);
  insert into public.extension_requests(secret_hash,label,code)
    values(key_hash,'Chrome','AB42') returning id into req;
  assert public.claim_extension_request(req,key_hash)='{"state":"pending"}'::jsonb;
  assert public.answer_extension_request(req,true);
  assert public.claim_extension_request(req,repeat('b',64))='{"state":"forbidden"}'::jsonb;
  result := public.claim_extension_request(req,key_hash);
  assert result=jsonb_build_object('state','approved','user_id',u,'label','Chrome');
  assert public.claim_extension_request(req,key_hash)='{"state":"gone"}'::jsonb;
  insert into public.extension_requests(secret_hash,label,code)
    values(key_hash,'Chrome','AB43') returning id into req;
  assert public.answer_extension_request(req,false);
  assert public.claim_extension_request(req,key_hash)='{"state":"denied"}'::jsonb;
  assert public.claim_extension_request(req,key_hash)='{"state":"gone"}'::jsonb;
end $$;
rollback;
