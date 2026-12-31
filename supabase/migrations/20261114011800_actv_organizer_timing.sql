begin;

create index actv_timing_find_folio on public.inscripciones (evento_id,folio_asignado)
  where actv_eligible is true;

create table actv_payments.organizer_timing_results (
  registration_id uuid primary key references public.inscripciones on delete cascade,
  event_id uuid not null references actv_payments.events on delete cascade,
  bib text not null check (char_length(bib) between 1 and 32),
  revision integer not null check (revision >= 0),
  status text not null check (status in ('finished','dns','dnf','dsq','no_time')),
  chip_ms integer check (chip_ms > 0),
  gun_ms integer check (gun_ms > 0),
  overall_place integer check (overall_place > 0),
  category_place integer check (category_place > 0),
  gender_place integer check (gender_place > 0),
  unique (event_id, bib),
  check (status <> 'finished' or chip_ms is not null or gun_ms is not null)
);

create table actv_payments.timing_participants (
  registration_id uuid primary key references public.inscripciones on delete cascade,
  user_id uuid not null references auth.users on delete cascade
);

create index actv_timing_participant_user on actv_payments.timing_participants (user_id);

create table actv_payments.timing_claims (
  registration_id uuid primary key references public.inscripciones on delete cascade,
  token_hash bytea unique not null,
  expires_at timestamptz not null
);

alter table actv_payments.organizer_timing_results enable row level security;
alter table actv_payments.timing_participants enable row level security;
alter table actv_payments.timing_claims enable row level security;
revoke all on actv_payments.organizer_timing_results, actv_payments.timing_participants, actv_payments.timing_claims
  from public, anon, authenticated;

create function actv_payments.can_manage_timing(p_event_id uuid)
returns boolean language sql stable set search_path='' as $$
  select actv_payments.verified_email(auth.uid()) is not null and exists (
    select 1 from actv_payments.events e
    join actv_payments.members m on m.organizer_id=e.organizer_id
    where e.event_id=p_event_id and m.user_id=auth.uid()
  )
$$;

create function actv_payments.require_timing_organizer(p_event_id uuid)
returns void language plpgsql stable set search_path='' as $$
begin
  if not actv_payments.can_manage_timing(p_event_id) then
    raise exception 'Organizador no asignado al evento' using errcode='42501';
  end if;
end $$;

create type actv_payments.organizer_timing_row as (
  folio text,
  bib text,
  revision integer,
  status text,
  chip_ms integer,
  gun_ms integer,
  overall_place integer,
  category_place integer,
  gender_place integer
);

