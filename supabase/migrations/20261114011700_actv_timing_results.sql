begin;

-- The timing provider supplies marks. The organizer reviews the registration and the
-- participant account before a trusted import populates this table.
create table actv_payments.timing_results (
  registration_id uuid primary key references public.inscripciones on delete cascade,
  runner_user_id uuid not null references auth.users on delete cascade,
  provider text not null check (provider ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  external_event_id text not null check (length(external_event_id) between 1 and 128),
  external_race_id text not null check (length(external_race_id) between 1 and 128),
  result_id text not null check (length(result_id) between 1 and 128),
  bib text not null check (length(bib) between 1 and 32),
  revision integer not null check (revision >= 0),
  status text not null check (status in ('finished','dns','dnf','dsq','no_time')),
  chip_ms integer check (chip_ms > 0),
  gun_ms integer check (gun_ms > 0),
  overall_place integer check (overall_place > 0),
  category_place integer check (category_place > 0),
  gender_place integer check (gender_place > 0),
  unique (provider, external_event_id, external_race_id, result_id),
  unique (provider, external_event_id, external_race_id, bib),
  check (status <> 'finished' or chip_ms is not null or gun_ms is not null)
);

create index actv_timing_runner_results on actv_payments.timing_results (runner_user_id);
alter table actv_payments.timing_results enable row level security;
revoke all on actv_payments.timing_results from public, anon, authenticated;

create function public.actv_my_timing_results()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'event_id', e.id,
    'event_name', e.nombre_carrera,
    'event_date', e.fecha,
    'bib', t.bib,
    'status', t.status,
    'chip_ms', t.chip_ms,
    'gun_ms', t.gun_ms,
    'overall_place', t.overall_place,
    'category_place', t.category_place
  ) order by e.fecha desc,e.id,t.registration_id),'[]'::jsonb)
  from actv_payments.timing_results t
  join public.inscripciones r on r.id=t.registration_id
  join public.eventos e on e.id=r.evento_id
  where t.runner_user_id=auth.uid() and actv_payments.verified_email(auth.uid()) is not null
$$;

-- The approved batch must explicitly bind each result to an authenticated participant,
-- rather than accepting a buyer's email or a public search result as proof of ownership.
create function public.actv_publish_timing_batch(p_event_id uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare
  applied integer;
begin
  if p_event_id is null or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Se requiere una edición y un lote de resultados' using errcode='22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 2000 then
    raise exception 'El lote debe tener entre 1 y 2000 resultados' using errcode='22023';
  end if;

  if exists (
    select 1 from jsonb_populate_recordset(null::actv_payments.timing_results,p_rows) s
    left join public.inscripciones r on r.id=s.registration_id and r.evento_id=p_event_id
    where r.id is null or actv_payments.verified_email(s.runner_user_id) is null
  ) then
    raise exception 'Hay una inscripción de otra edición o una cuenta sin verificar' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,11700));

  if exists (
    select 1 from jsonb_populate_recordset(null::actv_payments.timing_results,p_rows) s
    join actv_payments.timing_results t using (registration_id)
    where (t.runner_user_id,t.provider,t.external_event_id,t.external_race_id,t.result_id,t.bib)
      is distinct from (s.runner_user_id,s.provider,s.external_event_id,s.external_race_id,s.result_id,s.bib)
      or (t.revision=s.revision and t is distinct from s)
  ) then
    raise exception 'El lote cambia una asignación o contiene una corrección sin nueva revisión' using errcode='22023';
  end if;

  insert into actv_payments.timing_results as t
  select s.* from jsonb_populate_recordset(null::actv_payments.timing_results,p_rows) s
  on conflict (registration_id) do update set
    revision=excluded.revision,status=excluded.status,chip_ms=excluded.chip_ms,gun_ms=excluded.gun_ms,
    overall_place=excluded.overall_place,category_place=excluded.category_place,gender_place=excluded.gender_place
  where excluded.revision > t.revision;

  get diagnostics applied = row_count;
  return applied;
end $$;

revoke all on function public.actv_my_timing_results(), public.actv_publish_timing_batch(uuid,jsonb)
  from public, anon, authenticated;
grant execute on function public.actv_my_timing_results() to authenticated;
grant execute on function public.actv_publish_timing_batch(uuid,jsonb) to service_role;

commit;
