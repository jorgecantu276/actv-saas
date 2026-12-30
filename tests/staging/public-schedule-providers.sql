-- The listing and checkout must agree about which providers are available.
-- Every actor, account, event, policy and pending reservation is synthetic.
begin;
update actv_payments.public_capture_configuration set sandbox_enabled=true where singleton;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data)
values ('a1770000-0000-4000-8000-000000000001','schedule-manager@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role,all_events)
values ('a1770000-0000-4000-8000-000000000001','manager',true);
insert into actv_payments.organizers(id,name,payment_provider_preference) values
 ('b1770000-0000-4000-8000-000000000001','MP fixture',null),
 ('b1770000-0000-4000-8000-000000000002','Stripe fixture',null),
 ('b1770000-0000-4000-8000-000000000003','Legacy dual fixture',null),
 ('b1770000-0000-4000-8000-000000000004','Unready MP fixture',null);
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values
 ('b1770000-0000-4000-8000-000000000001',false,'acct_publicMp177',true),
 ('b1770000-0000-4000-8000-000000000002',false,'acct_publicStripe177',true),
 ('b1770000-0000-4000-8000-000000000003',false,'acct_publicDual177',true),
 ('b1770000-0000-4000-8000-000000000002',true,'acct_publicLive177',true);
insert into actv_payments.mercadopago_accounts(organizer_id,live_mode,collector_id,ready) values
 ('b1770000-0000-4000-8000-000000000001',false,'177177001',true),
 ('b1770000-0000-4000-8000-000000000002',false,'177177002',true),
 ('b1770000-0000-4000-8000-000000000003',false,'177177003',true),
 ('b1770000-0000-4000-8000-000000000004',false,'177177004',false);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,precio_2,nombre_precio_2,cupo_maximo,activo,folio_inicial)
