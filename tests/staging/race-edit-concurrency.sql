-- Synthetic guarded event editor: independent authority, stale publication,
-- concurrent drafts and response-loss recovery. All changes are rolled back.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data)
select ('a1820000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 'race-edit-'||n||'@example.invalid',now(),'{}','{}' from generate_series(1,5) n;
insert into actv_payments.staff(user_id,role,all_events,active) values
 ('a1820000-0000-4000-8000-000000000001','manager',false,true),
 ('a1820000-0000-4000-8000-000000000003','cashier',false,true),
 ('a1820000-0000-4000-8000-000000000004','moderator',false,true);
insert into actv_payments.organizers(id,name) values
 ('c1820000-0000-4000-8000-000000000001','Race edit fixture'),
 ('c1820000-0000-4000-8000-000000000002','Unrelated organizer');
insert into actv_payments.members(organizer_id,user_id,payment_admin) values
 ('c1820000-0000-4000-8000-000000000001','a1820000-0000-4000-8000-000000000002',true),
 ('c1820000-0000-4000-8000-000000000002','a1820000-0000-4000-8000-000000000005',false);
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
values ('b1820000-0000-4000-8000-000000000001','Race edit fixture',current_date+3,'Race edit fixture','5K',100,'Individual',100,1);
insert into actv_payments.events(event_id,organizer_id,slug) values
 ('b1820000-0000-4000-8000-000000000001','c1820000-0000-4000-8000-000000000001','race-edit-fixture');
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready) values
 ('c1820000-0000-4000-8000-000000000001',false,'acct_RaceEdit182',true);
insert into actv_payments.staff_events(user_id,event_id) values
 ('a1820000-0000-4000-8000-000000000003','b1820000-0000-4000-8000-000000000001'),
 ('a1820000-0000-4000-8000-000000000004','b1820000-0000-4000-8000-000000000001');

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
do $$
declare race constant uuid:='b1820000-0000-4000-8000-000000000001';
 draft jsonb:=jsonb_build_object('name','Race edit fixture','date',current_date+3,'distance','5K',
    'capacity',100,'price',100,'package_name','Individual','slug','race-edit-fixture',
    'live_mode',false,'online_enabled',false,'folio_start',1);
 old text; opened text; version text; result jsonb; actor integer;
