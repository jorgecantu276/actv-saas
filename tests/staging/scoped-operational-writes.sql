-- Full legacy-shaped rehearsal. Existing organizer and staff entry points
-- remain functional while direct lifecycle and creator mutations are denied.
begin;

insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a8000000-0000-4000-8000-000000000001','ops-manager@example.invalid',now(),'{}','{}'),
 ('a8000000-0000-4000-8000-000000000002','ops-staff@example.invalid',now(),'{}','{}'),
 ('a8000000-0000-4000-8000-000000000003','ops-organizer@example.invalid',now(),'{}','{}'),
 ('a8000000-0000-4000-8000-000000000004','ops-runner@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values
 ('a8000000-0000-4000-8000-000000000001','manager'),
 ('a8000000-0000-4000-8000-000000000002','cashier');
insert into actv_payments.organizers(id,name) values ('a8000000-0000-4000-8000-000000000005','ACL fixture organizer');
insert into actv_payments.members(organizer_id,user_id,payment_admin)
  values ('a8000000-0000-4000-8000-000000000005','a8000000-0000-4000-8000-000000000003',true);

-- An owner can retain historical creator and creation date during import.
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera,usuario_id,created_at)
values ('a8000000-0000-4000-8000-000000000006','Historical','Fixture','8685551100','8685551101','M',
 'a8000000-0000-4000-8000-000000000001','2001-01-01');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000001',true);
do $$
declare race_id constant uuid:='a8000000-0000-4000-8000-000000000007';
  race_values jsonb:=jsonb_build_object('organizer_id','00000000-0000-4000-8000-000000000ac7',
    'name','ACL fixture race','date',current_date+10,'capacity',100,
    'price',120,'package_name','General','distance','5K','description','Fixture','slug','acl-fixture-race',
    'live_mode',false,'online_enabled',false,'folio_start',1);
begin
  assert public.actv_operations_save_event(race_id,race_values)->>'event_id'=race_id::text;
  assert public.actv_operations_save_event_guarded(race_id,public.actv_operations_event(race_id)->>'edit_revision',race_values||'{"price":140}')->>'event_id'=race_id::text;
  assert (select precio_1=140 from public.eventos where id=race_id);
  assert not has_table_privilege(current_user,'public.eventos','INSERT,UPDATE,DELETE');
  begin
    update public.eventos set fecha=fecha+365 where id=race_id;
    raise exception 'Manager bypassed audited race editing';
  exception when insufficient_privilege then null; end;
  begin
    delete from public.eventos where id=race_id;
    raise exception 'Manager bypassed audited race deletion';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia)
      values(gen_random_uuid(),'Untracked race',current_date,'ACTV','5K');
    raise exception 'Manager bypassed audited race creation';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
-- Existing synthetic registration gives the audited race and profile a
-- retained obligation. The fixture never disables the gate as a client.
alter table public.inscripciones disable trigger actv_paid_folio_gate;
insert into public.inscripciones(id,atleta_id,evento_id,folio_asignado,monto_pagado,metodo_pago)
  values('a8000000-0000-4000-8000-000000000011','a8000000-0000-4000-8000-000000000006',
    'a8000000-0000-4000-8000-000000000007','ACL-RLS-1',140,'efectivo');
alter table public.inscripciones enable trigger actv_paid_folio_gate;
set local role authenticated;
do $$
declare race_id constant uuid:='a8000000-0000-4000-8000-000000000007';
begin
  begin
    perform public.actv_operations_save_event_guarded(race_id,public.actv_operations_event(race_id)->>'edit_revision',jsonb_build_object('name','ACL fixture race',
      'date',current_date+365,'capacity',100,'price',140,'package_name','General','distance','5K',
      'description','Fixture','slug','acl-fixture-race','live_mode',false,'online_enabled',false,'folio_start',1));
    raise exception 'Race obligations did not protect the race date';
  exception when check_violation then null; end;
  begin
    delete from public.atletas where id='a8000000-0000-4000-8000-000000000006';
    raise exception 'Deletion bypassed historical registration reference';
  exception when foreign_key_violation then null; end;
end $$;

select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000003',true);
do $$
declare race_id constant uuid:='a8000000-0000-4000-8000-000000000008';
  race_values jsonb:=jsonb_build_object('organizer_id','a8000000-0000-4000-8000-000000000005',
    'name','ACL organizer race','date',current_date+12,'capacity',100,
    'price',120,'package_name','General','distance','5K','description','Fixture','slug','acl-organizer-race',
    'live_mode',false,'online_enabled',false,'folio_start',1);
