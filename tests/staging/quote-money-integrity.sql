begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1790000-0000-4000-8000-000000000001','money-manager@example.invalid',now(),'{}','{}'),
 ('a1790000-0000-4000-8000-000000000002','money-runner@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role,all_events) values
 ('a1790000-0000-4000-8000-000000000001','manager',false);
insert into public.servicios(id,nombre,precio_unitario,tipo_cobro) values
 ('b1790000-0000-4000-8000-000000000001','Servicio fijo',20,'Fijo'),
 ('b1790000-0000-4000-8000-000000000002','Servicio por atleta',2,'Por Atleta');

-- Historical proposal remains byte-for-byte unchanged during later follow-up.
alter table public.cotizaciones disable trigger actv_quote_money_integrity;
insert into public.cotizaciones(id,nombre_evento,subtotal,total,desglose_servicios)
values ('c1790000-0000-4000-8000-000000000005','Histórico',80,81,'[{"concepto":"Anterior"}]');
alter table public.cotizaciones enable trigger actv_quote_money_integrity;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1790000-0000-4000-8000-000000000002',true);
do $$ begin
  begin insert into public.cotizaciones(nombre_evento) values('Runner'); raise exception 'Runner created quote';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','a1790000-0000-4000-8000-000000000001',true);
do $$
declare
  quote_id uuid:='c1790000-0000-4000-8000-000000000001';
  fixed_line jsonb:='{"id":"b1790000-0000-4000-8000-000000000001","nombre":"Servicio fijo","tipo":"Fijo","precio_unitario":10.01,"total_linea":10.01}';
  per_line jsonb:='{"id":"b1790000-0000-4000-8000-000000000002","nombre":"Servicio por atleta","tipo":"Por Atleta","precio_unitario":0.17,"total_linea":0.51}';
  tiny_line jsonb:='{"id":"b1790000-0000-4000-8000-000000000001","nombre":"Servicio fijo","tipo":"Fijo","precio_unitario":0.1,"total_linea":0.1}';
  lines jsonb:=jsonb_build_array(fixed_line,per_line);
  historical jsonb;
begin
  -- Custom manager prices, fixed and per-runner lines, canonical percentage cents.
  insert into public.cotizaciones(id,nombre_evento,asistentes_esperados,desglose_servicios,subtotal,
    tipo_descuento,descuento_valor,descuento,iva,total)
    values(quote_id,'Cotización porcentual',3,lines,10.52,'Porcentaje',5,0.53,1.60,11.59);
  assert (select subtotal=10.52 and descuento=0.53 and iva=1.60 and total=11.59 and desglose_servicios=lines
    from public.cotizaciones where id=quote_id);

  -- Fixed and per-attendee discounts use the same monetary authority.
  insert into public.cotizaciones(nombre_evento,asistentes_esperados,desglose_servicios,subtotal,
    tipo_descuento,descuento_valor,descuento,iva,total)
    values('Cotización fija',3,lines,10.52,'Fijo',1.01,1.01,1.52,11.03),
      ('Cotización por atleta',3,lines,10.52,'Por Atleta',0.17,0.51,1.60,11.61);
  assert (select count(*)=2 from public.cotizaciones where nombre_evento in ('Cotización fija','Cotización por atleta'));

  -- Old UI's unrounded percentage/IVA payload is consistent, but gets rounded
  -- by PostgreSQL. A full-cent change in the new computed total is rejected.
  insert into public.cotizaciones(id,nombre_evento,asistentes_esperados,desglose_servicios,subtotal,
    tipo_descuento,descuento_valor,descuento,iva,total)
    values('c1790000-0000-4000-8000-000000000002','Redondeo anterior',1,jsonb_build_array(tiny_line),
      0.1,'Porcentaje',5,0.005,0.0152,0.1102);
  assert (select descuento=0.01 and iva=0.01 and total=0.10
    from public.cotizaciones where id='c1790000-0000-4000-8000-000000000002');

  begin update public.cotizaciones set total=11.60 where id=quote_id; raise exception 'Stored manipulated total';
    exception when check_violation then null; end;
  begin update public.cotizaciones set iva=0 where id=quote_id; raise exception 'Stored manipulated tax';
    exception when check_violation then null; end;
  begin update public.cotizaciones set descuento=0 where id=quote_id; raise exception 'Stored manipulated discount';
    exception when check_violation then null; end;
  begin update public.cotizaciones set subtotal='NaN'::numeric where id=quote_id; raise exception 'Stored non-finite subtotal';
    exception when check_violation then null; end;
  begin update public.cotizaciones set descuento_valor='Infinity'::numeric where id=quote_id; raise exception 'Stored non-finite discount';
    exception when check_violation then null; end;
  begin update public.cotizaciones set descuento_valor=101 where id=quote_id; raise exception 'Stored invalid percentage';
    exception when check_violation then null; end;
  begin update public.cotizaciones set descuento_valor=-1 where id=quote_id; raise exception 'Stored negative discount';
    exception when check_violation then null; end;
  begin update public.cotizaciones set desglose_servicios=jsonb_build_array(fixed_line,fixed_line) where id=quote_id; raise exception 'Stored duplicate service';
    exception when check_violation then null; end;
  begin update public.cotizaciones set desglose_servicios=jsonb_build_array(fixed_line||'{"total_linea":9}'::jsonb,per_line) where id=quote_id; raise exception 'Stored inconsistent line';
    exception when check_violation then null; end;
  begin update public.cotizaciones set desglose_servicios=jsonb_build_array(fixed_line||'{"precio_unitario":-1}'::jsonb,per_line) where id=quote_id; raise exception 'Stored negative price';
    exception when check_violation then null; end;
  begin update public.cotizaciones set desglose_servicios=jsonb_build_array(fixed_line||'{"precio_unitario":10.001}'::jsonb,per_line) where id=quote_id; raise exception 'Stored fractional cent';
    exception when check_violation then null; end;
  begin update public.cotizaciones set desglose_servicios=jsonb_build_array(fixed_line||'{"tipo":"Por Atleta"}'::jsonb,per_line) where id=quote_id; raise exception 'Stored fabricated catalog type';
    exception when check_violation then null; end;
  begin update public.cotizaciones set desglose_servicios=jsonb_build_array(fixed_line||'{"id":"incorrect"}'::jsonb,per_line) where id=quote_id; raise exception 'Stored malformed ID';
    exception when check_violation then null; end;
  begin update public.cotizaciones set desglose_servicios='null'::jsonb where id=quote_id; raise exception 'Stored malformed array';
    exception when check_violation then null; end;
  begin update public.cotizaciones set asistentes_esperados=2 where id=quote_id; raise exception 'Stored mismatched attendee amount';
    exception when check_violation then null; end;
  assert (select total=11.59 and desglose_servicios=lines from public.cotizaciones where id=quote_id);

  begin insert into public.cotizaciones(nombre_evento,asistentes_esperados,desglose_servicios,subtotal,descuento,tipo_descuento,descuento_valor,iva,total)
    values('Explicit bad total',3,lines,10.52,0.53,'Porcentaje',5,1.60,1); raise exception 'Inserted inconsistent total';
    exception when check_violation then null; end;
  begin insert into public.cotizaciones(nombre_evento,asistentes_esperados) values('Empty proposal',1); raise exception 'Inserted empty quote';
    exception when check_violation then null; end;
  begin update public.servicios set precio_unitario=-1 where id='b1790000-0000-4000-8000-000000000001'; raise exception 'Stored negative catalog price';
    exception when check_violation then null; end;
  begin update public.servicios set precio_unitario='NaN'::numeric where id='b1790000-0000-4000-8000-000000000001'; raise exception 'Stored non-finite catalog price';
    exception when check_violation then null; end;

  -- The original receipt/request can still be recovered even if catalog changes.
  update public.servicios set nombre='Nombre actualizado',precio_unitario=30 where id='b1790000-0000-4000-8000-000000000001';
  assert (select total=11.59 and desglose_servicios=lines from public.cotizaciones where id=quote_id);
  assert public.actv_set_quote_followup(quote_id,0,'Enviada','Envío confirmado',gen_random_uuid())->>'revision'='1';
  assert (select total=11.59 and desglose_servicios=lines from public.cotizaciones where id=quote_id);

  select to_jsonb(c)-'estado'-'followup_revision' into historical from public.cotizaciones c
    where id='c1790000-0000-4000-8000-000000000005';
  assert public.actv_set_quote_followup('c1790000-0000-4000-8000-000000000005',0,'Enviada','Propuesta histórica consultada',gen_random_uuid())->>'revision'='1';
  assert (select to_jsonb(c)-'estado'-'followup_revision'=historical from public.cotizaciones c where id='c1790000-0000-4000-8000-000000000005');
end $$;
reset role;
rollback;
