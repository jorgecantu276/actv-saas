-- Run only after seeding legacy-adoption-seed.sql and applying the candidate.
begin;
do $$
declare
  retained record;
  actual jsonb;
begin
  assert current_database() in ('actv_legacy_adoption','actv_native_retained'), 'Unexpected rehearsal database';
  assert exists(select from actv_legacy_fixture.retained), 'Retained fixture missing';

  -- Compare precisely the previously existing columns of every seeded table.
  -- Added columns (links, eligibility and quote metadata) are checked separately.
  for retained in select * from actv_legacy_fixture.retained loop
    execute format('select jsonb_agg(to_jsonb(t) - $1 order by id) from %s t',retained.source::regclass)
      into actual using case retained.source
        when 'public.atletas' then array['club_id']::text[]
        when 'public.inscripciones' then array['actv_order_item_id','actv_eligible']::text[]
        when 'public.cotizaciones' then array['tipo_descuento','descuento_valor','quote_request_id','followup_revision']::text[]
        else array[]::text[] end;
    assert actual=retained.rows, 'Retained data changed: '||retained.source;
  end loop;

  assert not exists(select from public.cotizaciones where followup_revision<>0)
    and not exists(select from actv_payments.quote_followups), 'Legacy quotes received fabricated follow-up';
  assert not exists(select from actv_payments.privacy_policy_revisions), 'Legacy privacy approval was fabricated';
  assert (select count(*) from actv_payments.staff)=0, 'Legacy profile labels were elevated into current staff';
  assert (select count(*) from public.atletas where telefono='8685550100' and email is null)=2, 'Shared phone athletes must remain separate';
  assert (select count(*) from public.atletas where club_id=161001)=2, 'Unambiguous legacy club linkage failed';
  assert (select count(*) from public.inscripciones where atleta_id='ad160002-0000-4000-8000-000000000001')=3, 'Repeat registrations lost';
  assert (select count(*) from public.inscripciones where folio_asignado='001')=2, 'Independent event folios merged';
  assert actv_payments.used('ad160001-0000-4000-8000-000000000001')=5, 'Historical registrations must consume their original event capacity';
  assert actv_payments.used('ad160001-0000-4000-8000-000000000002')=3, 'Independent event capacity changed';
  assert (select cupo_maximo is null from public.eventos where id='ad160001-0000-4000-8000-000000000002'), 'Unknown capacity invented';
  assert (select count(*) from actv_payments.events)=0, 'Legacy races were automatically enabled for payment';
  assert (select paused from actv_payments.sales_control)=true, 'New sales gate must install paused';

  assert (select count(*)=9 from actv_payments.registration_snapshots), 'Every registration must retain a snapshot';
  assert not exists(select 1 from actv_payments.registration_snapshots where original is not null or provenance<>'legacy_observed_at_upgrade'
    or effective#>>'{consent,status}' is distinct from 'unknown' or effective->>'accepted_at' is not null), 'Legacy observation represented as acceptance';
  assert (select effective#>>'{participant,nombre}'='Synthetic' and effective#>>'{participant,talla_playera}'='M'
    and effective#>>'{package,amount_minor}'='15000.00' from actv_payments.registration_snapshots where registration_id='ad160003-0000-4000-8000-000000000001'), 'Observed snapshot facts missing';
  assert (select effective#>>'{participant,nombre}' is null from actv_payments.registration_snapshots where registration_id='ad160003-0000-4000-8000-000000000005'), 'Orphan participant fabricated';
  assert (select count(*) from actv_payments.orders)=0 and (select count(*) from actv_payments.captures)=0, 'Legacy payments were confirmed without evidence';
  assert not exists(select 1 from public.inscripciones where actv_order_item_id is not null or actv_eligible is not null), 'Legacy payment state relabelled';
  assert (select count(*) from actv_payments.attendance_state)=0 and (select count(*) from actv_payments.runner_entries)=0, 'Historical kit flags were converted into attendance or account claims';
  assert actv_payments.registration_entry_allowed('ad160003-0000-4000-8000-000000000001'), 'Existing operational folio unexpectedly invalid';
  assert not actv_payments.registration_entry_allowed('ad160003-0000-4000-8000-000000000006'), 'Eventless row must not grant admission';
  assert not actv_payments.participant_linkable('ad160003-0000-4000-8000-000000000006'), 'Eventless row must not be linkable';
  assert not actv_payments.registration_entry_allowed('ad160003-0000-4000-8000-000000000008'), 'Missing folio must not grant admission';
  assert not actv_payments.registration_entry_allowed('ad160003-0000-4000-8000-000000000009'), 'Blank folio must not grant admission';
end $$;

-- Explicit approved manager bootstrap (fixture only), no metadata-derived authority.
insert into actv_payments.staff(user_id,role,all_events)
values ('ad160000-0000-4000-8000-000000000001','manager',true);
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','ad160000-0000-4000-8000-000000000002',true);
do $$ begin
  assert not public.actv_is_payment_staff(), 'Unprovisioned legacy cashier inherited authority';
  begin
    perform public.actv_evidence_adopt_legacy('https://synthetic.supabase.co');
    raise exception 'Unprovisioned legacy cashier adopted evidence';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','ad160000-0000-4000-8000-000000000001',true);
do $$ declare receipt jsonb; begin
  assert public.actv_is_payment_manager();
  assert public.actv_evidence_adopt_legacy('https://synthetic.supabase.co')=1, 'Only unique exact known-event reference should adopt';
  assert public.actv_evidence_adopt_legacy('https://synthetic.supabase.co')=0, 'Evidence adoption is not idempotent';
  assert public.actv_evidence_cleanup_status()->>'unmapped_legacy'='5', 'Ambiguous or missing references disappeared from review';
  receipt:=public.actv_sale_receipt(null,'ad160003-0000-4000-8000-000000000005',null,null);
  assert receipt->>'payment_status'='payment_unverified' and receipt->>'amount_minor' is null, 'Historical receipt falsely confirms payment';
  assert receipt->>'cashier_id' is null and receipt->>'cashier_name' is null, 'Historic actor was fabricated';
end $$;
reset role;
do $$ begin
  assert (select count(*) from actv_payments.kit_evidence)=1, 'Unexpected evidence mapping';
  assert exists(select from actv_payments.kit_evidence where registration_id='ad160003-0000-4000-8000-000000000001'
    and object_path='unique.jpg' and legacy and actor_id is null and committed_at is null and requested_at is null), 'Adoption invented evidence actor or retention date';
  assert (select count(*) from storage.objects where bucket_id='evidencias_kits')=5, 'Adoption removed retained content';
  assert (select count(*) from public.inscripciones where foto_evidencia is not null)=6, 'Adoption rewrote original references';
end $$;
rollback;
