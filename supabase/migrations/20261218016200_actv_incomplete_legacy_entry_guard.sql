begin;

-- Retained rows without an event or usable folio remain part of the historical
-- registry, but cannot represent an operational admission or personal claim.
create or replace function actv_payments.registration_entry_allowed(p_registration uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(
    select 1 from public.inscripciones r
    join public.eventos e on e.id=r.evento_id
    where r.id=p_registration and nullif(btrim(r.folio_asignado),'') is not null
      and not exists(select 1 from actv_payments.event_lifecycle l where l.event_id=r.evento_id and l.phase='cancelled')
      and ((r.actv_order_item_id is null and r.actv_eligible is null and r.monto_pagado::text ~ '^[0-9]+([.][0-9]+)?$')
        or exists(select 1 from actv_payments.items i cross join lateral actv_payments.financial_item_state(i.order_id) f
          where i.id=r.actv_order_item_id and f.item_id=i.id and f.eligible))
  )
$$;

notify pgrst,'reload schema';
commit;
