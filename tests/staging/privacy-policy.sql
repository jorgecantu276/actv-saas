-- Isolated actor/notice/live-sale boundary; every policy and runner is synthetic.
begin;
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data) values
 ('a1680000-0000-4000-8000-000000000001','privacy-admin@example.invalid',now(),'{}','{}'),
 ('a1680000-0000-4000-8000-000000000002','privacy-outsider@example.invalid',now(),'{}','{}');
insert into actv_payments.staff(user_id,role) values ('a1680000-0000-4000-8000-000000000001','manager');
insert into public.eventos(id,nombre_carrera,fecha,organizador,distancia,precio_1,nombre_precio_1,cupo_maximo,folio_inicial)
values ('b1680000-0000-4000-8000-000000000001','Synthetic privacy live',current_date+3,'ACTV','5K',100,'General',10,1);
insert into actv_payments.accounts(organizer_id,live_mode,account_id,ready)
values ('00000000-0000-4000-8000-000000000ac7',true,'acct_privacyFixture168',true)
on conflict(organizer_id,live_mode) do update set account_id=excluded.account_id,ready=true;
insert into actv_payments.events(event_id,organizer_id,live_mode,online_enabled)
values ('b1680000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000ac7',true,false);
insert into public.atletas(id,nombre,apellido,telefono,telefono_emergencia,talla_playera)
values ('c1680000-0000-4000-8000-000000000001','Synthetic','Privacy one','8685550168','8685550169','M'),
 ('c1680000-0000-4000-8000-000000000002','Synthetic','Privacy two','8685550170','8685550171','M');
update actv_payments.sales_control set paused=false;

do $$ begin
  assert public.actv_public_privacy_policy() is null;
  begin
    update actv_payments.events set online_enabled=true where event_id='b1680000-0000-4000-8000-000000000001';
    raise exception 'Live registration enabled without privacy policy';
  exception when check_violation then null; end;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','a1680000-0000-4000-8000-000000000002',true);
