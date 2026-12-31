begin;

-- Lost-link assistance is a request for independent manager verification.
-- It never reads, assigns or rotates an order or payment itself.
create table actv_payments.guest_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  requester uuid not null references auth.users(id) on delete cascade,
  race_name text not null check(length(race_name) between 2 and 120),
  purchase_date date not null,
  amount_minor bigint not null check(amount_minor between 0 and 100000000),
  provider text not null check(provider in ('stripe','mercadopago','unknown')),
  created_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  resolution text
);
alter table actv_payments.guest_recovery_requests enable row level security;
revoke all on actv_payments.guest_recovery_requests from public,anon,authenticated,service_role;
create index guest_recovery_by_requester on actv_payments.guest_recovery_requests(requester,created_at desc);
create index guest_recovery_pending on actv_payments.guest_recovery_requests(created_at) where resolved_at is null;

create function public.actv_request_guest_recovery(p_race text,p_purchase_date date,p_amount_minor bigint,p_provider text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); existing uuid;
begin
 if actv_payments.verified_email(actor) is null then raise insufficient_privilege; end if;
 if p_race is null or length(btrim(p_race)) not between 2 and 120 or p_purchase_date is null
  or p_purchase_date>(now() at time zone 'America/Matamoros')::date or p_purchase_date<'2000-01-01'
  or p_amount_minor is null or p_amount_minor not between 0 and 100000000
  or p_provider is null or p_provider not in ('stripe','mercadopago','unknown') then
  raise exception 'Revisa los datos del pedido' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,20301));
 select id into existing from actv_payments.guest_recovery_requests
 where requester=actor and resolved_at is null and race_name=btrim(p_race)
 and purchase_date=p_purchase_date and amount_minor=p_amount_minor and provider=p_provider;
 if existing is not null then return jsonb_build_object('id',existing); end if;
 if (select count(*) from actv_payments.guest_recovery_requests where requester=actor
     and (resolved_at is null or created_at>now()-interval '24 hours'))>=3 then
  raise exception 'Ya tienes solicitudes registradas. Consulta su estado' using errcode='23514';
 end if;
 insert into actv_payments.guest_recovery_requests(requester,race_name,purchase_date,amount_minor,provider)
 values(actor,btrim(p_race),p_purchase_date,p_amount_minor,p_provider) returning id into existing;
 return jsonb_build_object('id',existing);
end $$;
create function public.actv_my_guest_recovery_requests() returns jsonb
language plpgsql stable security definer set search_path='' as $$ begin
 if actv_payments.verified_email(auth.uid()) is null then raise insufficient_privilege; end if;
 return (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]'::jsonb)
 from (select id,race_name,purchase_date,amount_minor,provider,created_at,resolved_at
 from actv_payments.guest_recovery_requests where requester=auth.uid() order by created_at desc limit 30) r);
end $$;
create function public.actv_guest_recovery_inbox(p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$ begin
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 if p_offset is null or p_offset not between 0 and 100000 then raise invalid_parameter_value; end if;
 return (select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at,r.id),'[]'::jsonb)
 from (select q.id,q.race_name,q.purchase_date,q.amount_minor,q.provider,q.created_at,u.email as email
 from actv_payments.guest_recovery_requests q join auth.users u on u.id=q.requester
 where q.resolved_at is null order by q.created_at,q.id offset p_offset limit 21) r);
end $$;
create function public.actv_complete_guest_recovery(p_request uuid,p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$ begin
 if not actv_payments.is_manager(auth.uid()) then raise insufficient_privilege; end if;
 if p_reason is null or length(btrim(p_reason)) not between 15 and 500 then raise invalid_parameter_value; end if;
 update actv_payments.guest_recovery_requests set resolved_at=clock_timestamp(),resolved_by=auth.uid(),resolution=btrim(p_reason)
 where id=p_request and resolved_at is null;
 if found then return true; end if;
 return exists(select 1 from actv_payments.guest_recovery_requests where id=p_request and resolved_at is not null);
end $$;
revoke all on function public.actv_request_guest_recovery(text,date,bigint,text),
 public.actv_my_guest_recovery_requests(),public.actv_guest_recovery_inbox(integer),public.actv_complete_guest_recovery(uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.actv_request_guest_recovery(text,date,bigint,text),
 public.actv_my_guest_recovery_requests(),public.actv_guest_recovery_inbox(integer),public.actv_complete_guest_recovery(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
