begin;

-- A revision reflects only fields that affect the race editor and current
-- registration configuration. Sales can allocate folios without invalidating
-- an unrelated draft. The version is opaque and is not an authorization token.
create function actv_payments.race_edit_revision(p_event_id uuid)
returns text language sql stable security definer set search_path='' as $$
  select md5(jsonb_build_object(
    'name',e.nombre_carrera,'date',e.fecha,'distance',e.distancia,'capacity',e.cupo_maximo,
    'price',e.precio_1,'package',e.nombre_precio_1,'price2',e.precio_2,'package2',e.nombre_precio_2,
    'description',e.descripcion,'image',to_jsonb(e)->>'imagen_evento',
    'configuration',jsonb_build_object('owner',c.organizer_id,'mode',c.live_mode,
      'stripe_enabled',c.online_enabled,'mp_enabled',c.mercadopago_enabled,
      'slug',c.slug,'reader',c.reader_id,'relay_size',c.online_relay_size)
  )::text)
  from public.eventos e left join actv_payments.events c on c.event_id=e.id
  where e.id=p_event_id
$$;
revoke all on function actv_payments.race_edit_revision(uuid) from public,anon,authenticated,service_role;

create or replace function public.actv_operations_event(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_value jsonb;
begin
  if not actv_payments.can_operate_event(auth.uid(),p_event_id) then raise exception 'Evento no asignado' using errcode='42501'; end if;
  select to_jsonb(e)||jsonb_build_object('can_sell',actv_payments.can_sell(auth.uid(),e.id),
    'can_manage',actv_payments.is_manager(auth.uid()) or exists(select 1 from actv_payments.members where organizer_id=c.organizer_id and user_id=auth.uid()),
    'can_edit_logistics',actv_payments.can_edit_race_logistics(auth.uid(),e.id),
    'public_details',actv_payments.race_logistics_display(e.id),
    'live_mode',coalesce(c.live_mode,false),'online_enabled',coalesce(c.online_enabled,false),'slug',c.slug,
    'reader_id',c.reader_id,'ready',coalesce(a.ready,false),
    'edit_revision',case when actv_payments.is_manager(auth.uid()) or exists(
      select 1 from actv_payments.members where organizer_id=c.organizer_id and user_id=auth.uid())
      then actv_payments.race_edit_revision(e.id) end)
  into v_value from public.eventos e left join actv_payments.events c on c.event_id=e.id
    left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode where e.id=p_event_id;
  return v_value;
end $$;

-- Existing event mutations share the advisory/row lock order of the original
-- race writer. Both direct provider toggles and the original writer must
-- acquire the configuration row before changing its publication flags.
create function public.actv_operations_save_event_guarded(
  p_event_id uuid, p_expected_revision text, p_values jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare owner_id uuid; result jsonb;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_event_id is null then raise exception 'Datos inválidos' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  perform 1 from public.eventos where id=p_event_id for update;
  if not found then raise exception 'Evento no asignado' using errcode='42501'; end if;
  select organizer_id into owner_id from actv_payments.events where event_id=p_event_id for update;
  if not actv_payments.is_manager(auth.uid()) and not exists(
    select 1 from actv_payments.members where organizer_id=owner_id and user_id=auth.uid()
  ) then raise exception 'No autorizado' using errcode='42501'; end if;
  if p_expected_revision is null or p_expected_revision is distinct from actv_payments.race_edit_revision(p_event_id) then
    raise exception 'La carrera cambió en otra sesión. Recarga sus datos antes de guardar.' using errcode='PT409';
  end if;
  result:=public.actv_operations_save_event(p_event_id,p_values);
  return result || jsonb_build_object('event',public.actv_operations_event(p_event_id));
end $$;
revoke all on function public.actv_operations_save_event_guarded(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.actv_operations_save_event_guarded(uuid,text,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
