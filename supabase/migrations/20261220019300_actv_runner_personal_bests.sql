begin;

-- Athlete-entered times remain private and independent of official results.
create table actv_payments.runner_personal_bests (
  user_id uuid not null references auth.users(id) on delete cascade,
  distance text not null check (distance in ('1K','3K','5K','8K','10K','15K','21.1K','42.2K')),
  elapsed_seconds integer not null check (elapsed_seconds between 1 and 86400),
  achieved_on date not null,
  primary key (user_id,distance)
);
alter table actv_payments.runner_personal_bests enable row level security;
revoke all on actv_payments.runner_personal_bests from public,anon,authenticated;

create function public.actv_my_runner_bests() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'distance',distance,'elapsed_seconds',elapsed_seconds,'achieved_on',achieved_on
  ) order by replace(distance,'K','')::numeric),'[]'::jsonb)
  from actv_payments.runner_personal_bests where user_id=auth.uid()
$$;

create function public.actv_save_runner_best(p_distance text,p_elapsed_seconds integer,p_achieved_on date,p_remove boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_distance is null or p_distance not in ('1K','3K','5K','8K','10K','15K','21.1K','42.2K') or p_remove is null then
    raise exception 'Distancia no válida' using errcode='22023';
  end if;
  if p_remove then
    delete from actv_payments.runner_personal_bests where user_id=v_user and distance=p_distance;
  else
    if p_elapsed_seconds is null or p_elapsed_seconds not between 1 and 86400 or p_achieved_on is null
      or p_achieved_on > (statement_timestamp() at time zone 'America/Matamoros')::date
      or p_achieved_on < date '1900-01-01' then
      raise exception 'Tiempo o fecha no válidos' using errcode='22023';
    end if;
    insert into actv_payments.runner_personal_bests(user_id,distance,elapsed_seconds,achieved_on)
    values(v_user,p_distance,p_elapsed_seconds,p_achieved_on)
    on conflict(user_id,distance) do update set elapsed_seconds=excluded.elapsed_seconds,achieved_on=excluded.achieved_on;
  end if;
  return public.actv_my_runner_bests();
end $$;

revoke all on function public.actv_my_runner_bests(),public.actv_save_runner_best(text,integer,date,boolean) from public,anon,authenticated;
grant execute on function public.actv_my_runner_bests(),public.actv_save_runner_best(text,integer,date,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
