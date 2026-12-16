begin;

do $$ begin
  -- The isolated financial fixture omits the retained business tables.
  if to_regclass('public.cotizaciones') is not null then
    alter table public.cotizaciones add column if not exists tipo_descuento text;
    alter table public.cotizaciones add column if not exists descuento_valor numeric;
    alter table public.cotizaciones add constraint actv_quote_discount_units check (
      descuento_valor is null or (descuento_valor>=0 and tipo_descuento is not null
        and tipo_descuento in ('Fijo','Porcentaje','Por Atleta')
        and (tipo_descuento<>'Porcentaje' or descuento_valor<=100))
    );
    alter table public.cotizaciones drop constraint cotizaciones_cliente_id_fkey;
    alter table public.cotizaciones add constraint cotizaciones_cliente_id_fkey
      foreign key(cliente_id) references public.clientes(id) on delete restrict;
  end if;
  if to_regclass('public.clubes') is not null then
    alter table public.atletas add column club_id bigint references public.clubes(id) on delete set null;
    create index actv_athletes_club_id on public.atletas(club_id) where club_id is not null;
    with unambiguous as (
      select lower(btrim(nombre)) as name_key,min(id) as id
      from public.clubes group by lower(btrim(nombre)) having count(*)=1
    )
    update public.atletas a set club_id=c.id
      from unambiguous c where lower(btrim(a.club))=c.name_key;
  end if;
end $$;

create function actv_payments.sync_athlete_club() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  -- Directory deletion clears the FK and leaves the previous text intact.
  if tg_op='UPDATE' and old.club_id is not null and new.club_id is null and new.club is not distinct from old.club
    and not exists(select from public.clubes where id=old.club_id) then return new; end if;
  select min(id) into new.club_id from public.clubes
    where lower(btrim(nombre))=lower(btrim(new.club)) having count(*)=1;
  if new.club_id is not null then select nombre into new.club from public.clubes where id=new.club_id; end if;
  return new;
end $$;

create function actv_payments.enforce_club_name() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='UPDATE' and new.nombre is not distinct from old.nombre then return new; end if;
  perform pg_advisory_xact_lock(20261126,12100);
  if exists(select from public.clubes where id<>new.id and lower(btrim(nombre))=lower(btrim(new.nombre))) then
    raise exception 'Ya existe un club con este nombre' using errcode='23505'; end if;
  return new;
end $$;

create function actv_payments.propagate_club_name() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.atletas set club=new.nombre where club_id=new.id and club is distinct from new.nombre;
  return new;
end $$;

do $$ begin
  if to_regclass('public.clubes') is not null then
    create trigger actv_athlete_club before insert or update of club,club_id on public.atletas
      for each row execute function actv_payments.sync_athlete_club();
    create trigger actv_unique_club_name before insert or update of nombre on public.clubes
      for each row execute function actv_payments.enforce_club_name();
    create trigger actv_club_current_members after update of nombre on public.clubes
      for each row when (old.nombre is distinct from new.nombre)
      execute function actv_payments.propagate_club_name();
  end if;
end $$;

create or replace function public.actv_operations_clubs(p_query text default '',p_offset integer default 0,p_limit integer default 25,p_sort text default 'az')
returns jsonb language plpgsql stable security definer set search_path='' as $$ begin
  if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
  if p_query is null or length(p_query)>120 or p_offset is null or p_offset not between 0 and 1000000
    or p_limit is null or p_limit not between 1 and 100 or p_sort is null or p_sort not in ('az','za','mayor','menor') then
    raise exception 'Página de clubes inválida' using errcode='22023'; end if;
  return (
    with matches as (
      select c.*,(select count(*) from public.atletas a where a.club_id=c.id) as total_atletas
      from public.clubes c where position(lower(p_query) in lower(concat_ws(' ',c.nombre,c.responsable1,c.responsable2)))>0
    ), numbered as (
      select m.*,row_number() over(order by
        case when p_sort='az' then lower(btrim(nombre)) end asc,
        case when p_sort='za' then lower(btrim(nombre)) end desc,
        case when p_sort='mayor' then total_atletas end desc,
        case when p_sort='menor' then total_atletas end asc,
        lower(btrim(nombre)),id) as position from matches m
    ) select jsonb_build_object('total',(select count(*) from matches),
      'rows',coalesce((select jsonb_agg(to_jsonb(x)-'position' order by position) from (
        select * from numbered order by position offset p_offset limit p_limit) x),'[]'::jsonb))
  );
end $$;

create or replace function public.actv_operations_club_members(p_club_id bigint,p_query text default '',p_offset integer default 0,p_limit integer default 25)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare club_name text; begin
  if actv_payments.role(auth.uid()) is null then raise insufficient_privilege; end if;
  if p_club_id is null or p_query is null or length(p_query)>120 or p_offset is null or p_offset not between 0 and 1000000
    or p_limit is null or p_limit not between 1 and 100 then raise exception 'Página de integrantes inválida' using errcode='22023'; end if;
  select nombre into club_name from public.clubes where id=p_club_id;
  if not found then raise exception 'Club no disponible' using errcode='P0002'; end if;
  return (with matches as (
    select a.id,a.nombre,a.apellido,a.telefono,a.club,a.talla_playera,a.genero
    from public.atletas a where a.club_id=p_club_id
      and position(lower(p_query) in lower(concat_ws(' ',a.nombre,a.apellido,a.telefono)))>0
  ) select jsonb_build_object('club',jsonb_build_object('id',p_club_id,'nombre',club_name),'total',(select count(*) from matches),
    'rows',coalesce((select jsonb_agg(to_jsonb(x) order by lower(x.nombre),lower(x.apellido),x.id) from (
      select * from matches order by lower(nombre),lower(apellido),id offset p_offset limit p_limit) x),'[]'::jsonb)));
end $$;

create function actv_payments.athlete_phone(p_value text) returns text
language sql immutable strict set search_path='' as $$
  select regexp_replace(regexp_replace(p_value,'[^0-9]','','g'),'^52([0-9]{10})$','\1')
$$;

create function actv_payments.guard_staff_athlete_creation() returns trigger
language plpgsql security definer set search_path='' as $$
declare phone text;
begin
  if auth.uid() is null or actv_payments.role(auth.uid()) is null then return new; end if;
  phone:=actv_payments.athlete_phone(new.telefono);
  if nullif(phone,'') is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|',lower(btrim(new.nombre)),lower(btrim(new.apellido)),phone),14800));
  if exists(select from public.atletas a where a.id<>new.id and lower(btrim(a.nombre))=lower(btrim(new.nombre))
    and lower(btrim(a.apellido))=lower(btrim(new.apellido)) and actv_payments.athlete_phone(a.telefono)=phone
    and (a.fecha_nacimiento is null or new.fecha_nacimiento is null or a.fecha_nacimiento=new.fecha_nacimiento)) then
    raise exception 'Ya existe un atleta con ese nombre y teléfono. Búscalo en el padrón.' using errcode='23505';
  end if;
  return new;
end $$;
create trigger actv_staff_athlete_creation before insert on public.atletas
  for each row execute function actv_payments.guard_staff_athlete_creation();
revoke all on function actv_payments.athlete_phone(text),actv_payments.guard_staff_athlete_creation(),
  actv_payments.enforce_club_name(),actv_payments.propagate_club_name(),actv_payments.sync_athlete_club()
  from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
