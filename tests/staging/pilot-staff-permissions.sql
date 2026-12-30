-- Pilot account matrix. No live data, all actor IDs and races are synthetic.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data)
select ('a1670000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'pilot-role-'||n||'@example.invalid',now(),'{}','{}'
from generate_series(1,9) n;
-- 1 admin, 2 assigned cashier, 3 unassigned cashier, 4 assigned race lead,
-- 5 ACTV-wide cashier, 6 pure organizer, 7 runner, 8 revoked staff, 9 unassigned race lead.
insert into actv_payments.staff(user_id,role,all_events,active) values
 ('a1670000-0000-4000-8000-000000000001','manager',false,true),
 ('a1670000-0000-4000-8000-000000000002','cashier',false,true),
 ('a1670000-0000-4000-8000-000000000003','cashier',false,true),
 ('a1670000-0000-4000-8000-000000000004','moderator',false,true),
 ('a1670000-0000-4000-8000-000000000005','cashier',true,true),
 ('a1670000-0000-4000-8000-000000000008','cashier',false,false),
 ('a1670000-0000-4000-8000-000000000009','moderator',false,true);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1) values
 ('b1670000-0000-4000-8000-000000000001','Pilot assigned race',current_date+3,'ACTV','5K',100),
 ('b1670000-0000-4000-8000-000000000002','Pilot unrelated race',current_date+4,'ACTV','10K',200);
insert into actv_payments.staff_events(user_id,event_id) values
 ('a1670000-0000-4000-8000-000000000002','b1670000-0000-4000-8000-000000000001'),
 ('a1670000-0000-4000-8000-000000000004','b1670000-0000-4000-8000-000000000001'),
 ('a1670000-0000-4000-8000-000000000008','b1670000-0000-4000-8000-000000000001');
insert into actv_payments.organizers(id,name) values('c1670000-0000-4000-8000-000000000001','Pilot organizer');
insert into actv_payments.members(organizer_id,user_id) values('c1670000-0000-4000-8000-000000000001','a1670000-0000-4000-8000-000000000006');
insert into actv_payments.events(event_id,organizer_id) values('b1670000-0000-4000-8000-000000000002','c1670000-0000-4000-8000-000000000001');
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera) values
 ('d1670000-0000-4000-8000-000000000001','Pilot','Directory fixture','8685550991','8685550992','M');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare assigned constant uuid:='b1670000-0000-4000-8000-000000000001'; other_race constant uuid:='b1670000-0000-4000-8000-000000000002';
  n integer; uid text; ctx jsonb; detail jsonb; expected_staff boolean;
