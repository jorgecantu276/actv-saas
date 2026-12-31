begin;

-- Only an ACTV manager can turn a new application into a membership.
-- Retain the decision independently of profile and organization deletion.
create table actv_payments.organizer_applications (
  id uuid primary key default gen_random_uuid(),
  applicant uuid not null,
  name text not null check (length(name) between 3 and 100),
  submitted_at timestamptz not null default clock_timestamp(),
  decision text check (decision in ('approved','declined')),
  reviewed_at timestamptz,
  reviewer uuid,
  organization uuid,
  check (reviewer is distinct from applicant),
  check ((decision is null) = (reviewer is null) and (reviewer is null) = (reviewed_at is null)),
  check ((decision is not distinct from 'approved') = (organization is not null))
);
alter table actv_payments.organizer_applications enable row level security;
revoke all on actv_payments.organizer_applications from public,anon,authenticated,service_role;
create unique index actv_one_organizer_application on actv_payments.organizer_applications(applicant)
  where decision is null;
create index actv_organizer_application_queue on actv_payments.organizer_applications(submitted_at,id)
  where decision is null;
create index actv_organizer_application_history on actv_payments.organizer_applications(applicant,submitted_at desc);
create index actv_mp_order_history on actv_payments.mercadopago_attempts(order_id,created_at desc,id);


create or replace function public.actv_organizer_signup(p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid:=auth.uid();
  title text:=btrim(p_name);
  current_org actv_payments.organizers;
  application actv_payments.organizer_applications;
begin
  if actv_payments.verified_email(u) is null then raise insufficient_privilege; end if;
  if title is null or length(title) not between 3 and 100 then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,11600));
  select o.* into current_org from actv_payments.members m
    join actv_payments.organizers o on o.id=m.organizer_id where m.user_id=u order by o.id limit 1;
  if found then return jsonb_build_object('organizer_id',current_org.id,'name',current_org.name); end if;
  select * into application from actv_payments.organizer_applications where applicant=u and decision is null;
  if not found then
    insert into actv_payments.organizer_applications(applicant,name) values(u,title) returning * into application;
  end if;
  return jsonb_build_object('request_id',application.id,'name',application.name,'status','pending');
end $$;

