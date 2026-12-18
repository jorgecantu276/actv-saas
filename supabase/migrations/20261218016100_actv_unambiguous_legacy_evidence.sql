begin;

-- A historical URL is a reference, not proof of ownership of the bytes.
-- Only a unique, exact reference at the explicitly approved source origin
-- can be adopted. Ambiguous references stay in the legacy review queue.
create or replace function public.actv_evidence_adopt_legacy(p_origin text) returns integer
language plpgsql security definer set search_path=pg_catalog,public,actv_payments as $$
declare n integer;
begin
  if not public.actv_is_payment_manager() then raise insufficient_privilege; end if;
  if p_origin is null or (p_origin !~ '^https://[a-z0-9-]+\.supabase\.co$'
    and p_origin !~ '^http://(127\.0\.0\.1|localhost):[0-9]+$') then
    raise invalid_parameter_value using message='Explicit Supabase origin required';
  end if;
  with unique_references as (
    select foto_evidencia from public.inscripciones
    where foto_evidencia is not null
    group by foto_evidencia having count(*)=1
  ), unique_objects as (
    select name from storage.objects where bucket_id='evidencias_kits'
    group by name having count(*)=1
  )
  insert into actv_payments.kit_evidence(registration_id,event_id,object_path,state,legacy,legacy_reference)
  select i.id,i.evento_id,o.name,'committed',true,i.foto_evidencia
  from public.inscripciones i
  join unique_references r on r.foto_evidencia=i.foto_evidencia
  join public.eventos e on e.id=i.evento_id
  join unique_objects o on i.foto_evidencia=p_origin||'/storage/v1/object/public/evidencias_kits/'||o.name
  where not exists(select 1 from actv_payments.kit_evidence k where k.registration_id=i.id or k.object_path=o.name)
  on conflict do nothing;
  get diagnostics n=row_count;
  return n;
end $$;

notify pgrst,'reload schema';
commit;