create function actv_payments.organizer_timing_batch(p_event_id uuid, p_rows jsonb, p_write boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  summary jsonb;
begin
  perform actv_payments.require_timing_organizer(p_event_id);
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Se requiere un lote de resultados' using errcode='22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 2000 or octet_length(p_rows::text) > 1048576 then
    raise exception 'El lote debe contener de 1 a 2000 resultados y ocupar como máximo 1 MiB' using errcode='22023';
  end if;
  if exists (select from jsonb_array_elements(p_rows) item where jsonb_typeof(item) <> 'object') then
    raise exception 'Cada resultado debe ser una fila de datos' using errcode='22023';
  end if;
  if exists (
    select from jsonb_array_elements(p_rows) item, lateral jsonb_each(item) as f(name, value)
    where case
      when f.name in ('folio','bib','status') then jsonb_typeof(f.value) <> 'string'
      when f.name in ('chip_ms','gun_ms','overall_place','category_place','gender_place','revision')
        then jsonb_typeof(f.value) not in ('number','null')
      else true
    end
  ) then
    raise exception 'El lote contiene campos o tipos no admitidos' using errcode='22023';
  end if;
  if exists (
    select from jsonb_populate_recordset(null::actv_payments.organizer_timing_row,p_rows) s
    where s.folio is null or char_length(s.folio) not between 1 and 32 or s.folio<>btrim(s.folio)
      or s.bib is null or char_length(s.bib) not between 1 and 32 or s.bib<>btrim(s.bib)
      or s.folio ~ '[[:cntrl:]]' or s.bib ~ '[[:cntrl:]]'
      or s.revision is null or s.revision<0
      or s.status is null or s.status not in ('finished','dns','dnf','dsq','no_time')
      or least(s.chip_ms,s.gun_ms,s.overall_place,s.category_place,s.gender_place)<=0
      or (s.status='finished' and s.chip_ms is null and s.gun_ms is null)
  ) then
    raise exception 'Revisa folio, dorsal, revisión, estado, tiempos y lugares' using errcode='22023';
  end if;
  if p_write then
    perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,11700));
    perform from public.inscripciones r
    where r.evento_id=p_event_id and r.actv_eligible is true
      and r.folio_asignado in (select item->>'folio' from jsonb_array_elements(p_rows) item)
    order by r.id for share;
  end if;

  with input as (
      select s.*, j.ordinality as line,
        count(*) over (partition by s.folio) as folio_count,
        count(*) over (partition by s.bib) as bib_count
      from jsonb_array_elements(p_rows) with ordinality as j(item, ordinality)
      cross join lateral jsonb_populate_record(null::actv_payments.organizer_timing_row,j.item) s
    ), classified as (
      select i.*, resolved.registration_id, case
        when i.folio_count>1 or i.bib_count>1 then 'duplicate'
        when resolved.matches=0 then 'folio_not_found'
        when resolved.matches>1 or official.registration_id is not null
          or (previous.registration_id is not null and previous.bib <> i.bib)
          or (by_bib.registration_id is not null and by_bib.registration_id <> resolved.registration_id)
          then 'assignment_conflict'
        when previous.revision>i.revision then 'older_revision'
        when previous.revision=i.revision then
          case when (previous.status,previous.chip_ms,previous.gun_ms,previous.overall_place,previous.category_place,previous.gender_place)
            is distinct from (i.status,i.chip_ms,i.gun_ms,i.overall_place,i.category_place,i.gender_place)
            then 'revision_conflict' else 'unchanged' end
        when participant.registration_id is null then 'pending_identity'
        else 'ready'
      end as outcome
      from input i
      cross join lateral (
        select count(*) as matches, min(r.id::text)::uuid as registration_id
        from public.inscripciones r
        where r.evento_id=p_event_id and r.folio_asignado=i.folio and r.actv_eligible is true
      ) resolved
      left join actv_payments.organizer_timing_results previous on previous.registration_id=resolved.registration_id
      left join actv_payments.organizer_timing_results by_bib on by_bib.event_id=p_event_id and by_bib.bib=i.bib
      left join actv_payments.timing_results official on official.registration_id=resolved.registration_id
      left join actv_payments.timing_participants participant on participant.registration_id=resolved.registration_id
    ), changed as (
      insert into actv_payments.organizer_timing_results as t
        (registration_id,event_id,bib,revision,status,chip_ms,gun_ms,overall_place,category_place,gender_place)
      select registration_id,p_event_id,bib,revision,status,chip_ms,gun_ms,overall_place,category_place,gender_place
      from classified
      where p_write and outcome in ('ready','pending_identity')
        and not exists (select from classified where outcome not in ('ready','pending_identity','unchanged'))
      on conflict (registration_id) do update set
        revision=excluded.revision,status=excluded.status,chip_ms=excluded.chip_ms,gun_ms=excluded.gun_ms,
        overall_place=excluded.overall_place,category_place=excluded.category_place,gender_place=excluded.gender_place
      where excluded.revision>t.revision
      returning registration_id
    )
    select jsonb_build_object(
      'total',count(*),
      'ready',count(*) filter (where outcome='ready'),
      'pending_identity',count(*) filter (where outcome='pending_identity'),
      'unchanged',count(*) filter (where outcome='unchanged'),
      'blocked',count(*) filter (where outcome not in ('ready','pending_identity','unchanged')),
      'written',(select count(*) from changed),
      'rows',jsonb_agg(jsonb_build_object('index',line,'folio',folio,'bib',bib,'status',outcome) order by line)
    ) into summary from classified;
  return summary;
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Tiempos, posiciones y revisión deben ser enteros válidos' using errcode='22023';
end $$;

create function public.actv_preview_organizer_timing(p_event_id uuid,p_rows jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select actv_payments.organizer_timing_batch(p_event_id,p_rows,false)
$$;

create function public.actv_publish_organizer_timing(p_event_id uuid,p_rows jsonb)
returns jsonb language sql security definer set search_path='' as $$
  select actv_payments.organizer_timing_batch(p_event_id,p_rows,true)
$$;

create function public.actv_create_timing_claim(p_event_id uuid,p_folio text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  registration uuid;
  matches integer;
  token text;
  expires timestamptz;
begin
  perform actv_payments.require_timing_organizer(p_event_id);
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,11700));
  select count(*),min(r.id::text)::uuid into matches,registration
  from public.inscripciones r
  where r.evento_id=p_event_id and r.folio_asignado=p_folio and r.actv_eligible is true;
  if matches<>1 then
    raise exception 'Folio no disponible' using errcode='P0002';
  end if;
  if exists (select from actv_payments.timing_participants where registration_id=registration)
    or exists (select from actv_payments.timing_results where registration_id=registration) then
    raise exception 'Este folio ya está vinculado' using errcode='23505';
  end if;
  token := replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  expires := clock_timestamp() + interval '7 days';
  insert into actv_payments.timing_claims(registration_id,token_hash,expires_at)
    values(registration,sha256(convert_to(token,'UTF8')),expires)
  on conflict (registration_id) do update set token_hash=excluded.token_hash,expires_at=excluded.expires_at;
  return jsonb_build_object('token',token,'expires_at',expires);
end $$;