begin
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000001',true);
  old:=public.actv_operations_event(race)->>'edit_revision';
  assert old is not null;

  -- The organizer publishes through the existing, compatible path.
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
  assert public.actv_operations_event(race)->>'edit_revision'=old;
  perform public.actv_configure_event(race,true);
  opened:=public.actv_operations_event(race)->>'edit_revision';
  assert opened<>old;

  -- A manager's old settings tab must not silently close the new registration.
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000001',true);
  begin
    perform public.actv_operations_save_event_guarded(race,old,draft||'{"capacity":120}');
    raise exception 'Stale publication snapshot accepted';
  exception when sqlstate 'PT409' then null; end;
  assert (public.actv_operations_event(race)->>'online_enabled')::boolean;

  -- The organizer may save from a fresh revision and receives a new snapshot.
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
  result:=public.actv_operations_save_event_guarded(race,opened,draft||'{"capacity":120,"online_enabled":true}');
  version:=result#>>'{event,edit_revision}';
  assert result->>'event_id'=race::text and version<>opened;
  assert (result#>>'{event,cupo_maximo}')::integer=120;
  assert (result#>>'{event,online_enabled}')::boolean;

  -- A response-lost retry using its old revision has no further effects.
  begin
    perform public.actv_operations_save_event_guarded(race,opened,draft||'{"capacity":120,"online_enabled":true}');
    raise exception 'Stale retry accepted';
  exception when sqlstate 'PT409' then null; end;
  assert public.actv_operations_event(race)->>'edit_revision'=version;

  -- A later close also rejects a stale open snapshot.
  perform public.actv_configure_event(race,false);
  old:=public.actv_operations_event(race)->>'edit_revision';
  assert old<>version;
  begin
    perform public.actv_operations_save_event_guarded(race,version,draft||'{"capacity":125,"online_enabled":true}');
    raise exception 'Stale draft reopened sales';
  exception when sqlstate 'PT409' then null; end;
  assert not (public.actv_operations_event(race)->>'online_enabled')::boolean;

  -- Knowledge of the opaque revision grants no authority for assigned staff,
  -- race leads or an unrelated organizer.
  for actor in 3..5 loop
    perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-'||lpad(actor::text,12,'0'),true);
    if actor<5 then assert public.actv_operations_event(race)->>'edit_revision' is null; end if;
    begin
      perform public.actv_operations_save_event_guarded(race,old,draft);
      raise exception 'Unauthorized editor accepted for actor %',actor;
    exception when insufficient_privilege then null; end;
  end loop;

  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000001',true);
  result:=public.actv_operations_save_event_guarded(race,old,draft||'{"capacity":130}');
  assert (result#>>'{event,cupo_maximo}')::integer=130;
  assert not (result#>>'{event,online_enabled}')::boolean;
  begin
    perform public.actv_operations_save_event_guarded(race,null,draft);
    raise exception 'Missing editor revision accepted';
  exception when sqlstate 'PT409' then null; end;
end $$;
reset role;

-- Changes to Mercado Pago's independent publication flag are also revision
-- changes. This is a synthetic direct fixture update, no provider is contacted.
create temp table race_revision_before as select actv_payments.race_edit_revision(
 'b1820000-0000-4000-8000-000000000001') as revision;
grant select on race_revision_before to authenticated;
update actv_payments.events set mercadopago_enabled=true where event_id='b1820000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
do $$ begin
  assert public.actv_operations_event('b1820000-0000-4000-8000-000000000001')->>'edit_revision'
    <> (select revision from race_revision_before);
  begin
    perform public.actv_operations_save_event_guarded('b1820000-0000-4000-8000-000000000001',
      (select revision from race_revision_before),'{}');
    raise exception 'Stale Mercado Pago publication accepted';
  exception when sqlstate 'PT409' then null; end;
end $$;
-- An organizer and assigned race lead cannot overwrite each other's old
-- logistics forms. The previous compatible RPC is still protected by role.
select set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
do $$
declare race constant uuid:='b1820000-0000-4000-8000-000000000001';
  old jsonb; latest jsonb; result jsonb; actor integer;
begin
  old:=public.actv_operations_event(race)->'public_details';
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000004',true);
  result:=public.actv_save_race_logistics_guarded(race,old,'Race lead venue','07:00','Lead pickup');
  assert result->>'venue'='Race lead venue';
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
  begin
    perform public.actv_save_race_logistics_guarded(race,old,'Stale organizer venue','08:00','Stale');
    raise exception 'Stale logistics form accepted';
  exception when sqlstate 'PT409' then null; end;
  latest:=public.actv_operations_event(race)->'public_details';
  assert latest->>'venue'='Race lead venue';
  result:=public.actv_save_race_logistics_guarded(race,latest,'Organizer venue','08:00','Organizer pickup');
  assert result->>'venue'='Organizer venue';
  latest:=public.actv_operations_event(race)->'public_details';
  for actor in 3..5 loop
    if actor=4 then continue; end if;
    perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-'||lpad(actor::text,12,'0'),true);
    begin
      perform public.actv_save_race_logistics_guarded(race,latest,'Unauthorized','09:00','Unauthorized');
      raise exception 'Unauthorized logistics writer accepted';
    exception when insufficient_privilege then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000001',true);
  assert (public.actv_operations_event(race)->'public_details')=latest;
end $$;

-- A creation acknowledgement may be lost while a separate tab completes
-- setup. A retry with the same UUID never changes the existing race.
select set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
do $$
declare race constant uuid:='b1820000-0000-4000-8000-000000000002';
  draft jsonb:=jsonb_build_object('organizer_id','c1820000-0000-4000-8000-000000000001',
    'name','Create once fixture','date',current_date+3,'distance','5K',
    'capacity',100,'price',100,'package_name','Individual','slug','create-once-fixture',
    'live_mode',false,'online_enabled',false,'folio_start',1);
  result jsonb; revision text;
begin
  result:=public.actv_create_race_draft_once(race,draft);
  assert result->>'event_id'=race::text and (result->>'created')::boolean;
  perform public.actv_configure_event(race,true);
  revision:=public.actv_operations_event(race)->>'edit_revision';
  result:=public.actv_create_race_draft_once(race,draft||'{"capacity":150}');
  assert result->>'event_id'=race::text and not (result->>'created')::boolean;
  assert public.actv_operations_event(race)->>'edit_revision'=revision;
  assert (public.actv_operations_event(race)->>'online_enabled')::boolean;
  assert (public.actv_operations_event(race)->>'cupo_maximo')::integer=100;
  begin
    perform public.actv_create_race_draft_once(race,draft||'{"online_enabled":true}');
    raise exception 'Published creation retry accepted';
  exception when invalid_parameter_value then null; end;
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000005',true);
  begin
    perform public.actv_create_race_draft_once(race,draft);
    raise exception 'Unrelated organizer recovered existing draft';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000003',true);
  begin
    perform public.actv_create_race_draft_once('b1820000-0000-4000-8000-000000000003',draft||'{"slug":"denied-draft"}');
    raise exception 'Cashier created a race';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- The same editor belongs to A and B. Select the higher UUID deliberately.
insert into actv_payments.members(organizer_id,user_id) values
 ('c1820000-0000-4000-8000-000000000002','a1820000-0000-4000-8000-000000000002');
set local role authenticated;
select set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
do $$
declare
  race uuid:='b1820000-0000-4000-8000-000000000004';
  a uuid:='c1820000-0000-4000-8000-000000000001';
  patch text;
  b uuid:='c1820000-0000-4000-8000-000000000002';
  draft jsonb:=jsonb_build_object('name','Two owners','date',current_date+3,'distance','5K',
    'capacity',100,'price',100,'package_name','Individual','slug','explicit-owner',
    'live_mode',false,'online_enabled',false,'folio_start',1);
begin
  assert jsonb_array_length(public.actv_race_owners())=2;
  assert exists(select from jsonb_array_elements(public.actv_race_owners()) team
    where (team->>'id')::uuid=a and team->'can_publish'='true'::jsonb);
  assert exists(select from jsonb_array_elements(public.actv_race_owners()) team
    where (team->>'id')::uuid=b and team->'can_publish'='false'::jsonb);
  begin
    perform public.actv_create_race_draft_once(race,draft);
    raise exception 'Draft accepted an implicit owner';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.actv_operations_save_event(race,draft);
    raise exception 'Implicit owner accepted';
  exception when invalid_parameter_value then null; end;
  assert (public.actv_create_race_draft_once(race,draft||jsonb_build_object('organizer_id',b))->>'created')::boolean;
  -- A shared editor can open a new race without getting the account.
  assert public.actv_organizer_event_detail(race)->>'can_publish'='false';
  assert not (public.actv_organizer_event_detail(race) ? 'account_id');
  assert exists(select from jsonb_array_elements(public.actv_organizer_events()->'events') x
    where (x->>'event_id')::uuid=race and (x->>'organizer_id')::uuid=b);
  assert public.actv_operations_event(race)->>'can_publish'='false';
  perform public.actv_operations_save_event_guarded(race,public.actv_operations_event(race)->>'edit_revision',
    draft||'{"distance":"10K"}');
  foreach patch in array array['{"live_mode":true}','{"online_enabled":true}','{"price":180}','{"slug":"changed-url"}'] loop
    begin
      perform public.actv_operations_save_event_guarded(race,public.actv_operations_event(race)->>'edit_revision',draft||patch::jsonb);
      raise exception 'Non-finance editor published or repriced a race';
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    perform public.actv_create_race_draft_once(gen_random_uuid(),draft||jsonb_build_object('organizer_id',b,'live_mode',true,'slug','blocked-live'));
    raise exception 'Live draft accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000005',true);
  begin
    perform public.actv_organizer_event_detail('b1820000-0000-4000-8000-000000000001');
    raise exception 'Unrelated detail accepted';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
  begin
    perform public.actv_operations_save_event(race,draft||jsonb_build_object('organizer_id',a));
    raise exception 'Legacy writer accepted unguarded edit';
  exception when insufficient_privilege then null; end;
  begin
    perform public.actv_create_race_draft_once(race,draft||jsonb_build_object('organizer_id',a));
    raise exception 'Retry switched organizers';
  exception when insufficient_privilege then null; end;
  begin
    perform public.actv_operations_save_event_guarded(race,public.actv_operations_event(race)->>'edit_revision',draft||jsonb_build_object('organizer_id',a));
    raise exception 'Update switched organizers';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000001',true);
  perform public.actv_operations_save_event('b1820000-0000-4000-8000-000000000005',
    draft||jsonb_build_object('organizer_id',a,'slug','explicit-manager'));
end $$;
reset role;
do $$ begin
  begin
    update actv_payments.events set organizer_id='c1820000-0000-4000-8000-000000000001'
      where event_id='b1820000-0000-4000-8000-000000000004';
    raise exception 'Direct race transfer accepted';
  exception when check_violation then null; end;
  assert (select organizer_id='c1820000-0000-4000-8000-000000000002' from actv_payments.events
    where event_id='b1820000-0000-4000-8000-000000000004');
  assert (select organizer_id='c1820000-0000-4000-8000-000000000001' from actv_payments.events
    where event_id='b1820000-0000-4000-8000-000000000005');
end $$;
delete from actv_payments.members where organizer_id='c1820000-0000-4000-8000-000000000002'
  and user_id='a1820000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub','a1820000-0000-4000-8000-000000000002',true);
do $$ begin
  assert jsonb_array_length(public.actv_race_owners())=1;
  begin
    perform public.actv_create_race_draft_once('b1820000-0000-4000-8000-000000000004',
      '{"organizer_id":"c1820000-0000-4000-8000-000000000002","online_enabled":false}');
    raise exception 'Revoked membership recovered a draft';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
