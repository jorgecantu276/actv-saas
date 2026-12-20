begin;

-- Staff review the legacy directory for possible matches. Reject only a
-- reliably identical new profile. Retain the established MX default for a
-- legacy ten-digit local phone, and preserve explicit US country identity.
create function actv_payments.staff_athlete_contact_key(p_value text) returns text
language sql immutable strict set search_path='' as $$
  select case
    when btrim(p_value) !~ '^\+?[0-9(). -]+$' then null
    when digits ~ '^52[0-9]{10}$' or digits ~ '^1[0-9]{10}$' then '+'||digits
    when digits ~ '^[0-9]{10}$' and btrim(p_value) not like '+%' then '+52'||digits
    else null end
  from (select regexp_replace(p_value,'[^0-9]','','g') digits) s
$$;

create function actv_payments.staff_athlete_name_key(p_value text) returns text
language sql immutable strict set search_path='' as $$
  select translate(lower(regexp_replace(btrim(p_value),'[[:space:]]+',' ','g')),
    'áéíóúüñ','aeiouun')
$$;

create or replace function actv_payments.guard_staff_athlete_creation() returns trigger
language plpgsql security definer set search_path='' as $$
declare contact text; given_name text; family_name text;
begin
  if auth.uid() is null or actv_payments.role(auth.uid()) is null then return new; end if;
  contact:=actv_payments.staff_athlete_contact_key(new.telefono);
  given_name:=actv_payments.staff_athlete_name_key(new.nombre);
  family_name:=actv_payments.staff_athlete_name_key(new.apellido);
  if contact is null or nullif(given_name,'') is null
    or nullif(family_name,'') is null or new.fecha_nacimiento is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(
    concat_ws('|',given_name,family_name,contact,new.fecha_nacimiento::text),14800));
  if exists(select from public.atletas a where a.id<>new.id
    and a.fecha_nacimiento=new.fecha_nacimiento
    and actv_payments.staff_athlete_name_key(a.nombre)=given_name
    and actv_payments.staff_athlete_name_key(a.apellido)=family_name
    and actv_payments.staff_athlete_contact_key(a.telefono)=contact) then
    raise exception 'Ya existe un atleta con ese nombre, teléfono y fecha de nacimiento. Búscalo en el padrón.' using errcode='23505';
  end if;
  return new;
end $$;

revoke all on function actv_payments.staff_athlete_contact_key(text),
  actv_payments.staff_athlete_name_key(text) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
