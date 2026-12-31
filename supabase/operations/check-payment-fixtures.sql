-- Run read-only on a synthetic sandbox. No identifying or credential values in output.
with members as (
  select m.organizer_id,
    count(*) filter(where u.deleted_at is null and (u.banned_until is null or u.banned_until<now())) active_members,
    count(*) filter(where m.payment_admin and u.deleted_at is null and (u.banned_until is null or u.banned_until<now())
      and u.email_confirmed_at is not null and lower(u.email)=lower(p.email)
      and exists(select from auth.identities i where i.user_id=u.id)) verified_admins
  from actv_payments.members m join auth.users u on u.id=m.user_id left join public.perfiles p on p.id=m.user_id
  group by m.organizer_id
), races as (
  select e.organizer_id,
    count(*) filter(where e.online_enabled) stripe_enabled,
    count(*) filter(where e.mercadopago_enabled) mp_enabled,
    count(*) filter(where (e.online_enabled or e.mercadopago_enabled) and r.fecha>=current_date) upcoming_enabled,
    count(*) filter(where (e.online_enabled or e.mercadopago_enabled) and e.sandbox_fee_per_folio>0 and r.fecha>=current_date) upcoming_with_fee
  from actv_payments.events e join public.eventos r on r.id=e.event_id where e.live_mode=false group by e.organizer_id
), profiles as (
  select coalesce(m.active_members,0) as active_members,coalesce(m.verified_admins,0) as verified_admins,
    coalesce(a.ready and a.account_id like 'acct_%',false) stripe_ready,
    coalesce(b.ready and b.collector_id=c.collector_id and c.expires_at>now()+interval '5 minutes'
      and not c.needs_reauthorization and c.refresh_claim is null and c.public_key<>'' and c.access_ciphertext<>''
      and c.refresh_ciphertext<>'',false) mp_ready,
    coalesce(r.stripe_enabled,0) stripe_enabled,coalesce(r.mp_enabled,0) mp_enabled,
    coalesce(r.upcoming_enabled,0) upcoming_enabled,coalesce(r.upcoming_with_fee,0) upcoming_with_fee
  from actv_payments.organizers o left join members m on m.organizer_id=o.id left join races r on r.organizer_id=o.id
  left join actv_payments.accounts a on a.organizer_id=o.id and not a.live_mode
  left join actv_payments.mercadopago_accounts b on b.organizer_id=o.id and not b.live_mode
  left join actv_payments.mercadopago_credentials c on c.organizer_id=o.id and not c.live_mode
  where not exists(select from actv_payments.events where live_mode) and not exists(select from actv_payments.orders where live_mode)
    and (a.organizer_id is not null or b.organizer_id is not null or c.organizer_id is not null or r.stripe_enabled>0 or r.mp_enabled>0)
)
select active_members,verified_admins,stripe_ready,mp_ready,stripe_enabled,mp_enabled,upcoming_enabled,upcoming_with_fee,
  count(*) organizers,(select paused from actv_payments.sales_control) sales_paused
from profiles group by 1,2,3,4,5,6,7,8 order by 1 desc,2 desc,3 desc,4 desc;
