-- Run once in the Fixnote production SQL editor after deploying gift-metrics.
-- pg_net starts the request after the ticket transaction commits.
select cron.schedule('fixnote-gift-metrics','5,35 6 * * *',$job$
  with queued as (
    insert into public.gift_exports(day) values ((now() at time zone 'Europe/Minsk')::date)
    on conflict(day) do update set ticket=gen_random_uuid(), queued_at=now()
      where gift_exports.sent_at is null and gift_exports.queued_at<now()-interval '10 minutes'
    returning ticket
  )
  select net.http_post(
    url:='https://nsteehqbmljuczxgkvae.supabase.co/functions/v1/gift-metrics',
    headers:=jsonb_build_object('Content-Type','application/json','x-gift-ticket',ticket::text),
    body:='{}'::jsonb,timeout_milliseconds:=25000
  ) from queued;
$job$);
