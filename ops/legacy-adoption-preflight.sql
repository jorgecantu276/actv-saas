-- Read-only aggregate inventory of the legacy public schema and Storage metadata.
-- Confirm target identity and change the explicit origin below for an isolated
-- rehearsal. The production reference is the observed legacy project; this file
-- performs no writes and never emits record IDs, contact details or object names.
with settings as (
  select 'https://ndjqyootqtnygyzhbjrz.supabase.co'::text as approved_origin
), reference_groups as (
  select foto_evidencia reference,count(*) as reference_count
  from public.inscripciones where foto_evidencia is not null group by foto_evidencia
), object_groups as (
  select name,count(*) as objects from storage.objects where bucket_id='evidencias_kits' group by name
), evidence as (
  select i.evento_id,i.foto_evidencia,r.reference_count,o.objects,
    i.foto_evidencia like settings.approved_origin||'/storage/v1/object/public/evidencias_kits/%' as approved_prefix
  from public.inscripciones i join reference_groups r on r.reference=i.foto_evidencia
  cross join settings
  left join object_groups o on i.foto_evidencia=settings.approved_origin||'/storage/v1/object/public/evidencias_kits/'||o.name
), phone_groups as (
  select count(*) as profiles from public.atletas
    where length(regexp_replace(telefono,'[^0-9]','','g'))>=10
    group by right(regexp_replace(telefono,'[^0-9]','','g'),10)
), club_groups as (
  select lower(btrim(nombre)) name_key,count(*) as matches from public.clubes group by lower(btrim(nombre))
), race_counts as (
  select e.id,e.fecha,e.activo,e.cupo_maximo,count(i.id) registrations
  from public.eventos e left join public.inscripciones i on e.id=i.evento_id group by e.id,e.fecha,e.activo,e.cupo_maximo
)
select jsonb_build_object(
  'tables',jsonb_build_object(
    'auth_users',(select count(*) from auth.users),'profiles',(select count(*) from public.perfiles),
    'athletes',(select count(*) from public.atletas),'clubs',(select count(*) from public.clubes),
    'events',(select count(*) from public.eventos),'registrations',(select count(*) from public.inscripciones),
    'clients',(select count(*) from public.clientes),'services',(select count(*) from public.servicios),
    'quotes',(select count(*) from public.cotizaciones)),
  'historical_registrations',jsonb_build_object(
    'without_event',(select count(*) from public.inscripciones where evento_id is null),
    'without_athlete',(select count(*) from public.inscripciones where atleta_id is null),
    'without_usable_folio',(select count(*) from public.inscripciones where nullif(btrim(folio_asignado),'') is null),
    'without_operator_or_seller',(select count(*) from public.inscripciones where usuario_id is null and vendedor_id is null),
    'with_unverified_nominal_amount',(select count(*) from public.inscripciones where monto_pagado is not null),
    'nominal_amount_total',(select coalesce(sum(monto_pagado),0) from public.inscripciones),
    'nominal_nonpositive',(select count(*) from public.inscripciones where monto_pagado<=0),
    'recorded_kit_deliveries',(select count(*) from public.inscripciones where kit_entregado is true),
    'recorded_methods',(select coalesce(jsonb_object_agg(method,num),'{}'::jsonb) from
      (select coalesce(metodo_pago,'unknown') method,count(*) num from public.inscripciones group by coalesce(metodo_pago,'unknown')) m)),
  'identity_and_directory',jsonb_build_object(
    'athletes_without_email',(select count(*) from public.atletas where nullif(btrim(email),'') is null),
    'shared_last_ten_digit_phone_groups',(select count(*) from phone_groups where profiles>1),
    'profiles_in_shared_phone_groups',(select coalesce(sum(profiles),0) from phone_groups where profiles>1),
    'ambiguous_club_name_groups',(select count(*) from club_groups where matches>1),
    'athletes_with_unresolved_or_ambiguous_club',(select count(*) from public.atletas a left join club_groups c
       on c.name_key=lower(btrim(a.club)) where nullif(btrim(a.club),'') is not null and c.matches is distinct from 1)),
  'race_configuration',jsonb_build_object(
    'unknown_or_nonpositive_capacity',(select count(*) from race_counts where cupo_maximo is null or cupo_maximo<=0),
    'registrations_above_recorded_capacity',(select count(*) from race_counts where registrations>coalesce(cupo_maximo,0)),
    'past_active_flags',(select count(*) from race_counts where activo is true and fecha<(now() at time zone 'America/Matamoros')::date),
    'current_or_future_active_flags',(select count(*) from race_counts where activo is true and fecha>=(now() at time zone 'America/Matamoros')::date)),
  'kit_evidence',jsonb_build_object(
    'references',(select count(*) from evidence),
    'storage_objects',(select coalesce(sum(objects),0) from object_groups),
    'unique_exact_known_event_matches',(select count(*) from evidence where reference_count=1 and objects=1 and evento_id is not null),
    'duplicate_reference_groups',(select count(*) from reference_groups where reference_count>1),
    'references_without_event',(select count(*) from evidence where evento_id is null),
    'references_without_exact_approved_object',(select count(*) from evidence where objects is null),
    'references_with_other_or_noncanonical_origin',(select count(*) from evidence where approved_prefix is not true),
    'unresolved_for_adoption',(select count(*) from evidence where reference_count<>1 or objects is distinct from 1 or evento_id is null),
    'storage_paths_without_exact_reference',(select count(*) from object_groups o cross join settings
      where not exists(select 1 from reference_groups r where r.reference=settings.approved_origin||'/storage/v1/object/public/evidencias_kits/'||o.name))),
  'business',jsonb_build_object(
    'duplicate_quote_folio_groups',(select count(*) from (select folio from public.cotizaciones group by folio having count(*)>1) q),
    'quotes_without_client',(select count(*) from public.cotizaciones where cliente_id is null),
    'recorded_nominal_quote_total',(select coalesce(sum(total),0) from public.cotizaciones))
) as legacy_adoption_inventory;
