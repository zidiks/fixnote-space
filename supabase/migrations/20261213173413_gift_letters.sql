-- Mail merge only. No sending, tracking pixels or remote fonts. The only variable
-- URL is the generated app link. Never interpolate recipient or free-form campaign
-- fields into HTML. Private messages are displayed in the app after verification.
create or replace view public.pro_gift_mail_merge with (security_invoker=true) as
with letters(locale,greeting,intro,note,signature,cta,personal,generic,deadline) as (
  values
    ('ru','Здравствуйте!',
     'Иногда хорошая идея начинается с пары слов в заметке. А продолжение приходит через неделю, когда вы уже забыли, как её назвали.',
     'Мы сделали Fixnote, чтобы к таким мыслям было легко вернуться. Дарим вам Pro, чтобы вы могли попробовать поиск по смыслу и продолжить начатое на любом устройстве.',
     'С любовью, команда Fixnote','Открыть подарок',
     'Войдите с почтой, на которую пришло это письмо, и примите подарок. Без карты и автопродления.',
     'Войдите в Fixnote и примите подарок. Без карты и автопродления.','Примите до '),
    ('en','Hello!',
     'Sometimes an idea starts with a few words in a note. A week later, you know exactly what comes next, but you can’t remember what you called the note.',
     'We built Fixnote to make it easy to pick up those threads. We’d love you to try Pro so you can find ideas by meaning and keep writing on any device.',
     'With love, the Fixnote team','Open your gift',
     'Sign in with the address that received this email to accept your gift. No card or automatic renewal.',
     'Sign in to Fixnote to accept your gift. No card or automatic renewal.','Accept before '),
    ('es','¡Hola!',
     'A veces una idea empieza con unas palabras en una nota. Una semana después se te ocurre cómo seguir, pero ya no recuerdas qué título le pusiste.',
     'Creamos Fixnote para que puedas retomar esas ideas con facilidad. Te regalamos Pro para que pruebes la búsqueda por significado y sigas escribiendo desde cualquier dispositivo.',
     'Con cariño, el equipo de Fixnote','Abrir el regalo',
     'Entra con el correo en el que recibiste este mensaje para aceptar tu regalo. Sin tarjeta ni renovación automática.',
     'Entra en Fixnote para aceptar tu regalo. Sin tarjeta ni renovación automática.','Acepta el regalo antes del ')
), mail as (
  select s.campaign,s.recipient_email as email,g.link,s.months,s.expires_at,
    case c.locale
      when 'ru' then 'Вам в подарок '||s.months||case s.months when 1 then ' месяц' when 3 then ' месяца' else ' месяцев' end||' Fixnote Pro'
      when 'es' then 'Te regalamos '||s.months||case s.months when 1 then ' mes' else ' meses' end||' de Fixnote Pro'
      else 'A gift for you — '||s.months||case s.months when 1 then ' month' else ' months' end||' of Fixnote Pro' end as subject,
    l.locale,l.greeting,l.intro,l.note,l.signature,l.cta,
    case when s.recipient_email is null then l.generic else l.personal end as instructions,
    l.deadline || to_char(s.expires_at at time zone 'UTC','YYYY-MM-DD HH24:MI UTC') as expiry
  from public.pro_gift_campaign_status s
  join public.pro_gifts g on g.id=s.id
  join public.pro_gift_campaigns c on c.campaign=s.campaign
  join letters l on l.locale=c.locale
  where s.status='ready'
)
select campaign,email,link,months,expires_at,subject,
  concat_ws(E'\n\n',subject,greeting,intro,note,signature,cta||E'\n'||link,instructions,expiry) as body,
  format($email$<!doctype html>
<html lang="%1$s"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>%2$s</title></head>
<body style="margin:0;background:#f8f6f4;color:#211f1c;font:15px/1.55 Arial,sans-serif">
<table role="presentation" width="100%%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%%" cellspacing="0" cellpadding="0" style="max-width:504px;background:#fff;border:1px solid #e5e3df;border-radius:16px">
<tr><td bgcolor="#ffede3" style="padding:32px 6%%;border-radius:15px 15px 0 0;background-image:linear-gradient(140deg,#ffede3 42%%,#ffc59e 42%% 57%%,#ff9859 57%% 72%%,#ec6100 72%% 87%%,#bc4904 87%%)">
<table role="presentation" aria-hidden="true" width="42" cellspacing="0" cellpadding="0" style="font-size:0;line-height:0">
<tr><td align="right"><div style="width:12px;height:9px;border:3px solid #ec6100;border-bottom:0;border-radius:9px 16px 0 9px"></div></td><td align="left"><div style="width:12px;height:9px;border:3px solid #ec6100;border-bottom:0;border-radius:16px 9px 9px 0"></div></td></tr>
<tr><td colspan="2" align="center" style="border:3px solid #211f1c;border-radius:3px"><div style="width:3px;height:6px;background:#ec6100"></div></td></tr>
<tr><td colspan="2" align="center"><div style="width:30px;border:3px solid #211f1c;border-top:0;border-radius:0 0 3px 3px"><div style="width:3px;height:14px;background:#ec6100"></div></div></td></tr></table>
</td></tr>
<tr><td align="left" style="padding:26px 6%%">
<h1 style="font:bold 22px/1.25 Arial,sans-serif;letter-spacing:-.4px;margin:0 0 18px">%2$s</h1>
<p style="margin:0 0 12px">%3$s</p><p style="margin:0 0 12px">%4$s</p><p style="margin:0 0 16px">%5$s</p>
<p style="font:bold 14px/1.5 Arial,sans-serif;margin:0 0 20px">%6$s</p>
<div style="padding-top:20px;border-top:1px solid #e5e3df">
<a href="%7$s" style="display:inline-block;padding:10px 16px;background:#211f1c;border-radius:8px;font:14px/1.4 Arial,sans-serif;color:white;text-decoration:none">%8$s</a>
<p style="margin:12px 0 0;font-size:13px;color:#726e6a">%9$s%10$s</p>
</div>
</td></tr></table></td></tr></table></body></html>$email$,
    locale,subject,greeting,intro,note,
    replace(signature,'Fixnote','<img src="https://fixnote.space/fixnote-wordmark.png" alt="Fixnote" width="51" height="12" referrerpolicy="no-referrer" style="display:inline-block;vertical-align:-1px;border:0;margin-left:2px">'),
    link,cta,instructions,coalesce('<br>'||expiry,'')) as html_body
from mail;
revoke all on public.pro_gift_mail_merge from public,anon,authenticated;