select ('c1770000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'Public schedule fixture '||n,
 (now() at time zone 'America/Matamoros')::date+days,'ACTV','5K',price,'General',second_price,case when second_price is not null then 'Special' end,capacity,active,1
from (values
 (1,7,150,100,3,true), -- MP only, exact relay capacity
 (2,8,140,null,10,true), -- Stripe only
 (3,9,120,null,10,true), -- both providers, legacy null preference
 (4,10,150,null,10,true), -- organizer selected MP, Stripe flag only
 (5,11,150,null,10,true), -- organizer selected Stripe, MP flag only
 (6,12,150,null,10,true), -- MP seller not ready
 (7,-1,120,null,10,true), -- past
 (8,13,120,null,10,false), -- inactive
 (9,14,9,null,10,true), -- invalid price
 (10,15,120,null,10,true), -- lifecycle cancelled
 (11,16,120,null,10,true), -- both flags disabled
 (12,17,120,null,10,true) -- live mode
) fixture(n,days,price,second_price,capacity,active);
insert into actv_payments.events(event_id,organizer_id,slug,live_mode,online_enabled,mercadopago_enabled,online_relay_size)
select ('c1770000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 ('b1770000-0000-4000-8000-'||lpad(org::text,12,'0'))::uuid,'public-schedule-177-'||n,live,stripe,mp,relay
from (values
 (1,1,false,false,true,3),(2,2,false,true,false,null),(3,3,false,true,true,null),
 (4,1,false,true,false,null),(5,2,false,false,true,null),(6,4,false,false,true,null),
 (7,1,false,false,true,null),(8,2,false,true,false,null),(9,1,false,false,true,null),
 (10,1,false,false,true,null),(11,1,false,false,false,null),(12,2,true,false,false,null)
) fixture(n,org,live,stripe,mp,relay);
-- Historical flags can remain after an acknowledged organizer-wide change.
update actv_payments.organizers set payment_provider_preference='mercadopago'
where id in ('b1770000-0000-4000-8000-000000000001','b1770000-0000-4000-8000-000000000004');
update actv_payments.organizers set payment_provider_preference='stripe'
where id='b1770000-0000-4000-8000-000000000002';
insert into actv_payments.event_lifecycle(event_id,phase,sales_paused,public_message)
values ('c1770000-0000-4000-8000-000000000010','cancelled',true,'Synthetic cancellation');
update actv_payments.sales_control set paused=false;

set local role service_role;
do $$ declare
  mp_event constant uuid:='c1770000-0000-4000-8000-000000000001';
  stripe_event constant uuid:='c1770000-0000-4000-8000-000000000002';
  dual_event constant uuid:='c1770000-0000-4000-8000-000000000003';
  schedule jsonb; team jsonb; reserved jsonb;
begin
  assert public.actv_catalog(mp_event,null)->'payment_providers'='["mercadopago"]'::jsonb;
  assert public.actv_catalog(stripe_event,null)->'payment_providers'='["stripe"]'::jsonb;
  assert public.actv_catalog(dual_event,null)->'payment_providers'='["stripe","mercadopago"]'::jsonb;
  assert public.actv_catalog_batch(array[public.actv_catalog(dual_event,null)->>'slug',
    public.actv_catalog(stripe_event,null)->>'slug'],false)#>>'{1,catalog,event_id}'=stripe_event::text;
  schedule:=public.actv_public_race_schedule(false);
  assert schedule @> '[{"event_id":"c1770000-0000-4000-8000-000000000001","slug":"public-schedule-177-1","price":10000,"available":3,"sales_paused":false}]'::jsonb;
  assert schedule @> '[{"event_id":"c1770000-0000-4000-8000-000000000002","price":14000,"available":10}]'::jsonb;
  assert (select count(*) from jsonb_array_elements(schedule) e where e->>'event_id'=dual_event::text)=1;
  assert schedule @> '[{"event_id":"c1770000-0000-4000-8000-000000000010","phase":"cancelled","sales_paused":true,"public_message":"Synthetic cancellation"}]'::jsonb;
  assert not exists(select from jsonb_array_elements(schedule) e where e->>'slug' in
    ('public-schedule-177-4','public-schedule-177-5','public-schedule-177-6','public-schedule-177-7',
     'public-schedule-177-8','public-schedule-177-9','public-schedule-177-11','public-schedule-177-12'));
  select jsonb_agg(jsonb_build_object('nombre','Runner '||i,'apellido','Fixture','telefono','8685550100','telefono_emergencia','8685550101','talla_playera','M','package',1,'relay_size',3) order by i)
  into team from generate_series(1,3)i;
  reserved:=public.actv_reserve_mp_direct(mp_event,'d1770000-0000-4000-8000-000000000001',team,'buyer177@example.invalid','177177001',false);
  assert reserved->>'state'='pending';
  assert public.actv_public_race_schedule(false) @> '[{"event_id":"c1770000-0000-4000-8000-000000000001","available":0}]'::jsonb;
end $$;
reset role;

do $$ begin
  assert not has_function_privilege('anon','actv_payments.public_races_before_lifecycle(boolean)','EXECUTE');
end $$;
set local role anon;
select set_config('request.jwt.claim.role','anon',true);
select set_config('request.jwt.claim.sub','',true);
do $$ declare schedule jsonb; begin
  schedule:=public.actv_public_race_schedule(false);
  assert schedule @> '[{"event_id":"c1770000-0000-4000-8000-000000000001","available":0}]'::jsonb;
  assert public.actv_public_races(false) @> '[{"event_id":"c1770000-0000-4000-8000-000000000001"},{"event_id":"c1770000-0000-4000-8000-000000000002"}]'::jsonb;
  assert not public.actv_public_races(false) @> '[{"event_id":"c1770000-0000-4000-8000-000000000010"}]'::jsonb;
  assert not exists(select from jsonb_array_elements(schedule) e where e ?| array['collector_id','account_id','payment_providers','registration_policy']);
  assert not exists(select from jsonb_array_elements(public.actv_public_race_schedule(true)) e where e->>'slug' like 'public-schedule-177-%');
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1770000-0000-4000-8000-000000000001',true);
do $$ declare revision integer; begin
  revision:=coalesce((public.actv_admin_privacy_policy()->'latest'->>'revision')::integer,0);
  perform public.actv_save_privacy_policy(revision,'publish','Synthetic controller','Synthetic address','schedule@example.invalid','Synthetic notice for this fixture only','Synthetic source');
  perform public.actv_review_commission('c1770000-0000-4000-8000-000000000012',
    public.actv_operations_event('c1770000-0000-4000-8000-000000000012')->>'edit_revision',true,'Synthetic scheduled edition');
end $$;
reset role;
update actv_payments.events set online_enabled=true where event_id='c1770000-0000-4000-8000-000000000012';
set local role anon;
select set_config('request.jwt.claim.role','anon',true);
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  assert public.actv_public_race_schedule(true) @> '[{"event_id":"c1770000-0000-4000-8000-000000000012","sales_paused":false}]'::jsonb;
  assert not public.actv_public_race_schedule(false) @> '[{"event_id":"c1770000-0000-4000-8000-000000000012"}]'::jsonb;
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1770000-0000-4000-8000-000000000001',true);
do $$ declare revision integer; begin
  revision:=(public.actv_admin_privacy_policy()->'latest'->>'revision')::integer;
  perform public.actv_save_privacy_policy(revision,'withdraw','','','','','Synthetic withdrawal');
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.role','anon',true);
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  assert public.actv_public_race_schedule(true) @> '[{"event_id":"c1770000-0000-4000-8000-000000000012","sales_paused":true}]'::jsonb;
  assert not public.actv_public_races(true) @> '[{"event_id":"c1770000-0000-4000-8000-000000000012"}]'::jsonb;
  assert public.actv_public_race_schedule(false) @> '[{"event_id":"c1770000-0000-4000-8000-000000000002","sales_paused":false}]'::jsonb;
end $$;
reset role;
update actv_payments.sales_control set paused=true;
set local role anon;
do $$ begin
  assert public.actv_public_race_schedule(false) @> '[{"event_id":"c1770000-0000-4000-8000-000000000001","sales_paused":true},{"event_id":"c1770000-0000-4000-8000-000000000002","sales_paused":true}]'::jsonb;
  assert public.actv_public_race_schedule(true) @> '[{"event_id":"c1770000-0000-4000-8000-000000000012","sales_paused":true}]'::jsonb;
  assert not public.actv_public_races(true) @> '[{"event_id":"c1770000-0000-4000-8000-000000000012"}]'::jsonb;
end $$;
reset role;
-- A public edition persists after its registration deadline and payment closure.
do $$ declare race uuid := 'c1770000-0000-4000-8000-000000000002'; rec jsonb; begin
  assert not has_table_privilege('anon','actv_payments.public_edition_history','SELECT,INSERT,UPDATE,DELETE');
  assert public.actv_public_event_edition(race,false)->>'event_id'=race::text;
  assert public.actv_public_event_edition(race,true) is null;
  assert public.actv_public_event_edition('c1770000-0000-4000-8000-000000000011',false) is null;
  update public.eventos set fecha=current_date-1 where id=race;
  update actv_payments.events set online_enabled=false where event_id=race;
  insert into actv_payments.race_logistics(event_id,venue,pickup_details) values(race,'Circuito sur','Mesa del estadio')
    on conflict(event_id) do update set venue=excluded.venue,pickup_details=excluded.pickup_details;
  rec:=public.actv_public_event_edition(race,false);
  assert rec->>'venue'='Circuito sur' and rec->>'pickup_details'='Mesa del estadio';
  assert not (rec ?| array['available','slug','price','organizer_id','registrations']);
  update public.eventos set activo=false where id=race;
  assert public.actv_public_event_edition(race,false) is null;
end $$;
rollback;