create function public.actv_redeem_timing_claim(p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  runner uuid := auth.uid();
  digest bytea;
  event uuid;
  folio text;
  registration uuid;
begin
  if actv_payments.verified_email(runner) is null then
    raise exception 'Confirma tu correo para continuar' using errcode='42501';
  end if;
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then
    raise exception 'Código inválido o vencido' using errcode='P0002';
  end if;
  digest := sha256(convert_to(p_token,'UTF8'));
  select r.evento_id into event from actv_payments.timing_claims c
  join public.inscripciones r on r.id=c.registration_id
  where c.token_hash=digest and c.expires_at>clock_timestamp();
  if not found then raise exception 'Código inválido o vencido' using errcode='P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(event::text,11700));
  select r.id,r.folio_asignado into registration,folio
  from actv_payments.timing_claims c join public.inscripciones r on r.id=c.registration_id
  where c.token_hash=digest and c.expires_at>clock_timestamp() and r.evento_id=event and r.actv_eligible is true
    and not exists (select from actv_payments.timing_results t where t.registration_id=r.id)
  for share of r;
  if not found then raise exception 'Código inválido o vencido' using errcode='P0002'; end if;
  insert into actv_payments.timing_participants(registration_id,user_id) values(registration,runner)
    on conflict (registration_id) do nothing;
  if not found then raise exception 'Código inválido o vencido' using errcode='P0002'; end if;
  delete from actv_payments.timing_claims where token_hash=digest;
  return jsonb_build_object('event_id',event,'folio',folio);
end $$;

-- A service import can still supersede the organizer's marks for the same participant.
create function actv_payments.guard_timing_participant() returns trigger
language plpgsql set search_path='' as $$
begin
  if exists (
    select from actv_payments.timing_participants p
    where p.registration_id=new.registration_id and p.user_id<>new.runner_user_id
  ) then
    raise exception 'La inscripción ya está vinculada a otra cuenta verificada' using errcode='22023';
  end if;
  return new;
end $$;

create trigger actv_guard_timing_participant before insert or update of runner_user_id
on actv_payments.timing_results for each row execute function actv_payments.guard_timing_participant();

create or replace function public.actv_my_timing_results()
returns jsonb language sql stable security definer set search_path='' as $$
  with runner as (
    select auth.uid() as id where actv_payments.verified_email(auth.uid()) is not null
  ), results as (
    select t.registration_id,t.bib,t.status,t.chip_ms,t.gun_ms,t.overall_place,t.category_place
    from actv_payments.timing_results t join runner u on u.id=t.runner_user_id
    union all
    select t.registration_id,t.bib,t.status,t.chip_ms,t.gun_ms,t.overall_place,t.category_place
    from actv_payments.organizer_timing_results t
    join actv_payments.timing_participants p on p.registration_id=t.registration_id
    join runner u on u.id=p.user_id
    where not exists (select from actv_payments.timing_results official where official.registration_id=t.registration_id)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'event_id',e.id,'event_name',e.nombre_carrera,'event_date',e.fecha,'bib',t.bib,'status',t.status,
    'chip_ms',t.chip_ms,'gun_ms',t.gun_ms,'overall_place',t.overall_place,'category_place',t.category_place
  ) order by e.fecha desc,e.id,t.registration_id),'[]'::jsonb)
  from results t join public.inscripciones r on r.id=t.registration_id
  join public.eventos e on e.id=r.evento_id
$$;

create or replace function public.actv_organizer_attendance(p_event_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not actv_payments.can_record_attendance(auth.uid(),p_event_id) then
    raise exception 'Organizador no asignado al evento' using errcode='42501';
  end if;
  return (
    select jsonb_build_object('sales',count(*),'attended',count(a.registration_id),
      'can_record',(select e.fecha <= (now() at time zone 'America/Matamoros')::date from public.eventos e where e.id=p_event_id),
      'can_issue_timing_claim',actv_payments.can_manage_timing(p_event_id),
      'registrations',coalesce(jsonb_agg(jsonb_build_object(
        'registration_id',r.id,'folio',r.folio_asignado,
        'name',concat_ws(' ',at.nombre,at.apellido),
        'attended',a.registration_id is not null
      ) order by r.folio_asignado),'[]'::jsonb))
    from public.inscripciones r join public.atletas at on at.id=r.atleta_id
    left join actv_payments.attendance a on a.registration_id=r.id
    where r.evento_id=p_event_id and r.actv_eligible and r.folio_asignado is not null
  );
end $$;

revoke all on function actv_payments.can_manage_timing(uuid), actv_payments.require_timing_organizer(uuid),
  actv_payments.organizer_timing_batch(uuid,jsonb,boolean), actv_payments.guard_timing_participant(),
  public.actv_preview_organizer_timing(uuid,jsonb), public.actv_publish_organizer_timing(uuid,jsonb),
  public.actv_create_timing_claim(uuid,text), public.actv_redeem_timing_claim(text)
  from public, anon, authenticated;
grant execute on function public.actv_preview_organizer_timing(uuid,jsonb), public.actv_publish_organizer_timing(uuid,jsonb),
  public.actv_create_timing_claim(uuid,text), public.actv_redeem_timing_claim(text)
  to authenticated;

commit;
