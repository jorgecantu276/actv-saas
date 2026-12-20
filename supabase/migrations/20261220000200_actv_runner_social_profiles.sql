begin;

create table actv_payments.runner_social_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 2 and 60),
  bio text not null default '' check (char_length(bio) <= 180),
  public_slug text unique check (public_slug ~ '^[a-f0-9]{32}$'),
  share_achievements boolean not null default false,
  photo_jpeg text check (char_length(photo_jpeg) <= 400000),
  check (public_slug is not null or (not share_achievements and photo_jpeg is null))
);
alter table actv_payments.runner_social_profiles enable row level security;
revoke all on actv_payments.runner_social_profiles from public,anon,authenticated;

create function public.actv_my_runner_profile() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('display_name',display_name,'bio',bio,'slug',public_slug,
    'share_achievements',share_achievements,'share_photo',photo_jpeg is not null)
  from actv_payments.runner_social_profiles where user_id=auth.uid()
$$;

create function public.actv_save_runner_profile(p_display_name text,p_bio text,p_publish boolean,
  p_share_achievements boolean,p_photo_jpeg text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  v_user uuid := auth.uid();
  v_name text := btrim(coalesce(p_display_name,''));
  v_bio text := btrim(coalesce(p_bio,''));
  v_photo text := case when p_publish then p_photo_jpeg end;
begin
  if v_user is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
  if char_length(v_name) not between 2 and 60 or char_length(v_bio)>180 or p_publish is null
    or p_share_achievements is null then
    raise exception 'Perfil no válido' using errcode='22023';
  end if;
  if v_photo is not null then
    if char_length(v_photo)>400000 or v_photo !~ '^[A-Za-z0-9+/]+={0,2}$'
      or substring(decode(v_photo,'base64') from 1 for 3)<>decode('ffd8ff','hex') then
      raise exception 'Foto no válida' using errcode='22023';
    end if;
  end if;
  insert into actv_payments.runner_social_profiles as profile
    (user_id,display_name,bio,public_slug,share_achievements,photo_jpeg)
  values (v_user,v_name,v_bio,case when p_publish then replace(gen_random_uuid()::text,'-','') end,
    p_publish and p_share_achievements,v_photo)
  on conflict (user_id) do update set display_name=excluded.display_name,bio=excluded.bio,
    public_slug=case when p_publish then coalesce(profile.public_slug,excluded.public_slug) end,
    share_achievements=excluded.share_achievements,photo_jpeg=excluded.photo_jpeg;
  return public.actv_my_runner_profile();
end $$;

-- Public profiles include only an explicitly approved identity and separately
-- published, currently verified achievements. No identifiers, folios or contact data.
create function public.actv_public_runner_profile(p_slug text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('display_name',p.display_name,'bio',p.bio,'photo_jpeg',p.photo_jpeg,
    'achievements',case when p.share_achievements then coalesce((
      select jsonb_agg(jsonb_build_object('slug',r.achievement_slug,'event_name',r.event_name,'event_date',r.event_date)
        order by r.event_date desc,r.achievement_slug)
      from actv_payments.runner_registrations(p.user_id) r
      where r.personal and r.attended and r.achievement_slug is not null
    ),'[]'::jsonb) else '[]'::jsonb end)
  from actv_payments.runner_social_profiles p where p.public_slug=p_slug
$$;

revoke all on function public.actv_my_runner_profile(),public.actv_save_runner_profile(text,text,boolean,boolean,text),
  public.actv_public_runner_profile(text) from public,anon,authenticated;
grant execute on function public.actv_my_runner_profile(),public.actv_save_runner_profile(text,text,boolean,boolean,text) to authenticated;
grant execute on function public.actv_public_runner_profile(text) to anon,authenticated;
notify pgrst,'reload schema';
commit;