begin
  for n in 1..9 loop
    uid:='a1670000-0000-4000-8000-'||lpad(n::text,12,'0');
    perform set_config('request.jwt.claim.sub',uid,true);
    expected_staff:=n in (1,2,4,5);
    ctx:=public.actv_operations_context();
    assert (ctx->>'staff')::boolean=expected_staff, 'Incorrect effective staff for account '||n;
    assert (ctx->>'manager')::boolean=(n=1);
    assert (ctx->>'assignment_required')::boolean=(n in (3,9));
    assert (ctx->>'organizer')::boolean=(n=6);
    assert public.actv_is_payment_staff()=expected_staff;
    assert public.actv_can_work_event(assigned)=(n in (1,2,4,5));
    assert public.actv_can_work_event(other_race)=(n in (1,5));
    if expected_staff then
      assert exists(select from public.atletas where id='d1670000-0000-4000-8000-000000000001') = (n=1);
      assert (public.actv_operations_athletes_page('Pilot Directory fixture','')->>'total')::integer=1;
      if n<>1 then
        detail:=public.actv_operations_athletes_page('Pilot Directory fixture','')#>'{rows,0}';
        assert detail->>'telefono'='•••• 0991' and not (detail ?| array['telefono_emergencia','fecha_nacimiento','email']);
        begin perform public.actv_review_commission(other_race,'stale',false,'Unauthorized exemption');
          raise exception 'Nonadministrator reviewed commission'; exception when insufficient_privilege then null; end;
      end if;
      perform public.actv_operations_clubs();
    else
      -- A policy may deny the row entirely or the privilege at the boundary.
      begin assert not exists(select from public.atletas where id='d1670000-0000-4000-8000-000000000001'); exception when insufficient_privilege then null; end;
      begin perform public.actv_operations_athletes_page('',''); raise exception 'Unassigned/nonstaff read directory: %',n; exception when insufficient_privilege then null; end;
      begin perform public.actv_operations_clubs(); raise exception 'Unassigned/nonstaff read clubs: %',n; exception when insufficient_privilege then null; end;
    end if;
    if n<>1 then
      begin perform public.actv_list_staff(); raise exception 'Nonadmin listed staff: %',n; exception when insufficient_privilege then null; end;
      begin perform public.actv_quote_inbox(0,15,'',false); raise exception 'Nonadmin read quote inbox: %',n; exception when insufficient_privilege then null; end;
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub','a1670000-0000-4000-8000-000000000004',true);
  detail:=public.actv_operations_event(assigned);
  assert (detail->>'can_edit_logistics')::boolean and not (detail->>'can_manage')::boolean;
  assert detail->'public_details' ? 'venue';
  assert public.actv_save_race_logistics(assigned,'Parque piloto','07:30','Entrega de kit viernes')->>'venue'='Parque piloto';
  begin perform public.actv_save_race_logistics(other_race,'Wrong race','07:30',null); raise exception 'Race lead edited other logistics'; exception when insufficient_privilege then null; end;
  begin perform public.actv_operations_save_event(assigned,'{}'); raise exception 'Race lead accessed broad writer'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','a1670000-0000-4000-8000-000000000002',true);
  assert not (public.actv_operations_event(assigned)->>'can_edit_logistics')::boolean;
  begin perform public.actv_save_race_logistics(assigned,'Wrong role','07:30',null); raise exception 'Cashier edited logistics'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','a1670000-0000-4000-8000-000000000006',true);
  assert (public.actv_operations_event(other_race)->>'can_edit_logistics')::boolean;
  assert public.actv_save_race_logistics(other_race,'Organizer site','08:00',null)->>'venue'='Organizer site';
  begin perform public.actv_save_race_logistics(assigned,'Wrong organizer race','07:30',null); raise exception 'Organizer edited unrelated logistics'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert (select precio_1=100 and nombre_carrera='Pilot assigned race' from public.eventos where id='b1670000-0000-4000-8000-000000000001');
  assert exists(select from actv_payments.event_operation_audit where event_id='b1670000-0000-4000-8000-000000000001'
    and actor='a1670000-0000-4000-8000-000000000004' and after_state#>>'{logistics,venue}'='Parque piloto');
end $$;
-- Same session loses directory access on removal of last assignment.
delete from actv_payments.staff_events where user_id='a1670000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','a1670000-0000-4000-8000-000000000002',true);
do $$ begin
  assert not public.actv_is_payment_staff();
  assert (public.actv_operations_context()->>'assignment_required')::boolean;
  begin perform public.actv_operations_athletes_page('',''); raise exception 'Unassigned existing cashier retained directory'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- Stable server-side pagination limits the roster selector to one page.
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1)
select ('b2020000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  'Assigned page fixture '||n,
  (now() at time zone 'America/Matamoros')::date + case when n<=500 then 1 else -1 end,
  'ACTV','5K',100
from generate_series(1,501) n;
insert into actv_payments.staff_events(user_id,event_id)
select 'a1670000-0000-4000-8000-000000000002',
  ('b2020000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
from generate_series(1,22) n;
set local role authenticated;
select set_config('request.jwt.claim.sub','a1670000-0000-4000-8000-000000000001',true);
do $$
declare page jsonb;
begin
  page:=public.actv_operations_events('Assigned page fixture',0,20);
  assert (page->>'total')::integer=501;
  assert (page->>'upcoming')::integer=500;
  assert jsonb_array_length(page->'rows')=20;
  assert page->'rows'->0->>'id'='b2020000-0000-4000-8000-000000000001';
  assert (page->'rows'->0->>'same_date_count')::integer=500;
  page:=public.actv_operations_events('Assigned page fixture',20,20);
  assert page->'rows'->0->>'id'='b2020000-0000-4000-8000-000000000021';
  page:=public.actv_operations_events('Assigned page fixture',500,20);
  assert jsonb_array_length(page->'rows')=1;
  assert page->'rows'->0->>'id'='b2020000-0000-4000-8000-000000000501';
  perform set_config('request.jwt.claim.sub','a1670000-0000-4000-8000-000000000002',true);
  page:=public.actv_operations_events('Assigned page fixture',20,20);
  assert (page->>'total')::integer=22;
  assert jsonb_array_length(page->'rows')=2;
  assert (page->'rows'->0->>'same_date_count')::integer=22;
  assert page->'rows'->1->>'id'='b2020000-0000-4000-8000-000000000022';
end $$;
reset role;
rollback;
