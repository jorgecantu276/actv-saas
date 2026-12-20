begin;

-- Preserve the existing scoped writer for retained clients. New editors must
-- prove that their displayed logistics snapshot is still current.
create function public.actv_save_race_logistics_guarded(
  p_event_id uuid,p_expected jsonb,p_venue text,p_start_time text,p_pickup_details text
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(20261126,12100);
  if not coalesce(actv_payments.can_edit_race_logistics(auth.uid(),p_event_id),false) then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_event_id::text,12600));
  if p_expected is distinct from actv_payments.race_logistics_display(p_event_id) then
    raise exception 'Los datos cambiaron en otra sesión. Recarga antes de guardar.' using errcode='PT409';
  end if;
  return public.actv_save_race_logistics(p_event_id,p_venue,p_start_time,p_pickup_details);
end $$;
revoke all on function public.actv_save_race_logistics_guarded(uuid,jsonb,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.actv_save_race_logistics_guarded(uuid,jsonb,text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
