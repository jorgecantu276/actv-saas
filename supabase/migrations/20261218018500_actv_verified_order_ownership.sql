begin;

-- The typed buyer address remains accepted contact metadata. Authority over
-- an online order requires independent possession of its original private
-- status link, or an audited manager verification. No automatic email backfill.
create table actv_payments.online_order_owners (
  order_id uuid primary key references actv_payments.orders(id),
  user_id uuid not null references auth.users(id),
  linked_at timestamptz not null default clock_timestamp()
);
create index actv_online_order_owner_user on actv_payments.online_order_owners(user_id,order_id);

create table actv_payments.identity_recovery_audit (
  id bigint generated always as identity primary key,
  order_id uuid references actv_payments.orders(id),
  registration_id uuid references public.inscripciones(id),
  old_user_id uuid references auth.users(id),
  new_user_id uuid not null references auth.users(id),
  actor uuid not null references auth.users(id),
  proof text not null check(proof in ('private_link','provider_receipt','original_purchase','participant_identity')),
  reason text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  check ((order_id is not null) <> (registration_id is not null))
);
alter table actv_payments.online_order_owners enable row level security;
alter table actv_payments.identity_recovery_audit enable row level security;
revoke all on actv_payments.online_order_owners,actv_payments.identity_recovery_audit
  from public,anon,authenticated,service_role;
create trigger actv_identity_recovery_audit_immutable before update or delete on actv_payments.identity_recovery_audit
  for each row execute function actv_payments.guard_registration_audit();

create function public.actv_claim_online_order(p_order_id uuid,p_status_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid(); current_owner uuid; o actv_payments.orders;
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if actv_payments.verified_email(actor_id) is null then raise insufficient_privilege; end if;
  select * into o from actv_payments.orders where id=p_order_id and channel='online' for update;
  if o.id is null or p_status_token is null or o.status_token is distinct from p_status_token
     or o.state not in ('pending','review','issued','voided') then
    raise exception 'Enlace privado no disponible' using errcode='42501'; end if;
  select user_id into current_owner from actv_payments.online_order_owners where order_id=o.id;
  if current_owner=actor_id then return true; end if;
  if current_owner is not null then raise exception 'El pedido ya tiene titular. Solicita asistencia a ACTV.' using errcode='42501'; end if;
  insert into actv_payments.online_order_owners(order_id,user_id) values(o.id,actor_id);
  -- A buyer invitation issued before proof of purchase must not obstruct the
  -- verified purchaser's own invitation process.
  with revoked as (
    update actv_payments.participant_invitations v
      set revoked_at=clock_timestamp(),revoked_by=actor_id,revoked_reason='Buyer ownership verified for a different account'
      from public.inscripciones r join actv_payments.items i on i.id=r.actv_order_item_id
      where v.registration_id=r.id and i.order_id=o.id and v.verification_method='buyer_contact'
        and v.created_by<>actor_id and v.redeemed_at is null and v.revoked_at is null
      returning v.id,v.registration_id
  ) insert into actv_payments.participant_link_audit(invitation_id,registration_id,actor,action,reason)
    select id,registration_id,actor_id,'revoked','Buyer ownership verified for a different account' from revoked;
  insert into actv_payments.identity_recovery_audit(order_id,new_user_id,actor,proof,reason)
    values(o.id,actor_id,actor_id,'private_link','Confirmed account supplied original private status link');
  return true;
end $$;

-- Record ownership correction without rewriting a historical payment, contact,
-- or accepted participant snapshot. Rotate the prior access token so a lost
-- or misdirected link cannot regain access. A manager must certify independent
-- proof, not merely the typed email, and the recipient must already be verified.
create function public.actv_manager_link_online_order(
  p_order_id uuid,p_recipient_email text,p_proof text,p_reason text
) returns boolean language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid(); target uuid; current_owner uuid; o actv_payments.orders;
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(actor_id) then raise insufficient_privilege; end if;
  if p_proof is null or p_proof not in ('provider_receipt','original_purchase')
    or p_reason is null or length(btrim(p_reason)) not between 15 and 500
    or p_recipient_email is null or length(btrim(p_recipient_email)) not between 3 and 250 then raise invalid_parameter_value; end if;
  select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_recipient_email)) and u.email_confirmed_at is not null;
  if target is null then raise exception 'La cuenta destinataria debe tener correo confirmado' using errcode='22023'; end if;
  select * into o from actv_payments.orders where id=p_order_id and channel='online' for update;
  if o.id is null or o.state not in ('pending','review','issued','voided') then raise insufficient_privilege; end if;
  select user_id into current_owner from actv_payments.online_order_owners where order_id=o.id;
  -- A repeated manager action also has a legitimate purpose when the current
  -- owner lost the private link. Avoid rotating a token twice for the same
  -- attestation, within the same accepted ownership sequence.
  if current_owner=target and exists(select 1 from (
       select a.actor,a.proof,a.reason,a.new_user_id from actv_payments.identity_recovery_audit a
       where a.order_id=o.id order by a.id desc limit 1) last
       where last.actor=actor_id and last.proof=p_proof and last.reason=btrim(p_reason) and last.new_user_id=target) then return true; end if;
  insert into actv_payments.online_order_owners(order_id,user_id) values(o.id,target)
    on conflict(order_id) do update set user_id=excluded.user_id,linked_at=clock_timestamp();
  update actv_payments.orders set status_token=gen_random_uuid() where id=o.id;
  with revoked as (
    update actv_payments.participant_invitations v
      set revoked_at=clock_timestamp(),revoked_by=actor_id,revoked_reason='Buyer ownership independently corrected by ACTV'
      from public.inscripciones r join actv_payments.items i on i.id=r.actv_order_item_id
      where v.registration_id=r.id and i.order_id=o.id and v.verification_method='buyer_contact'
        and v.created_by<>target and v.redeemed_at is null and v.revoked_at is null
      returning v.id,v.registration_id
  ) insert into actv_payments.participant_link_audit(invitation_id,registration_id,actor,action,reason)
    select id,registration_id,actor_id,'revoked','Buyer ownership independently corrected by ACTV' from revoked;
  insert into actv_payments.identity_recovery_audit(order_id,old_user_id,new_user_id,actor,proof,reason)
    values(o.id,current_owner,target,actor_id,p_proof,btrim(p_reason));
  return true;
