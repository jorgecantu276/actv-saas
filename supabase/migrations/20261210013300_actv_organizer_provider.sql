begin;

-- Null preserves the availability configured for organizers before this migration.
alter table actv_payments.organizers add column payment_provider_preference text
  check (payment_provider_preference in ('stripe','mercadopago'));

create function public.actv_organizer_payment_provider(p_event_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_organizer uuid; v_provider text;
begin
  select e.organizer_id into v_organizer from actv_payments.events e where e.event_id=p_event_id;
  if v_organizer is null or not actv_payments.can_manage(auth.uid(),v_organizer) then
    raise exception 'Organizador no autorizado' using errcode='42501';
  end if;
  select payment_provider_preference into v_provider from actv_payments.organizers where id=v_organizer;
  return jsonb_build_object('organizer_id',v_organizer,'provider',v_provider);
end $$;

create function public.actv_set_organizer_payment_provider(p_event_id uuid,p_provider text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_organizer uuid;
begin
  if p_provider is null or p_provider not in ('stripe','mercadopago') then
    raise exception 'Proveedor no válido' using errcode='22023';
  end if;
  select e.organizer_id into v_organizer from actv_payments.events e where e.event_id=p_event_id;
  if v_organizer is null or not actv_payments.can_manage(auth.uid(),v_organizer) then
    raise exception 'Organizador no autorizado' using errcode='42501';
  end if;
  update actv_payments.organizers set payment_provider_preference=p_provider where id=v_organizer;
  return jsonb_build_object('organizer_id',v_organizer,'provider',p_provider);
end $$;

create function actv_payments.enforce_organizer_payment_provider()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_provider text;
begin
  if new.channel='online' then
    select payment_provider_preference into v_provider from actv_payments.organizers
      where id=new.organizer_id for share;
    if v_provider is not null and v_provider is distinct from new.payment_provider then
      raise exception 'El organizador seleccionó otro proveedor de pago' using errcode='23514';
    end if;
  end if;
  return new;
end $$;

create trigger actv_enforce_organizer_payment_provider before insert on actv_payments.orders
for each row execute function actv_payments.enforce_organizer_payment_provider();

revoke all on function public.actv_organizer_payment_provider(uuid),
  public.actv_set_organizer_payment_provider(uuid,text) from public,anon,authenticated;
grant execute on function public.actv_organizer_payment_provider(uuid),
  public.actv_set_organizer_payment_provider(uuid,text) to authenticated;
revoke all on function actv_payments.enforce_organizer_payment_provider() from public,anon,authenticated;

create or replace function actv_payments.catalog_before_registration_snapshots(p_event_id uuid default null,p_slug text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',e.id,'event_id',e.id,'slug',coalesce(c.slug,e.id::text),
    'name',e.nombre_carrera,'date',e.fecha,'description',e.descripcion,'currency','mxn',
    'payment_providers',array_remove(array[
      case when c.online_enabled and a.ready and (o.payment_provider_preference is null or o.payment_provider_preference='stripe') then 'stripe' end,
      case when c.mercadopago_enabled and m.ready and (o.payment_provider_preference is null or o.payment_provider_preference='mercadopago') then 'mercadopago' end],null),
    'available',greatest(0,e.cupo_maximo-actv_payments.used(e.id)),'options',p.options,'packages',p.options)
  from public.eventos e join actv_payments.events c on e.id=c.event_id
  join actv_payments.organizers o on o.id=c.organizer_id
  left join actv_payments.accounts a on a.organizer_id=c.organizer_id and a.live_mode=c.live_mode
  left join actv_payments.mercadopago_accounts m on m.organizer_id=c.organizer_id and m.live_mode=c.live_mode
  cross join lateral (
    select jsonb_agg(jsonb_build_object('id',n,'package',n,'name',label,'amount',(price*100)::bigint,
      'amountMinor',(price*100)::bigint,'currency','mxn') order by n) as options
    from (values (1,e.nombre_precio_1,e.precio_1),(2,e.nombre_precio_2,e.precio_2)) x(n,label,price)
    where label is not null and price between 10 and 999999.99 and price*100=trunc(price*100)
      and (not c.live_commission_enabled or price > 15)
  ) p
  where ((p_event_id is not null and e.id=p_event_id)
    or (p_event_id is null and (c.slug=p_slug or e.id::text=p_slug)))
    and e.activo and e.fecha >= (now() at time zone 'America/Matamoros')::date
    and ((c.online_enabled and a.ready and (o.payment_provider_preference is null or o.payment_provider_preference='stripe'))
      or (c.mercadopago_enabled and m.ready and (o.payment_provider_preference is null or o.payment_provider_preference='mercadopago'))) and p.options is not null
  order by (c.slug=p_slug) desc nulls last limit 1
$$;

notify pgrst,'reload schema';
commit;