do $$ begin
  assert public.actv_public_privacy_policy() is null;
  begin perform public.actv_admin_privacy_policy(); raise exception 'Unrelated user read drafts'; exception when insufficient_privilege then null; end;
  begin perform public.actv_save_privacy_policy(0,'publish','Synthetic','Test address','private@example.invalid','Synthetic approved test text','Fixture only');
    raise exception 'Unrelated user published'; exception when insufficient_privilege then null; end;
  assert not exists(select from pg_class c where c.relnamespace='actv_payments'::regnamespace
    and c.relname='privacy_policy_revisions' and has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE'));
end $$;
select set_config('request.jwt.claim.sub','a1680000-0000-4000-8000-000000000001',true);
do $$
declare e constant uuid:='b1680000-0000-4000-8000-000000000001';
  a constant uuid:='c1680000-0000-4000-8000-000000000001';
  req constant uuid:='d1680000-0000-4000-8000-000000000001';
  p jsonb; items jsonb; sale jsonb; first jsonb;
begin
  items:=jsonb_build_array(jsonb_build_object('athlete_id',a,'package',1));
  begin
    perform public.actv_create_staff_order(e,req,'cash',items,false);
    raise exception 'Live order reserved without privacy notice';
  exception when check_violation then null; end;
  begin
    perform public.actv_save_privacy_policy(0,'publish','','','incorrect','','');
    raise exception 'Incomplete publication accepted';
  exception when invalid_parameter_value then null; end;
  assert (public.actv_save_privacy_policy(0,'draft','Draft only','','','','Private internal draft')->'latest'->>'revision')::integer=1;
  assert public.actv_public_privacy_policy() is null;
  assert (public.actv_save_privacy_policy(1,'publish','Synthetic responsible','Synthetic address only',
    'privacy@example.invalid','Synthetic approved policy text','Synthetic legal document')->'published'->>'revision')::integer=2;
  assert public.actv_public_privacy_policy()->>'controller_name'='Synthetic responsible';
  assert not (public.actv_public_privacy_policy() ? 'actor') and not (public.actv_public_privacy_policy() ? 'source_reference');
  begin
    perform public.actv_save_privacy_policy(1,'draft','','','','','');
    raise exception 'Stale revision approved';
  exception when check_violation then null; end;
  assert (public.actv_save_privacy_policy(2,'draft','Synthetic revision pending','','','','Private draft')->'latest'->>'revision')::integer=3;
  assert (public.actv_public_privacy_policy()->>'revision')::integer=2;
  p:=public.actv_registration_policy(e);
  assert p->>'notice_version'='ACTV-2' and p->>'notice_text' like '%privacy@example.invalid%';
  assert (p->>'inherits_global_notice')::boolean and p->>'event_notice_version' is null;
  p:=public.actv_set_registration_policy(e,array['nombre','apellido','telefono','telefono_emergencia','talla_playera'],
    'RACE-test',null,'Synthetic approved race policy',null);
  assert p->>'notice_version'='RACE-test' and p->>'event_notice_version'='RACE-test';
  assert not (p->>'inherits_global_notice')::boolean;
  p:=public.actv_set_registration_policy(e,array['nombre','apellido','telefono','telefono_emergencia','talla_playera'],null,null,null,null);
  assert p->>'notice_version'='ACTV-2' and (p->>'inherits_global_notice')::boolean and p->>'event_notice_version' is null;
  begin
    perform public.actv_create_staff_order(e,req,'cash',items,false);
    raise exception 'Live order accepted without notice acknowledgment';
  exception when invalid_parameter_value then null; end;
  items:=jsonb_build_array(jsonb_build_object('athlete_id',a,'package',1,'consent',
    jsonb_build_object('policy_revision',p->'revision','notice_version',p->'notice_version','notice_accepted',true)));
  begin perform public.actv_configure_event(e,true,p_slug=>'synthetic-privacy-community');
    raise exception 'Unreviewed live checkout opened'; exception when check_violation then null; end;
  begin perform public.actv_review_commission(e,'outdated',true,'Synthetic stale decision');
    raise exception 'Stale commission accepted'; exception when sqlstate 'PT409' then null; end;
  perform public.actv_review_commission(e,public.actv_operations_event(e)->>'edit_revision',false,'Synthetic fee exemption');
  perform public.actv_configure_event(e,true,p_slug=>'synthetic-privacy-community');
  perform public.actv_save_community_event(null,null,'Synthetic privacy community',current_date+3,'ACTV',null,'5K','scheduled',true,null,array[e]);
  assert public.actv_public_community_calendar(true) @> '[{"name":"Synthetic privacy community","registration_options":[{"checkout_slug":"synthetic-privacy-community"}]}]'::jsonb;
  first:=public.actv_create_staff_order(e,req,'cash',items,false);
  assert first->>'state'='pending';
  assert (public.actv_save_privacy_policy(3,'withdraw','','','','','Withdraw fixture')->>'published') is null;
  assert public.actv_public_privacy_policy() is null;
  assert public.actv_public_community_calendar(true) @> '[{"name":"Synthetic privacy community","registration_options":[{"checkout_slug":null}]}]'::jsonb;
  sale:=public.actv_create_staff_order(e,req,'cash',items,false);
  assert sale->>'order_id'=first->>'order_id','original order not recoverable';
  begin
    perform public.actv_create_staff_order(e,gen_random_uuid(),'cash',
      jsonb_build_array(jsonb_build_object('athlete_id','c1680000-0000-4000-8000-000000000002','package',1)),false);
    raise exception 'Live sale after withdrawal';
  exception when check_violation then null; end;
end $$;
reset role;
do $$ begin
  assert exists(select from actv_payments.items i join actv_payments.orders o on o.id=i.order_id
    where o.event_id='b1680000-0000-4000-8000-000000000001'
    and i.accepted_snapshot#>>'{consent,notice_version}'='ACTV-2'
    and i.accepted_snapshot#>>'{consent,notice_text}' like '%Synthetic approved policy text%');
end $$;
set local role anon;
do $$ begin
  assert public.actv_public_privacy_policy() is null;
  begin perform public.actv_admin_privacy_policy(); raise exception 'Anonymous read drafts'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