end $$;

create function public.actv_manager_correct_participant_owner(
  p_registration_id uuid,p_recipient_email text,p_reason text
) returns boolean language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid(); target uuid; current_owner uuid; race uuid; existing_registration uuid;
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not actv_payments.is_manager(actor_id) then raise insufficient_privilege; end if;
  if p_reason is null or length(btrim(p_reason)) not between 15 and 500
    or p_recipient_email is null or length(btrim(p_recipient_email)) not between 3 and 250 then raise invalid_parameter_value; end if;
  select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_recipient_email)) and u.email_confirmed_at is not null;
  if target is null then raise exception 'La cuenta destinataria debe tener correo confirmado' using errcode='22023'; end if;
  perform 1 from public.inscripciones where id=p_registration_id for update;
  select user_id,event_id into current_owner,race from actv_payments.runner_entries where registration_id=p_registration_id for update;
  if current_owner is null then raise exception 'El folio todavía no tiene titular vinculado' using errcode='23514'; end if;
  if current_owner=target then return true; end if;
  select registration_id into existing_registration from actv_payments.runner_entries where event_id=race and user_id=target;
  if existing_registration is not null then raise exception 'La cuenta ya tiene un folio vinculado en esta carrera' using errcode='23514'; end if;
  -- The public recognition slug belongs to the former account. Preserve
  -- attendance on the immutable registration and retire the former share link.
  update actv_payments.runner_entries set user_id=target,achievement_slug=null where registration_id=p_registration_id;
  insert into actv_payments.identity_recovery_audit(registration_id,old_user_id,new_user_id,actor,proof,reason)
    values(p_registration_id,current_owner,target,actor_id,'participant_identity',btrim(p_reason));
  return true;