create function public.actv_organizer_applications(p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if actv_payments.is_manager(auth.uid()) is distinct from true then raise insufficient_privilege; end if;
  if p_offset is null or p_offset not between 0 and 100000 then raise invalid_parameter_value; end if;
  return (select coalesce(jsonb_agg(to_jsonb(q) order by q.submitted_at,q.id),'[]'::jsonb)
    from (select id,name,submitted_at,actv_payments.verified_email(applicant) as email,
      applicant=auth.uid() as own
      from actv_payments.organizer_applications where decision is null
      order by submitted_at,id offset p_offset limit 11) q);
end $$;

create function public.actv_review_organizer(p_request uuid,p_approve boolean,p_email text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  a actv_payments.organizer_applications;
  verified text;
  created uuid;
begin
  if actv_payments.is_manager(actor) is distinct from true then raise insufficient_privilege; end if;
  if p_approve is null then raise invalid_parameter_value; end if;
  select * into a from actv_payments.organizer_applications where id=p_request for update;
  if not found or a.applicant=actor then raise insufficient_privilege; end if;
  if a.decision is not null then
    if (a.decision='approved')<>p_approve then raise exception 'Solicitud resuelta' using errcode='PT409'; end if;
    return jsonb_build_object('status',a.decision);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(a.applicant::text,11600));
  if p_approve then
    verified:=actv_payments.verified_email(a.applicant);
    if verified is null or verified is distinct from p_email
       or exists(select from actv_payments.members where user_id=a.applicant) then
      raise exception 'Revisa el acceso actual' using errcode='PT409';
    end if;
    insert into public.perfiles(id,email,rol) values(a.applicant,verified,'Sin acceso') on conflict(id) do nothing;
    insert into actv_payments.organizers(name) values(a.name) returning id into created;
    insert into actv_payments.members(organizer_id,user_id,payment_admin) values(created,a.applicant,true);
  end if;
  update actv_payments.organizer_applications set reviewer=actor,reviewed_at=clock_timestamp(),
    decision=case when p_approve then 'approved' else 'declined' end,organization=created
    where id=a.id returning * into a;
  return jsonb_build_object('status',a.decision);
end $$;

-- Preserve the legacy MP RPC for older clients. Stripe reads do not consult OAuth.
create function public.actv_organizer_payment_status(p_event_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  e actv_payments.events;
  selected text;
begin
  select * into e from actv_payments.events where event_id=p_event_id;
  if not found or actv_payments.can_manage(auth.uid(),e.organizer_id) is distinct from true then
    raise insufficient_privilege;
  end if;
  select payment_provider_preference into selected from actv_payments.organizers where id=e.organizer_id;
  if selected='mercadopago' then
    return public.actv_mp_organizer_status(e.event_id) - 'collector_id';
  end if;
  return jsonb_build_object('provider',selected,'live_mode',e.live_mode,'online_enabled',e.online_enabled,
    'ready',exists(select from actv_payments.accounts a where a.organizer_id=e.organizer_id
      and a.live_mode=e.live_mode and a.ready));
end $$;
revoke all on function public.actv_organizer_applications(integer),public.actv_review_organizer(uuid,boolean,text),
  public.actv_organizer_payment_status(uuid) from public,anon,authenticated,service_role;
grant execute on function public.actv_organizer_applications(integer),public.actv_review_organizer(uuid,boolean,text),
  public.actv_organizer_payment_status(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.actv_organizer_events()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with owned as (
    select o.id,o.name from actv_payments.members m join actv_payments.organizers o on o.id=m.organizer_id
    where m.user_id=auth.uid() order by o.id
  )
  select jsonb_build_object(
    'organizer_id',(select id from owned order by id limit 1),
    'application',(select jsonb_build_object('name',name,'status',coalesce(decision,'pending'))
      from actv_payments.organizer_applications where applicant=auth.uid() and decision is distinct from 'approved'
        and not exists(select from owned) order by submitted_at desc limit 1),
    'organizer_name',(select name from owned order by id limit 1),
    'events',coalesce((
      select jsonb_agg(jsonb_build_object('organizer_id',o.id,'organizer_name',o.name,'event_id',e.id,'name',e.nombre_carrera,'slug',c.slug,'date',e.fecha)
        order by e.fecha desc,e.id)
      from actv_payments.events c join public.eventos e on e.id=c.event_id
      join owned o on o.id=c.organizer_id
    ),'[]'::jsonb)
  )
$function$
;

CREATE OR REPLACE FUNCTION actv_payments.order_json(p_order uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'order_id',o.id,'created_at',o.created_at,'status_token',o.status_token,'channel',o.channel,'state',o.state,
    'amount',o.amount,'currency',o.currency,'account_id',o.account_id,'live_mode',o.live_mode,
    'reader_id',o.reader_id,'expires_at',o.expires_at,'provider_session_id',o.provider_session_id,
    'provider_payment_id',o.provider_payment_id,'event_id',o.event_id,'buyer_email',o.buyer_email,
    'provider',o.payment_provider,'mercadopago_collector_id',o.mercadopago_collector_id,
    'provider_preference_id',o.mercadopago_preference_id,'mercadopago_payment_id',o.mercadopago_payment_id,
    'mercadopago_claim_id',o.mercadopago_claim_id,'stripe_elements',o.stripe_elements,
    'mercadopago_direct',o.mercadopago_direct,
    'application_fee_amount',o.application_fee_amount,
    'items',(select jsonb_agg(jsonb_build_object('name',i.name,'amount',i.amount) order by i.number)
             from actv_payments.items i where i.order_id=o.id),
    'registrations',coalesce((select jsonb_agg(jsonb_build_object(
        'id',r.id,'created_at',r.created_at,'folio_asignado',r.folio_asignado,
        'monto_pagado',r.monto_pagado,'paquete_comprado',r.paquete_comprado) order by i.number)
      from actv_payments.items i join public.inscripciones r on r.actv_order_item_id=i.id
      where i.order_id=o.id and o.state='issued' and r.actv_eligible),'[]'::jsonb)
  )
  from actv_payments.orders o where o.id=p_order
$function$
;

commit;
