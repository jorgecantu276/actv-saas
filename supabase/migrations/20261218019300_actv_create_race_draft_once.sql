begin;

-- A late acknowledgement of a draft creation must not overwrite a race
-- that another tab has already configured or opened for registration.
create function public.actv_create_race_draft_once(p_event_id uuid,p_values jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare owner_id uuid;
begin
  if auth.uid() is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if p_event_id is null or jsonb_typeof(p_values) is distinct from 'object'
    or p_values->'online_enabled' is distinct from 'false'::jsonb then
    raise exception 'Solo se puede crear un borrador sin inscripciones abiertas' using errcode='22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  if exists(select 1 from public.eventos where id=p_event_id) then
    select organizer_id into owner_id from actv_payments.events where event_id=p_event_id;
    if owner_id is null or (not actv_payments.is_manager(auth.uid()) and not exists(
      select 1 from actv_payments.members where organizer_id=owner_id and user_id=auth.uid())) then
      raise exception 'No autorizado' using errcode='42501';
    end if;
    return jsonb_build_object('event_id',p_event_id,'created',false);
  end if;

  return public.actv_operations_save_event(p_event_id,p_values)||jsonb_build_object('created',true);
end $$;
revoke all on function public.actv_create_race_draft_once(uuid,jsonb) from public,anon,service_role;
grant execute on function public.actv_create_race_draft_once(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