end $$;

revoke all on function public.actv_claim_online_order(uuid,uuid),
  public.actv_manager_link_online_order(uuid,text,text,text),
  public.actv_manager_correct_participant_owner(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.actv_claim_online_order(uuid,uuid),
  public.actv_manager_link_online_order(uuid,text,text,text),
  public.actv_manager_correct_participant_owner(uuid,text,text) to authenticated;

create or replace function actv_payments.participant_link_buyer(p_actor uuid,p_registration uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.inscripciones r join actv_payments.items i on i.id=r.actv_order_item_id
    join actv_payments.online_order_owners owner on owner.order_id=i.order_id
    where r.id=p_registration and owner.user_id=p_actor and actv_payments.verified_email(p_actor) is not null)
$$;

create or replace function public.actv_my_online_orders(p_live_mode boolean,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare email text := actv_payments.verified_email(auth.uid());
begin
  if email is null then raise insufficient_privilege; end if;
  if p_live_mode is null or p_offset is null or p_offset not between 0 and 100000 then
    raise exception 'Página de pedidos inválida' using errcode='22023'; end if;
  return (
    with owned as (
      select o.id,o.state,o.created_at,o.status_token,
        coalesce(o.acceptance_context#>>'{event,name}',e.nombre_carrera) as event_name
      from actv_payments.orders o join public.eventos e on e.id=o.event_id
      where o.channel='online' and o.live_mode=p_live_mode
        and exists(select 1 from actv_payments.online_order_owners owner where owner.order_id=o.id and owner.user_id=auth.uid())
        and o.state in ('pending','review','issued','voided')
      order by o.created_at desc,o.id desc offset p_offset limit 11
    ) select jsonb_build_object(
      'orders',coalesce((select jsonb_agg(jsonb_build_object(
        'event_name',o.event_name,'status',o.state,'created_at',o.created_at,
        'status_path','/registro/estado?orden='||o.id||'#token='||o.status_token
      ) order by o.created_at desc,o.id desc) from (select * from owned order by created_at desc,id desc limit 10) o),'[]'::jsonb),
      'has_more',(select count(*)>10 from owned)
    )
  );
end $$;

create or replace function public.actv_my_unresolved_online_orders(p_live_mode boolean, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  email text := actv_payments.verified_email(auth.uid());
begin
  if email is null then raise insufficient_privilege; end if;
  return (
    with owned_orders as (
      select o.id, o.state, o.created_at, o.status_token,
        coalesce(o.acceptance_context#>>'{event,name}', e.nombre_carrera) as event_name
      from actv_payments.orders o
      join public.eventos e on e.id=o.event_id
      where o.channel='online' and o.live_mode=p_live_mode
        and o.state in ('pending','review')
        and exists(select 1 from actv_payments.online_order_owners owner where owner.order_id=o.id and owner.user_id=auth.uid())
      order by o.created_at desc, o.id desc
      offset greatest(0,coalesce(p_offset,0)) limit 11
    )
    select jsonb_build_object(
      'orders',coalesce((
        select jsonb_agg(jsonb_build_object(
          'event_name',orders.event_name,'status',orders.state,'created_at',orders.created_at,
          'status_path','/registro/estado?orden=' || orders.id || '#token=' || orders.status_token
        ) order by orders.created_at desc,orders.id desc)
        from (select * from owned_orders order by created_at desc,id desc limit 10) orders
      ),'[]'::jsonb),
      'has_more',(select count(*)>10 from owned_orders)
    )
  );
end $$;


create or replace function actv_payments.runner_registrations(p_user uuid)
returns table(registration_id uuid,event_id uuid,event_name text,event_date date,folio text,attended boolean,personal boolean,achievement_slug text)
language sql stable set search_path='' as $$
 select r.id,e.id,coalesce(s.effective#>>'{event,name}',e.nombre_carrera),
 case when coalesce(a.present,false) then coalesce(a.observed_event_date,(s.original#>>'{event,date}')::date,(s.effective#>>'{event,date}')::date,e.fecha) else e.fecha end,r.folio_asignado,
 coalesce(a.present,false) and own.registration_id is not null,own.registration_id is not null,own.achievement_slug
 from public.inscripciones r join public.eventos e on e.id=r.evento_id
 left join actv_payments.registration_snapshots s on s.registration_id=r.id
 left join actv_payments.items i on i.id=r.actv_order_item_id left join actv_payments.orders o on o.id=i.order_id
 left join actv_payments.attendance_state a on a.registration_id=r.id
 left join actv_payments.runner_entries own on own.registration_id=r.id and own.user_id=p_user
 where r.folio_asignado is not null and (own.registration_id is not null or (o.channel='online'
 and actv_payments.verified_email(p_user) is not null
 and exists(select 1 from actv_payments.online_order_owners owner where owner.order_id=o.id and owner.user_id=p_user) and exists(select 1 from actv_payments.captures c where c.order_id=o.id)))
$$;

-- The private stable reader materializes the complete result using one
-- statement snapshot. The public POST wrapper logs only successful exports.
create table actv_payments.operational_export_audit(
  id bigint generated always as identity primary key,
  actor_id uuid not null references auth.users(id),
  kind text not null check(kind in ('athletes','clubs','roster')),
  event_id uuid references public.eventos(id),
  row_count integer not null check(row_count>=0),
  exported_at timestamptz not null default clock_timestamp(),
  check((kind='roster')=(event_id is not null))
);
alter table actv_payments.operational_export_audit enable row level security;
revoke all on table actv_payments.operational_export_audit from public,anon,authenticated,service_role;
create trigger actv_operational_export_audit_immutable before update or delete on actv_payments.operational_export_audit
  for each row execute function actv_payments.guard_registration_audit();

create function actv_payments.operations_export_snapshot(
  p_kind text, p_query text default '', p_sort text default null,
  p_club text default '', p_event_id uuid default null, p_filter text default 'all'
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_page jsonb;
  v_rows jsonb:='[]'::jsonb;
  v_total bigint;
  v_offset integer:=0;
  v_limit constant integer:=100;
begin
  if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
  if p_kind is null or p_kind not in ('athletes','clubs','roster') then
    raise exception 'Tipo de exportación inválido' using errcode='22023'; end if;
  -- Event staff still have normal assigned-event directory search. Exporting
  -- the entire central athlete/club directory requires ACTV administration.
  if p_kind in ('athletes','clubs') and not actv_payments.is_manager(auth.uid()) then
    raise insufficient_privilege; end if;
  if p_kind='roster' and (actv_payments.role(auth.uid()) not in ('manager','moderator') or p_event_id is null or actv_payments.can_sell(auth.uid(),p_event_id) is distinct from true) then
    raise insufficient_privilege; end if;

  loop
    case p_kind
      when 'athletes' then v_page:=public.actv_operations_athletes_page(p_query,p_club,coalesce(p_sort,'nombre_asc'),v_offset,v_limit);
      when 'clubs' then v_page:=public.actv_operations_clubs(p_query,v_offset,v_limit,coalesce(p_sort,'az'));
      when 'roster' then v_page:=public.actv_operations_roster(p_event_id,p_query,v_offset,v_limit,p_filter,coalesce(p_sort,'folio_asc'));
    end case;
    v_total:=coalesce(v_total,(v_page->>'total')::bigint);
    if v_total is null or v_total<0 or (v_page->>'total')::bigint is distinct from v_total
      or jsonb_typeof(v_page->'rows') is distinct from 'array'
      or jsonb_array_length(v_page->'rows')<>least(v_limit,v_total-v_offset) then
      raise exception 'No se confirmó el contenido de la exportación.'; end if;
    if p_kind='roster' and (v_page->>'can_sell')::boolean is distinct from true then
      raise insufficient_privilege; end if;
    v_rows:=v_rows||(v_page->'rows');
    exit when v_offset+v_limit>=v_total;
    v_offset:=v_offset+v_limit;
  end loop;

  if (select count(distinct value->>'id') from jsonb_array_elements(v_rows) as entry(value))<>v_total then
    raise exception 'No se confirmó la identidad de todos los registros de la exportación.'; end if;
  return jsonb_build_object('total',v_total,'rows',v_rows);
end $$;


revoke all on function actv_payments.operations_export_snapshot(text,text,text,text,uuid,text)
  from public,anon,authenticated,service_role;

create or replace function public.actv_operations_export(
  p_kind text, p_query text default '', p_sort text default null,
  p_club text default '', p_event_id uuid default null, p_filter text default 'all'
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_result jsonb;
begin
  select actv_payments.operations_export_snapshot(p_kind,p_query,p_sort,p_club,p_event_id,p_filter) into v_result;
  insert into actv_payments.operational_export_audit(actor_id,kind,event_id,row_count)
    values(auth.uid(),p_kind,case when p_kind='roster' then p_event_id end,(v_result->>'total')::integer);
  return v_result;
end $$;
revoke all on function public.actv_operations_export(text,text,text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.actv_operations_export(text,text,text,text,uuid,text) to authenticated;

-- Administrative password changes can seize the personal side of an adopted
-- identity. New staff use independently verified email account access;
-- legacy staff keep their existing credentials and self-service recovery.
create or replace function public.actv_staff_password_target(p_user uuid) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
  raise exception 'La cuenta se recupera desde el correo de su titular' using errcode='42501';
end $$;

create or replace function public.actv_participant_link_status(p_registration_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r public.inscripciones; own boolean; can_invite boolean; begin
  select * into r from public.inscripciones where id=p_registration_id;
  own:=exists(select 1 from actv_payments.runner_entries where registration_id=r.id and user_id=auth.uid());
  can_invite:=actv_payments.can_invite_participant(auth.uid(),r.id);
  if r.id is null or (not own and not can_invite) then raise insufficient_privilege; end if;
  return jsonb_build_object('registration_id',r.id,'event_id',r.evento_id,'folio',r.folio_asignado,'personal',own,
    'linked',exists(select 1 from actv_payments.runner_entries where registration_id=r.id),
    'can_invite',can_invite and actv_payments.participant_linkable(r.id)
      and not exists(select 1 from actv_payments.runner_entries where registration_id=r.id),
    'staff_verification',actv_payments.can_sell(auth.uid(),r.evento_id),
    'can_correct_owner',actv_payments.is_manager(auth.uid()) and exists(select 1 from actv_payments.runner_entries where registration_id=r.id),
    'payment_known',r.actv_eligible is not null,
    'invitation',(select actv_payments.participant_invitation_json(v.id) from actv_payments.participant_invitations v
      where v.registration_id=r.id order by v.created_at desc,v.id desc limit 1));
end $$;

create or replace function actv_payments.accept_participant_invitation(p_id uuid) returns jsonb
language plpgsql set search_path='' as $$
declare invitation actv_payments.participant_invitations; r public.inscripciones; r_id uuid; begin
  perform pg_advisory_xact_lock(20261126,12100);
  if actv_payments.verified_email(auth.uid()) is null then raise insufficient_privilege; end if;
  select registration_id into r_id from actv_payments.participant_invitations where id=p_id;
  select * into r from public.inscripciones where id=r_id for update;
  select * into invitation from actv_payments.participant_invitations where id=p_id for update;
  if invitation.id is null or invitation.recipient_email is distinct from actv_payments.verified_email(auth.uid()) then
    raise exception 'Invitación no disponible para esta cuenta' using errcode='P0002'; end if;
  if invitation.redeemed_by=auth.uid() and exists(select 1 from actv_payments.runner_entries
    where registration_id=r.id and user_id=auth.uid()) then
    return jsonb_build_object('registration_id',r.id,'event_id',r.evento_id,'folio',r.folio_asignado,'state','linked');
  end if;
  if invitation.redeemed_at is not null or invitation.revoked_at is not null or invitation.expires_at<=clock_timestamp()
    or (invitation.verification_method='buyer_contact' and not actv_payments.participant_link_buyer(invitation.created_by,r.id))
    or not actv_payments.participant_linkable(r.id) then raise exception 'Invitación vencida o inscripción no disponible' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text||':'||r.evento_id::text,11602));
  insert into actv_payments.runner_entries(registration_id,event_id,user_id) values(r.id,r.evento_id,auth.uid()) on conflict do nothing;
  if not found then raise exception 'La inscripción o esta edición ya tienen una titularidad conservada' using errcode='23514'; end if;
  update actv_payments.participant_invitations set redeemed_at=clock_timestamp(),redeemed_by=auth.uid() where id=invitation.id;
  insert into actv_payments.participant_link_audit(invitation_id,registration_id,actor,action,reason)
    values(invitation.id,r.id,auth.uid(),'linked','Verified recipient accepted invitation');
  return jsonb_build_object('registration_id',r.id,'event_id',r.evento_id,'folio',r.folio_asignado,'state','linked');
end $$;

create or replace function public.actv_my_participant_links(p_offset integer default 0,p_limit integer default 25) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare email text:=actv_payments.verified_email(auth.uid()); begin
  if email is null then raise insufficient_privilege; end if;
  if p_offset is null or p_offset not between 0 and 1000000 or p_limit is null or p_limit not between 1 and 100 then raise invalid_parameter_value; end if;
  return jsonb_build_object('total',(select count(*) from public.inscripciones r where
      actv_payments.participant_link_buyer(auth.uid(),r.id) or exists(select 1 from actv_payments.runner_entries where registration_id=r.id and user_id=auth.uid())),
    'registrations',coalesce((select jsonb_agg(value order by event_date desc,id) from (
      select r.id,e.fecha as event_date,jsonb_build_object('registration_id',r.id,'event_id',r.evento_id,'event_name',e.nombre_carrera,
        'folio',r.folio_asignado,'participant_name',concat_ws(' ',s.effective#>>'{participant,nombre}',s.effective#>>'{participant,apellido}'),
        'personal',exists(select 1 from actv_payments.runner_entries where registration_id=r.id and user_id=auth.uid()),
        'can_invite',actv_payments.can_invite_participant(auth.uid(),r.id) and actv_payments.participant_linkable(r.id)
          and not exists(select 1 from actv_payments.runner_entries where registration_id=r.id)) as value
      from public.inscripciones r join public.eventos e on e.id=r.evento_id
      left join actv_payments.registration_snapshots s on s.registration_id=r.id
      where actv_payments.participant_link_buyer(auth.uid(),r.id) or exists(select 1 from actv_payments.runner_entries where registration_id=r.id and user_id=auth.uid())
      order by e.fecha desc,r.id offset p_offset limit p_limit) x),'[]'::jsonb),
    'incoming_total',(select count(*) from actv_payments.participant_invitations v where v.recipient_email=email
      and v.revoked_at is null and v.redeemed_at is null and v.expires_at>clock_timestamp()
      and (v.verification_method<>'buyer_contact' or actv_payments.participant_link_buyer(v.created_by,v.registration_id))
      and actv_payments.participant_linkable(v.registration_id)),
    'incoming',coalesce((select jsonb_agg(value order by created_at desc,id) from (
      select v.id,v.created_at,actv_payments.participant_invitation_json(v.id)||jsonb_build_object('event_name',e.nombre_carrera) as value
      from actv_payments.participant_invitations v join public.inscripciones r on r.id=v.registration_id
      join public.eventos e on e.id=r.evento_id where v.recipient_email=email
        and v.revoked_at is null and v.redeemed_at is null and v.expires_at>clock_timestamp()
        and (v.verification_method<>'buyer_contact' or actv_payments.participant_link_buyer(v.created_by,v.registration_id))
      and actv_payments.participant_linkable(v.registration_id)
      order by v.created_at desc,v.id desc offset p_offset limit p_limit) x),'[]'::jsonb));
end $$;


notify pgrst,'reload schema';
commit;
