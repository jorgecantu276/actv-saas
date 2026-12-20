begin;

-- The manager chooses service lines, custom unit prices and discount units.
-- PostgreSQL establishes the amounts on new quotes and economic edits. Historic
-- proposals, including old line formats or missing units, are never backfilled.
create function actv_payments.guard_quote_money() returns trigger
language plpgsql set search_path='' as $$
declare
  line jsonb; service record; line_id uuid; unit_price numeric; line_amount numeric;
  submitted_line numeric; line_ids uuid[]:='{}'; canonical_lines jsonb:='[]';
  subtotal_amount numeric:=0; raw_discount numeric; discount_amount numeric;
  raw_tax numeric; tax_amount numeric; total_amount numeric;
  discount_unit numeric; discount_type text;
  -- Leave ample range while keeping cent amounts exactly representable by the UI.
  amount_limit constant numeric:=999999999999.99;
begin
  if tg_op='UPDATE' and
    (new.asistentes_esperados,new.desglose_servicios,new.subtotal,new.descuento,new.iva,new.total,new.tipo_descuento,new.descuento_valor)
    is not distinct from
    (old.asistentes_esperados,old.desglose_servicios,old.subtotal,old.descuento,old.iva,old.total,old.tipo_descuento,old.descuento_valor)
  then return new; end if;

  if current_user='authenticated' and not coalesce(public.actv_is_payment_manager(),false) then raise insufficient_privilege; end if;

  if new.asistentes_esperados is null or new.asistentes_esperados<1
    or new.desglose_servicios is null or jsonb_typeof(new.desglose_servicios)<>'array'
    or new.subtotal is null or new.descuento is null or new.iva is null or new.total is null
    or not (new.subtotal between 0 and amount_limit and new.descuento between 0 and amount_limit
      and new.iva between 0 and amount_limit and new.total between 0 and amount_limit)
  then raise exception 'Importes de cotización inválidos' using errcode='23514'; end if;

  if jsonb_array_length(new.desglose_servicios)=0 then
    raise exception 'Selecciona al menos un servicio' using errcode='23514';
  end if;
  for line in select value from jsonb_array_elements(new.desglose_servicios) loop
    if jsonb_typeof(line)<>'object' or jsonb_typeof(line->'id') is distinct from 'string'
      or jsonb_typeof(line->'precio_unitario') is distinct from 'number'
      or jsonb_typeof(line->'total_linea') is distinct from 'number'
    then raise exception 'Concepto de cotización inválido' using errcode='23514'; end if;
    if (line->>'id') !~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then
      raise exception 'Servicio no válido' using errcode='23514';
    end if;
    line_id:=(line->>'id')::uuid;
    if line_id=any(line_ids) then raise exception 'Servicio repetido' using errcode='23514'; end if;
    line_ids:=array_append(line_ids,line_id);

    select s.nombre,s.tipo_cobro into service from public.servicios s where s.id=line_id for share;
    if not found or service.tipo_cobro not in ('Fijo','Por Atleta')
      or line->>'nombre' is distinct from service.nombre
      or line->>'tipo' is distinct from service.tipo_cobro
    then raise exception 'El catálogo de servicios cambió. Actualízalo.' using errcode='23514'; end if;

    unit_price:=(line->>'precio_unitario')::numeric;
    submitted_line:=(line->>'total_linea')::numeric;
    if not (unit_price between 0 and amount_limit)
      or unit_price<>round(unit_price,2)
      or not (submitted_line between 0 and amount_limit)
    then raise exception 'Precio de servicio inválido' using errcode='23514'; end if;

    line_amount:=unit_price * case when service.tipo_cobro='Por Atleta' then new.asistentes_esperados else 1 end;
    if line_amount>amount_limit or round(submitted_line,2)<>line_amount then
      raise exception 'Importe de concepto inconsistente' using errcode='23514';
    end if;
    canonical_lines:=canonical_lines||jsonb_build_array(jsonb_build_object(
      'id',line_id,'nombre',service.nombre,'tipo',service.tipo_cobro,
      'precio_unitario',unit_price,'total_linea',line_amount));
    subtotal_amount:=subtotal_amount+line_amount;
  end loop;
  if subtotal_amount>amount_limit then raise exception 'Subtotal fuera de rango' using errcode='23514'; end if;

  -- Compatibility with the previous form: absent units describe a fixed money
  -- discount. The migrated row stores the explicit original interpretation.
  if new.tipo_descuento is null and new.descuento_valor is null then
    discount_type:='Fijo';
    discount_unit:=new.descuento;
  else
    discount_type:=new.tipo_descuento;
    discount_unit:=new.descuento_valor;
  end if;
  if discount_type is null or discount_type not in ('Fijo','Porcentaje','Por Atleta')
    or discount_unit is null or not (discount_unit between 0 and amount_limit)
    or round(discount_unit,2)<>discount_unit
    or (discount_type='Porcentaje' and discount_unit>100)
  then raise exception 'Descuento inválido' using errcode='23514'; end if;

  raw_discount:=case discount_type when 'Porcentaje' then subtotal_amount*discount_unit/100
    when 'Por Atleta' then discount_unit*new.asistentes_esperados else discount_unit end;
  if raw_discount>subtotal_amount then raise exception 'El descuento supera el subtotal' using errcode='23514'; end if;
  discount_amount:=round(raw_discount,2);
  -- Preserve the existing quote convention of 16% on the discounted subtotal.
  -- This is the established calculation, independent of future fiscal decisions.
  tax_amount:=round((subtotal_amount-discount_amount)*0.16,2);
  total_amount:=subtotal_amount-discount_amount+tax_amount;
  -- The previous form transmitted unrounded decimal calculations. Permit their
  -- cent-equivalent arithmetic on rollout, always storing canonical amounts.
  raw_tax:=(subtotal_amount-raw_discount)*0.16;
  if total_amount>amount_limit
    or round(new.subtotal,2)<>subtotal_amount
    or (round(new.descuento,2)<>discount_amount and abs(new.descuento-raw_discount)>0.0000001)
    or (round(new.iva,2)<>tax_amount and abs(new.iva-raw_tax)>0.0000001)
    or (round(new.total,2)<>total_amount and abs(new.total-(subtotal_amount-raw_discount+raw_tax))>0.0000001)
  then raise exception 'Totales de cotización inconsistentes' using errcode='23514'; end if;

  new.desglose_servicios:=canonical_lines;
  new.tipo_descuento:=discount_type;
  new.descuento_valor:=discount_unit;
  new.subtotal:=subtotal_amount;
  new.descuento:=discount_amount;
  new.iva:=tax_amount;
  new.total:=total_amount;
  return new;
end $$;

create function actv_payments.guard_quote_service_price() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and (new.precio_unitario,new.tipo_cobro) is not distinct from (old.precio_unitario,old.tipo_cobro)
    then return new; end if;
  if new.precio_unitario is null or not (new.precio_unitario between 0 and 999999999999.99)
    or new.precio_unitario<>round(new.precio_unitario,2)
    or new.tipo_cobro is null or new.tipo_cobro not in ('Fijo','Por Atleta')
  then raise exception 'Precio o tipo de servicio inválido' using errcode='23514'; end if;
  return new;
end $$;
revoke all on function actv_payments.guard_quote_money(),actv_payments.guard_quote_service_price()
  from public,anon,authenticated,service_role;

do $$ begin
  if to_regclass('public.cotizaciones') is not null then
    create trigger actv_quote_money_integrity before insert or update on public.cotizaciones
      for each row execute function actv_payments.guard_quote_money();
  end if;
  if to_regclass('public.servicios') is not null then
    create trigger actv_quote_service_price_integrity before insert or update on public.servicios
      for each row execute function actv_payments.guard_quote_service_price();
  end if;
end $$;

commit;
