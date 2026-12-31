-- Disposable staging-base only. Compare all persisted registration totals against
-- the original COUNT(*) rule. No role may set capacity by editing the projection.
begin;
do $$
declare
  race_a uuid;
  race_b uuid;
  previous_a bigint; previous_b bigint;
  reg uuid;
  client_role text;
begin
  foreach client_role in array array['anon','authenticated','service_role'] loop
    assert not has_table_privilege(client_role,'actv_payments.registration_totals',
      'select,insert,update,delete,truncate');
    assert not has_function_privilege(client_role,
      'actv_payments.reserve_basket(uuid,uuid,text,jsonb,uuid,boolean,text,boolean,text,boolean)','execute');
    assert not has_function_privilege(client_role,'actv_payments.track_registrations()','execute');
  end loop;

  -- The paid-folio gate must still reject reassignment or deletion even by
  -- a maintenance session. Neither a failed statement nor a refund frees a bib.
  select r.id,r.evento_id into strict reg,race_a from public.inscripciones r
    where r.actv_order_item_id is not null and r.actv_eligible limit 1;
  select id into strict race_b from public.eventos where id<>race_a limit 1;
  previous_a:=actv_payments.used(race_a);
  previous_b:=actv_payments.used(race_b);
  assert previous_a>0;
  begin
    update public.inscripciones set evento_id=race_b where id=reg;
    raise exception 'Paid registration moved';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.inscripciones where id=reg;
    raise exception 'Paid registration deleted';
  exception when insufficient_privilege then null;
  end;
  update public.inscripciones set evento_id=race_a,actv_eligible=false where id=reg;
  assert actv_payments.used(race_a)=previous_a;
  assert actv_payments.used(race_b)=previous_b;
end $$;
rollback;