begin
  assert public.actv_operations_save_event(race_id,race_values)->>'event_id'=race_id::text;
  assert public.actv_operations_save_event_guarded(race_id,public.actv_operations_event(race_id)->>'edit_revision',race_values||'{"price":150}')->>'event_id'=race_id::text;
  assert not exists(select from public.eventos where id=race_id), 'Organizer uses the narrow operations RPC';
  assert not exists(select from public.atletas);
  begin
    perform public.actv_operations_save_event('a8000000-0000-4000-8000-000000000007',race_values);
    raise exception 'Organizer modified another race';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
insert into actv_payments.staff_events(user_id,event_id) values ('a8000000-0000-4000-8000-000000000002','a8000000-0000-4000-8000-000000000007');
set local role authenticated;
select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000002',true);
do $$
declare athlete_id constant uuid:='a8000000-0000-4000-8000-000000000009';
  next_id constant uuid:='a8000000-0000-4000-8000-000000000010';
  other_id constant uuid:='a8000000-0000-4000-8000-000000000001';
begin
  insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera,usuario_id,
    club,ciudad,genero,fecha_nacimiento,email,pr_5k,pr_10k,pr_21k,pr_42k)
    values(athlete_id,'Staff','Fixture','8685551200','8685551201','M',auth.uid(),
      'Libre','Matamoros','Hombre','2000-01-01',null,null,null,null,null);
  insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera)
    values(next_id,'Default','Fixture','8685551300','8685551301','L');
  update public.atletas set talla_playera='S',email='updated@example.invalid' where id=athlete_id;
  assert (select talla_playera='S' and email='updated@example.invalid' and usuario_id=auth.uid()
    and created_at=transaction_timestamp() from public.atletas where id=athlete_id);
  assert (select usuario_id=auth.uid() from public.atletas where id=next_id);
  begin
    insert into public.atletas(nombre,apellido,telefono,telefono_emergencia,talla_playera,usuario_id)
      values('Forged','Fixture','8685551400','8685551401','M',other_id);
    raise exception 'Staff impersonated another athlete creator';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.atletas(nombre,apellido,telefono,telefono_emergencia,talla_playera,created_at)
      values('Backdated','Fixture','8685551500','8685551501','M','2001-01-01');
    raise exception 'Staff backdated athlete creation';
  exception when insufficient_privilege then null; end;
  begin
    update public.atletas set usuario_id=other_id where id=athlete_id;
    raise exception 'Staff rewrote athlete creator';
  exception when insufficient_privilege then null; end;
  begin
    update public.atletas set created_at='2001-01-01' where id=athlete_id;
    raise exception 'Staff changed historical creation timestamp';
  exception when insufficient_privilege then null; end;
  begin
    update public.atletas set id=gen_random_uuid() where id=athlete_id;
    raise exception 'Staff changed an existing athlete ID';
  exception when insufficient_privilege then null; end;
  assert not has_column_privilege(current_user,'public.atletas','puntos_lealtad','INSERT,UPDATE');
  assert not has_column_privilege(current_user,'public.atletas','qr_code_id','INSERT,UPDATE');
  assert not has_column_privilege(current_user,'public.atletas','record_5k','INSERT,UPDATE');
  delete from public.atletas where id=athlete_id;
  assert not found, 'Cashier cannot delete a directory profile';
  assert exists(select from public.atletas where id=athlete_id);
end $$;

select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000001',true);
do $$ begin
  delete from public.atletas where id='a8000000-0000-4000-8000-000000000010';
  assert found, 'Manager can remove an unreferenced directory profile';
end $$;

select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000004',true);
do $$ begin
  assert not exists(select from public.atletas);
  begin
    insert into public.atletas(nombre,apellido,telefono,telefono_emergencia,talla_playera)
      values('Runner','Fixture','8685551600','8685551601','M');
    raise exception 'Runner entered the staff athlete directory';
  exception when insufficient_privilege then null; end;
end $$;

reset role;
do $$ begin
  assert (select count(*)=2 from actv_payments.event_operation_audit where event_id='a8000000-0000-4000-8000-000000000007'
    and actor='a8000000-0000-4000-8000-000000000001');
  assert (select count(*)=2 from actv_payments.event_operation_audit where event_id='a8000000-0000-4000-8000-000000000008'
    and actor='a8000000-0000-4000-8000-000000000003');
  assert (select created_at='2001-01-01' and usuario_id='a8000000-0000-4000-8000-000000000001'
    from public.atletas where id='a8000000-0000-4000-8000-000000000006');
end $$;

rollback;
