begin;

-- All new online paths enter the same order table. The event row is the
-- existing allocator lock, so parallel checkouts cannot exceed this budget.
-- Exact retries return the original order before reaching this trigger.
create function actv_payments.guard_online_hold_budget() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_capacity integer; v_held bigint; v_own bigint; v_now timestamptz;
begin
  if new.channel<>'online' or new.state<>'pending' then return new; end if;
  select cupo_maximo into strict v_capacity from public.eventos where id=new.event_id for update;
  v_now:=clock_timestamp();
  select coalesce(sum(o.item_count),0),count(*) filter(where lower(btrim(o.buyer_email))=lower(btrim(new.buyer_email)))
    into v_held,v_own
    from actv_payments.orders o
    where o.event_id=new.event_id and o.live_mode=new.live_mode and o.channel='online'
      and o.state='pending' and o.expires_at>v_now;
  if v_own>0 then
    raise exception 'Ya hay una reserva activa con este correo' using errcode='PT429';
  end if;
  -- Keep unpaid online holds below one quarter of the configured capacity,
  -- permitting a complete supported group/relay of up to twenty members.
  -- If a race itself is smaller, the allocator's actual capacity still applies.
  if v_held+new.item_count>greatest(20,ceil(v_capacity::numeric/4)) then
    raise exception 'Hay cupo temporalmente reservado sin pagar' using errcode='PT429';
  end if;
  return new;
end $$;
create trigger actv_online_hold_budget before insert on actv_payments.orders
for each row execute function actv_payments.guard_online_hold_budget();

-- Embedded checkout has finished entry of participants before reservation.
-- An untouched reservation lasts ten minutes. A first authorized attempt
-- restores its normal forty-five-minute deadline from original creation.
-- Existing marked orders and legacy hosted-checkout reservations are unchanged.
create function actv_payments.shorten_initial_embedded_hold() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.state='pending' and
    ((new.stripe_elements and not old.stripe_elements)
      or (new.mercadopago_direct and not old.mercadopago_direct)) then
    new.expires_at:=least(new.expires_at,new.created_at+interval '10 minutes');
  end if;
  return new;
end $$;
create trigger actv_embedded_hold_lease before update of stripe_elements,mercadopago_direct on actv_payments.orders
for each row execute function actv_payments.shorten_initial_embedded_hold();

create function actv_payments.extend_authorized_embedded_hold() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Both authorizers already lock the order and reject a new expired attempt.
  -- Do not revive an expired order, change a legacy order or renew on retries.
  update actv_payments.orders
    set expires_at=created_at+interval '45 minutes'
    where id=new.order_id and channel='online' and state='pending'
      and (stripe_elements or mercadopago_direct)
      and expires_at>clock_timestamp()
      and expires_at=created_at+interval '10 minutes';
  return new;
end $$;
create trigger actv_extend_stripe_embedded_hold before insert on actv_payments.provider_attempts
for each row execute function actv_payments.extend_authorized_embedded_hold();
create trigger actv_extend_mp_embedded_hold before insert on actv_payments.mercadopago_attempts
for each row execute function actv_payments.extend_authorized_embedded_hold();

revoke all on function actv_payments.guard_online_hold_budget(),actv_payments.shorten_initial_embedded_hold(),
  actv_payments.extend_authorized_embedded_hold() from public,anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
