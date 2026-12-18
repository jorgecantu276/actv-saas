begin;

-- Race changes go through the existing audited lifecycle and configuration
-- functions. Keep direct reads under actv_event_read for assigned staff.
revoke insert,update,delete on public.eventos from public,anon,authenticated;
drop policy if exists actv_event_admin on public.eventos;

-- Preserve the shared staff athlete directory and client-generated retry IDs.
-- Creation metadata and existing primary keys are controlled by the database.
revoke insert,update on public.atletas from public,anon,authenticated;
-- Removing a directory entry is an administrative operation; intake and
-- corrections remain available to active staff. Historical references retain
-- their existing foreign-key protection.
create policy actv_athlete_manager_delete on public.atletas as restrictive for delete to authenticated
  using ((select public.actv_is_payment_manager()));
do $$
declare insert_columns text; update_columns text;
begin
  -- Intersect the known directory fields with the installed legacy schema.
  -- Small payment fixtures have fewer optional columns than the full directory.
  select string_agg(quote_ident(attname),',' order by attnum) filter (where attname<>'usuario_id' and attname<>'id'),
    string_agg(quote_ident(attname),',' order by attnum)
    into update_columns,insert_columns
    from pg_attribute where attrelid='public.atletas'::regclass and attnum>0 and not attisdropped
      and attname in ('id','usuario_id','nombre','apellido','telefono','telefono_emergencia','email',
        'talla_playera','club','ciudad','genero','fecha_nacimiento','pr_5k','pr_10k','pr_21k','pr_42k','club_id');
  execute format('grant insert (%s) on public.atletas to authenticated',insert_columns);
  execute format('grant update (%s) on public.atletas to authenticated',update_columns);
end $$;

-- Older staff forms include usuario_id in the creation payload. Bind that
-- field to the authenticated actor and fill it when omitted. Trusted legacy
-- importers and definer functions retain their existing write privileges.
create function actv_payments.guard_athlete_creator() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user='authenticated' then
    if auth.uid() is null or (new.usuario_id is not null and new.usuario_id is distinct from auth.uid()) then
      raise exception 'El registro debe usar la identidad del personal autenticado' using errcode='42501';
    end if;
    new.usuario_id:=auth.uid();
  end if;
  return new;
end $$;
revoke all on function actv_payments.guard_athlete_creator() from public,anon,authenticated;

do $$ begin
  if exists(select from pg_attribute where attrelid='public.atletas'::regclass
    and attname='usuario_id' and not attisdropped) then
    create trigger actv_athlete_creator before insert on public.atletas
      for each row execute function actv_payments.guard_athlete_creator();
  end if;
end $$;

notify pgrst,'reload schema';
commit;
