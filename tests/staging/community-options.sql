-- Isolated contract against the applied legacy-shaped candidate schema.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data)
values ('a8000000-0000-4000-8000-000000000001','calendar-manager@example.invalid',now(),'{}','{}'),
       ('a8000000-0000-4000-8000-000000000002','calendar-runner@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values ('a8000000-0000-4000-8000-000000000001','manager');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1)
values ('b8000000-0000-4000-8000-000000000001','Opción 5K fixture',current_date+8,'ACTV','5K',120),
       ('b8000000-0000-4000-8000-000000000002','Opción 10K fixture',current_date+8,'ACTV','10K',180),
       ('b8000000-0000-4000-8000-000000000003','Opción sin pagos fixture',current_date+8,'ACTV','15K',200),
       ('b8000000-0000-4000-8000-000000000004','Opción otra fecha fixture',current_date+9,'ACTV','6K',130),
       ('b8000000-0000-4000-8000-000000000005','Opción sin configuración fixture',current_date+8,'ACTV','7K',110);
insert into actv_payments.organizers(id,name) values ('c8000000-0000-4000-8000-000000000001','Organizador fixture');
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values ('c8000000-0000-4000-8000-000000000001',false,'acct_CommunityOptions',true);
insert into actv_payments.events(event_id,organizer_id,online_enabled,slug)
values ('b8000000-0000-4000-8000-000000000001','c8000000-0000-4000-8000-000000000001',true,'fixture-community-5k'),
       ('b8000000-0000-4000-8000-000000000002','c8000000-0000-4000-8000-000000000001',true,'fixture-community-10k'),
       ('b8000000-0000-4000-8000-000000000003','c8000000-0000-4000-8000-000000000001',false,'fixture-community-no-payments'),
       ('b8000000-0000-4000-8000-000000000004','c8000000-0000-4000-8000-000000000001',true,'fixture-community-other-date');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000001',true);
select public.actv_set_sales_pause(false,'Fixture: pruebas de modalidades');
do $$
declare a constant uuid := 'b8000000-0000-4000-8000-000000000001';
  b constant uuid := 'b8000000-0000-4000-8000-000000000002';
  c constant uuid := 'b8000000-0000-4000-8000-000000000003';
  d constant uuid := 'b8000000-0000-4000-8000-000000000004';
  e constant uuid := 'b8000000-0000-4000-8000-000000000005';
  listing uuid; saved jsonb; revision integer; public_entry jsonb;
begin
  assert not has_table_privilege(current_user,'public.actv_community_event_registration_options','INSERT');
  saved := public.actv_save_community_event(null,null,'Evento comunidad fixture',current_date+8,'ACTV','Sede',null,'scheduled',true,null,array[a,b,c,d]);
  listing := (saved->>'id')::uuid; revision := (saved->>'revision')::integer;
  assert saved->>'linked_event_id'=a::text;
  assert jsonb_array_length(saved->'registration_options')=4;
  assert saved->'registration_options' @> '[{"event_id":"b8000000-0000-4000-8000-000000000002","position":2}]'::jsonb;
  select value into public_entry from jsonb_array_elements(public.actv_public_community_calendar(false)) where value->>'id'=listing::text;
  assert public_entry->>'checkout_slug'='fixture-community-5k';
  assert public.actv_public_community_edition(listing,false)=public_entry;
  assert public.actv_community_editor_page('Evento comunidad fixture','missing',0)#>>'{rows,0,id}'=listing::text;
  assert public.actv_community_editor_page('Evento comunidad fixture','attached',0)->>'total'='0';
  assert public_entry->'registration_options' @> '[{"event_id":"b8000000-0000-4000-8000-000000000001","checkout_slug":"fixture-community-5k"},{"event_id":"b8000000-0000-4000-8000-000000000002","checkout_slug":"fixture-community-10k"},{"event_id":"b8000000-0000-4000-8000-000000000003","checkout_slug":null},{"event_id":"b8000000-0000-4000-8000-000000000004","checkout_slug":null}]'::jsonb;
  begin
    perform public.actv_save_community_event(null,null,'Evento duplicado fixture',current_date+8,null,null,null,'scheduled',true,null,array[b]);
    raise exception 'a registration option was linked to two community events';
  exception when unique_violation then null; end;
  assert not exists(select 1 from public.actv_community_events where name='Evento duplicado fixture');
  begin
    perform public.actv_save_community_event(null,null,'Conflicto secundario fixture',current_date+8,null,null,null,'scheduled',true,null,array[e,b]);
    raise exception 'a conflict in a secondary option committed a partial listing';
  exception when unique_violation then null; end;
  assert not exists(select from public.actv_community_events where name='Conflicto secundario fixture');
  assert not exists(select from public.actv_community_event_registration_options where event_id=e);
  saved := public.actv_save_community_event(listing,revision,'Evento comunidad fixture',current_date+8,'ACTV','Sede',null,'scheduled',true,null,array[b,a,c,d]);
  assert saved->>'linked_event_id'=b::text;
  assert (saved->>'revision')::integer=revision+1;
  assert saved->'registration_options'->0->>'event_id'=b::text;
  assert public.actv_save_community_event(listing,revision,'Edición desactualizada',current_date+8,null,null,null,'scheduled',true,null,array[a]) is null;
  assert (select count(*)=4 from public.actv_community_event_registration_options where community_event_id=listing);
  revision := (saved->>'revision')::integer;
  begin
    update public.actv_community_events set linked_event_id=a where id=listing;
    raise exception 'old single-link writer erased other options';
  exception when sqlstate '55000' then null; end;
  assert (select count(*)=4 from public.actv_community_event_registration_options where community_event_id=listing);
  begin
    perform public.actv_save_community_event(listing,revision,'Opciones duplicadas',current_date+8,null,null,null,'scheduled',true,null,array[b,b]);
    raise exception 'duplicate options accepted';
  exception when invalid_parameter_value then null; end;
  assert (select count(*)=4 from public.actv_community_event_registration_options where community_event_id=listing);
  begin
    perform public.actv_save_community_event(listing,revision,'Índice inválido',current_date+8,null,null,null,'scheduled',true,null,array_fill(a,array[1],array[0]));
    raise exception 'noncanonical array bounds accepted';
  exception when invalid_parameter_value then null; end;
  perform public.actv_set_sales_pause(true,'Fixture: pausa general de nuevas ventas');
  select value into public_entry from jsonb_array_elements(public.actv_public_community_calendar(false)) where value->>'id'=listing::text;
  assert jsonb_array_length(public_entry->'registration_options')=4;
  assert not exists(select from jsonb_array_elements(public_entry->'registration_options') option where option->>'checkout_slug' is not null);
  perform public.actv_set_sales_pause(false,'Fixture: reapertura de nuevas ventas');
  saved := public.actv_save_community_event(listing,revision,'Evento comunidad fixture',current_date+8,'ACTV','Sede',null,'tentative',true,null,array[b,a]);
  select value into public_entry from jsonb_array_elements(public.actv_public_community_calendar(false)) where value->>'id'=listing::text;
  assert not exists(select from jsonb_array_elements(public_entry->'registration_options') option where option->>'checkout_slug' is not null);
  revision := (saved->>'revision')::integer;
  saved := public.actv_save_community_event(listing,revision,'Evento comunidad fixture',current_date+8,'ACTV','Sede',null,'scheduled',true,null,array[]::uuid[]);
  assert saved->>'linked_event_id' is null;
  assert saved->'registration_options'='[]'::jsonb;
  assert not exists(select from public.actv_community_event_registration_options where community_event_id=listing);
  -- Existing single-link manager clients remain compatible for one association.
  update public.actv_community_events set linked_event_id=a where id=listing;
  assert (select count(*)=1 and min(event_id::text)=a::text from public.actv_community_event_registration_options where community_event_id=listing);
  update public.actv_community_events set linked_event_id=b where id=listing;
  assert (select count(*)=1 and min(event_id::text)=b::text from public.actv_community_event_registration_options where community_event_id=listing);
  -- A removed legacy race must not take surviving modalities with it.
  saved := public.actv_save_community_event(null,null,'Retirada de opción fixture',current_date+8,null,null,null,'scheduled',true,null,array[e,a]);
  assert saved->>'linked_event_id'=e::text;
end $$;
-- The trusted data owner can remove an unconfigured historical race. Direct
-- browser edits/deletions of the race table are denied by migration 160.
reset role;
do $$
declare removed uuid := 'b8000000-0000-4000-8000-000000000005';
  surviving uuid := 'b8000000-0000-4000-8000-000000000001'; listing uuid;
begin
  select id into strict listing from public.actv_community_events where name='Retirada de opción fixture';
  delete from public.eventos where id=removed;
  assert not exists(select from public.eventos where id=removed);
  assert (select count(*)=1 and min(event_id::text)=surviving::text from public.actv_community_event_registration_options where community_event_id=listing);
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','a8000000-0000-4000-8000-000000000002',true);
do $$ begin
  assert not exists(select from public.actv_community_event_registration_options);
  assert public.actv_community_editor_page('','all',0)->>'total'='0';
  begin
    perform public.actv_save_community_event(null,null,'No autorizado',current_date+8,null,null,null,'scheduled',true,null,array[]::uuid[]);
    raise exception 'ordinary runner created a listing';
  exception when insufficient_privilege then null; end;
end $$;
set local role anon;
select set_config('request.jwt.claim.role','anon',true);
select set_config('request.jwt.claim.sub','',true);
do $$ begin
  assert not has_table_privilege(current_user,'public.actv_community_event_registration_options','SELECT');
  assert not has_function_privilege(current_user,'public.actv_community_editor_page(text,text,integer)','EXECUTE');
  assert not has_function_privilege(current_user,'public.actv_catalog_batch(text[],boolean)','EXECUTE');
  assert public.actv_public_community_edition(gen_random_uuid(),false) is null;
  assert public.actv_public_community_calendar(false) @> '[{"name":"Evento comunidad fixture","registration_options":[{"checkout_slug":"fixture-community-10k"}]}]'::jsonb;
end $$;
reset role;
insert into actv_payments.event_lifecycle(event_id,phase,sales_paused,public_message)
values ('b8000000-0000-4000-8000-000000000002','cancelled',true,'Synthetic cancellation');
set local role anon;
do $$ begin
  assert public.actv_public_community_calendar(false) @> '[{"name":"Evento comunidad fixture","registration_options":[{"event_id":"b8000000-0000-4000-8000-000000000002","phase":"cancelled","public_notice":"Synthetic cancellation","checkout_slug":null}]}]'::jsonb;
end $$;
rollback;
