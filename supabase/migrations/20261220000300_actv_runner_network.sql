begin;

alter table actv_payments.runner_social_profiles
  add column club_name text not null default '' check (char_length(club_name)<=80),
  add column next_goal text not null default '' check (char_length(next_goal)<=100),
  add column cover_theme text not null default 'salida' check (cover_theme in ('salida','ruta','comunidad')),
  add column discoverable boolean not null default false,
  add constraint runner_discoverable_public check (not discoverable or public_slug is not null);

create table actv_payments.runner_follows (
  follower_id uuid not null references actv_payments.runner_social_profiles(user_id) on delete cascade,
  followed_id uuid not null references actv_payments.runner_social_profiles(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(follower_id,followed_id), check(follower_id<>followed_id)
);
create index runner_follows_followed on actv_payments.runner_follows(followed_id);
create table actv_payments.runner_kudos (
  user_id uuid not null references actv_payments.runner_social_profiles(user_id) on delete cascade,
  registration_id uuid not null references actv_payments.runner_entries(registration_id) on delete cascade,
  created_at timestamptz not null default now(), primary key(user_id,registration_id)
);
create index runner_kudos_registration on actv_payments.runner_kudos(registration_id);
create table actv_payments.runner_blocks (
  blocker_id uuid not null references actv_payments.runner_social_profiles(user_id) on delete cascade,
  blocked_id uuid not null references actv_payments.runner_social_profiles(user_id) on delete cascade,
  primary key(blocker_id,blocked_id), check(blocker_id<>blocked_id)
);
alter table actv_payments.runner_follows enable row level security;
alter table actv_payments.runner_kudos enable row level security;
alter table actv_payments.runner_blocks enable row level security;
revoke all on actv_payments.runner_follows,actv_payments.runner_kudos,actv_payments.runner_blocks from public,anon,authenticated;

create function actv_payments.runner_blocked(p_actor uuid,p_target uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from actv_payments.runner_blocks
 where (blocker_id=p_actor and blocked_id=p_target) or (blocker_id=p_target and blocked_id=p_actor))
$$;

-- The existing profile save RPC remains compatible. Revoking the public link
-- removes social connections/reactions and disables directory discovery.
create function actv_payments.runner_profile_visibility() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.public_slug is null then
    new.discoverable=false;
    if old.public_slug is not null then
      delete from actv_payments.runner_follows where follower_id=old.user_id or followed_id=old.user_id;
      delete from actv_payments.runner_kudos where user_id=old.user_id
        or registration_id in (select registration_id from actv_payments.runner_entries where user_id=old.user_id);
    end if;
  end if;
  return new;
end $$;
create trigger runner_profile_visibility before update on actv_payments.runner_social_profiles
for each row execute function actv_payments.runner_profile_visibility();

create function actv_payments.runner_achievement_visibility() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.achievement_slug is distinct from new.achievement_slug then
    delete from actv_payments.runner_kudos where registration_id=old.registration_id;
  end if;
  return new;
end $$;
create trigger runner_achievement_visibility after update of achievement_slug on actv_payments.runner_entries
for each row execute function actv_payments.runner_achievement_visibility();

create or replace function public.actv_my_runner_profile() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('display_name',display_name,'bio',bio,'slug',public_slug,
    'share_achievements',share_achievements,'share_photo',photo_jpeg is not null,
    'club_name',club_name,'next_goal',next_goal,'cover_theme',cover_theme,'discoverable',discoverable)
  from actv_payments.runner_social_profiles where user_id=auth.uid()
$$;

create function public.actv_save_runner_network_profile(p_display_name text,p_bio text,p_publish boolean,
  p_share_achievements boolean,p_photo_jpeg text,p_club_name text,p_next_goal text,p_discoverable boolean,p_cover_theme text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if p_discoverable is null or p_cover_theme is null or p_cover_theme not in ('salida','ruta','comunidad') or char_length(coalesce(p_club_name,''))>80 or char_length(coalesce(p_next_goal,''))>100 then
    raise exception 'Perfil no válido' using errcode='22023';
  end if;
  perform public.actv_save_runner_profile(p_display_name,p_bio,p_publish,p_share_achievements,p_photo_jpeg);
  update actv_payments.runner_social_profiles set club_name=btrim(coalesce(p_club_name,'')),
    next_goal=btrim(coalesce(p_next_goal,'')),cover_theme=p_cover_theme,discoverable=p_publish and p_discoverable where user_id=auth.uid();
  return public.actv_my_runner_profile();
end $$;

create function actv_payments.runner_network_counts(p_user uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('followers',(select count(*) from actv_payments.runner_follows where followed_id=p_user),
    'following',(select count(*) from actv_payments.runner_follows where follower_id=p_user))
$$;

create or replace function public.actv_public_runner_profile(p_slug text) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('display_name',p.display_name,'bio',p.bio,'photo_jpeg',p.photo_jpeg,
    'club_name',p.club_name,'next_goal',p.next_goal,'cover_theme',p.cover_theme,'network',actv_payments.runner_network_counts(p.user_id),
    'achievements',case when p.share_achievements then coalesce((
      select jsonb_agg(jsonb_build_object('slug',r.achievement_slug,'event_name',r.event_name,'event_date',r.event_date,
        'kudos',(select count(*) from actv_payments.runner_kudos k where k.registration_id=r.registration_id))
        order by r.event_date desc,r.achievement_slug)
      from actv_payments.runner_registrations(p.user_id) r
      where r.personal and r.attended and r.achievement_slug is not null
    ),'[]'::jsonb) else '[]'::jsonb end)
  from actv_payments.runner_social_profiles p where p.public_slug=p_slug
$$;

create function public.actv_runner_connection(p_slug text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('own',p.user_id=auth.uid(),
   'ready',exists(select 1 from actv_payments.runner_social_profiles me where me.user_id=auth.uid() and me.public_slug is not null),
   'blocked',actv_payments.runner_blocked(auth.uid(),p.user_id),
   'blocked_by_me',exists(select 1 from actv_payments.runner_blocks where blocker_id=auth.uid() and blocked_id=p.user_id),
   'following',exists(select 1 from actv_payments.runner_follows where follower_id=auth.uid() and followed_id=p.user_id),
   'liked',coalesce((select jsonb_agg(r.achievement_slug) from actv_payments.runner_kudos k
     join actv_payments.runner_entries r using(registration_id)
     where k.user_id=auth.uid() and r.user_id=p.user_id and r.achievement_slug is not null),'[]'::jsonb))
 from actv_payments.runner_social_profiles p where p.public_slug=p_slug and auth.uid() is not null
$$;

-- Acquire account rows in a deterministic order, and recheck visibility after
-- locking so publishing/revoking and social mutations serialize.
create function actv_payments.runner_network_target(p_slug text) returns uuid
language plpgsql set search_path='' as $$
declare v_target uuid; v_actor uuid:=auth.uid();
begin
 if v_actor is null then raise exception 'Inicia sesión' using errcode='42501'; end if;
 select user_id into v_target from actv_payments.runner_social_profiles where public_slug=p_slug;
 if v_target is null or v_target=v_actor then raise exception 'Perfil no disponible' using errcode='42501'; end if;
 perform 1 from actv_payments.runner_social_profiles where user_id in (v_actor,v_target) order by user_id for update;
 if not exists(select 1 from actv_payments.runner_social_profiles where user_id=v_actor and public_slug is not null)
 or not exists(select 1 from actv_payments.runner_social_profiles where user_id=v_target and public_slug=p_slug) then
   raise exception 'Perfil no disponible' using errcode='42501';
 end if;
 return v_target;
end $$;

create function public.actv_runner_follow(p_slug text,p_follow boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_target uuid:=actv_payments.runner_network_target(p_slug);
begin
 if p_follow is null or actv_payments.runner_blocked(auth.uid(),v_target) then raise exception 'Conexión no disponible' using errcode='42501'; end if;
 if p_follow then insert into actv_payments.runner_follows(follower_id,followed_id) values(auth.uid(),v_target) on conflict do nothing;
 else delete from actv_payments.runner_follows where follower_id=auth.uid() and followed_id=v_target;
 end if;
 return public.actv_runner_connection(p_slug)||jsonb_build_object('network',actv_payments.runner_network_counts(v_target));
end $$;

create function public.actv_runner_kudos(p_slug text,p_achievement text,p_liked boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_target uuid:=actv_payments.runner_network_target(p_slug); v_registration uuid;
begin
 if p_liked is null or actv_payments.runner_blocked(auth.uid(),v_target)
 or not exists(select 1 from actv_payments.runner_social_profiles where user_id=v_target and share_achievements) then
   raise exception 'Logro no disponible' using errcode='42501';
 end if;
 select own.registration_id into v_registration from actv_payments.runner_entries own
 join actv_payments.attendance_state a using(registration_id)
 where own.user_id=v_target and own.achievement_slug=p_achievement and a.present for update of own;
 if v_registration is null then raise exception 'Logro no disponible' using errcode='42501'; end if;
 if p_liked then insert into actv_payments.runner_kudos(user_id,registration_id) values(auth.uid(),v_registration) on conflict do nothing;
 else delete from actv_payments.runner_kudos where user_id=auth.uid() and registration_id=v_registration;
 end if;
 return jsonb_build_object('liked',p_liked,'count',(select count(*) from actv_payments.runner_kudos where registration_id=v_registration));
end $$;

create function public.actv_runner_block(p_slug text,p_block boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_target uuid:=actv_payments.runner_network_target(p_slug);
begin
 if p_block is null then raise exception 'Acción no válida' using errcode='22023'; end if;
 if p_block then
   insert into actv_payments.runner_blocks values(auth.uid(),v_target) on conflict do nothing;
   delete from actv_payments.runner_follows where (follower_id=auth.uid() and followed_id=v_target) or (follower_id=v_target and followed_id=auth.uid());
   delete from actv_payments.runner_kudos k using actv_payments.runner_entries r where k.registration_id=r.registration_id
      and ((k.user_id=auth.uid() and r.user_id=v_target) or (k.user_id=v_target and r.user_id=auth.uid()));
 else delete from actv_payments.runner_blocks where blocker_id=auth.uid() and blocked_id=v_target;
 end if;
 return public.actv_runner_connection(p_slug)||jsonb_build_object('network',actv_payments.runner_network_counts(v_target));
end $$;

-- Directory results are always opt-in. Following an unlisted athlete via
-- their shared link is still possible; the feed contains only approved achievements.
create function public.actv_runner_community(p_query text default '') returns jsonb
language sql stable security definer set search_path='' as $$
 with me as (select user_id from actv_payments.runner_social_profiles where user_id=auth.uid() and public_slug is not null),
 links as (select p.* from me join actv_payments.runner_follows f on f.follower_id=me.user_id
   join actv_payments.runner_social_profiles p on p.user_id=f.followed_id
   where p.public_slug is not null and not actv_payments.runner_blocked(me.user_id,p.user_id)),
 fans as (select p.*,exists(select 1 from links l where l.user_id=p.user_id) as following
   from me join actv_payments.runner_follows f on f.followed_id=me.user_id
   join actv_payments.runner_social_profiles p on p.user_id=f.follower_id
   where p.public_slug is not null and not actv_payments.runner_blocked(me.user_id,p.user_id)
   order by p.display_name,p.user_id limit 50),
 people as (select p.*,exists(select 1 from links l where l.user_id=p.user_id) as following
   from actv_payments.runner_social_profiles p cross join me
   where p.public_slug is not null and p.discoverable and p.user_id<>me.user_id
     and not actv_payments.runner_blocked(me.user_id,p.user_id)
     and position(lower(left(coalesce(p_query,''),80)) in lower(p.display_name||' '||p.club_name))>0
   order by following,p.display_name,p.user_id limit 12),
 recent as (select p.public_slug,p.display_name,p.club_name,p.photo_jpeg,r.registration_id,r.achievement_slug,r.event_name,r.event_date
   from links p cross join lateral actv_payments.runner_registrations(p.user_id) r
   where p.share_achievements and r.personal and r.attended and r.achievement_slug is not null
   order by r.event_date desc,r.achievement_slug limit 20)
 select jsonb_build_object('ready',exists(select 1 from me),'network',actv_payments.runner_network_counts(auth.uid()),
   'people',coalesce((select jsonb_agg(jsonb_build_object('slug',public_slug,'display_name',display_name,'club_name',club_name,
     'photo_jpeg',case when char_length(photo_jpeg)<=100000 then photo_jpeg end,'following',following) order by following,display_name,public_slug) from people),'[]'::jsonb),
   'following',coalesce((select jsonb_agg(jsonb_build_object('slug',public_slug,'display_name',display_name,'club_name',club_name)
     order by display_name,public_slug) from (select * from links order by display_name,public_slug limit 50) l),'[]'::jsonb),
   'followers',coalesce((select jsonb_agg(jsonb_build_object('slug',public_slug,'display_name',display_name,'club_name',club_name,'following',following)
     order by display_name,public_slug) from fans),'[]'::jsonb),
   'blocked',coalesce((select jsonb_agg(jsonb_build_object('slug',p.public_slug,'display_name',p.display_name,'club_name',p.club_name)
     order by p.display_name,p.public_slug) from me join actv_payments.runner_blocks b on b.blocker_id=me.user_id
     join actv_payments.runner_social_profiles p on p.user_id=b.blocked_id where p.public_slug is not null),'[]'::jsonb),
   'feed',coalesce((select jsonb_agg(jsonb_build_object('slug',public_slug,'display_name',display_name,'club_name',club_name,
     'photo_jpeg',case when char_length(photo_jpeg)<=100000 then photo_jpeg end,'achievement_slug',achievement_slug,'event_name',event_name,'event_date',event_date,
     'kudos',(select count(*) from actv_payments.runner_kudos k where k.registration_id=recent.registration_id),
     'liked',exists(select 1 from actv_payments.runner_kudos k where k.registration_id=recent.registration_id and k.user_id=auth.uid()))
     order by event_date desc,achievement_slug) from recent),'[]'::jsonb))
$$;

revoke all on function actv_payments.runner_blocked(uuid,uuid),actv_payments.runner_network_counts(uuid),
 actv_payments.runner_network_target(text),actv_payments.runner_profile_visibility(),actv_payments.runner_achievement_visibility() from public,anon,authenticated;
revoke all on function public.actv_save_runner_network_profile(text,text,boolean,boolean,text,text,text,boolean,text),
 public.actv_runner_connection(text),public.actv_runner_follow(text,boolean),public.actv_runner_kudos(text,text,boolean),
 public.actv_runner_block(text,boolean),public.actv_runner_community(text) from public,anon,authenticated;
grant execute on function public.actv_save_runner_network_profile(text,text,boolean,boolean,text,text,text,boolean,text),
 public.actv_runner_connection(text),public.actv_runner_follow(text,boolean),public.actv_runner_kudos(text,text,boolean),
 public.actv_runner_block(text,boolean),public.actv_runner_community(text) to authenticated;
notify pgrst,'reload schema';
commit;
