begin;

create index runner_discoverable_club on actv_payments.runner_social_profiles(lower(club_name))
  where public_slug is not null and discoverable and share_achievements;
create index runner_published_entries_by_user on actv_payments.runner_entries(user_id)
  where achievement_slug is not null;

-- A club feed uses voluntary public directory affiliation and shared,
-- confirmed achievements. It never treats the self-entered club as membership.
create function public.actv_runner_club_feed(p_club text) returns jsonb
language sql stable security definer set search_path='' as $$
  with me as (
    select user_id from actv_payments.runner_social_profiles where user_id=auth.uid() and public_slug is not null
  ), members as (
    select p.* from actv_payments.runner_social_profiles p cross join me
    where p.public_slug is not null and p.discoverable and p.share_achievements
      and p.user_id<>me.user_id and not actv_payments.runner_blocked(me.user_id,p.user_id)
      and char_length(btrim(coalesce(p_club,''))) between 1 and 80 and lower(p.club_name)=lower(btrim(p_club))
  ), recent as (
    -- Match the personal, attended, published subset of runner_registrations
    -- via indexed entries rather than traversing each member's purchased orders.
    select p.public_slug,p.display_name,p.club_name,p.photo_jpeg,own.registration_id,own.achievement_slug,
      coalesce(s.effective#>>'{event,name}',e.nombre_carrera) as event_name,
      coalesce(a.observed_event_date,(s.original#>>'{event,date}')::date,(s.effective#>>'{event,date}')::date,e.fecha) as event_date
    from members p join actv_payments.runner_entries own on own.user_id=p.user_id and own.achievement_slug is not null
    join actv_payments.attendance_state a on a.registration_id=own.registration_id and a.present
    join public.inscripciones r on r.id=own.registration_id and r.folio_asignado is not null
    join public.eventos e on e.id=r.evento_id
    left join actv_payments.registration_snapshots s on s.registration_id=r.id
    order by event_date desc,own.achievement_slug limit 20
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'slug',public_slug,'display_name',display_name,'club_name',club_name,
    'photo_jpeg',case when char_length(photo_jpeg)<=100000 then photo_jpeg end,
    'achievement_slug',achievement_slug,'event_name',event_name,'event_date',event_date,
    'kudos',(select count(*) from actv_payments.runner_kudos k where k.registration_id=recent.registration_id),
    'liked',exists(select 1 from actv_payments.runner_kudos k where k.registration_id=recent.registration_id and k.user_id=auth.uid())
  ) order by event_date desc,achievement_slug),'[]'::jsonb) from recent
$$;
revoke all on function public.actv_runner_club_feed(text) from public,anon,authenticated;
grant execute on function public.actv_runner_club_feed(text) to authenticated;
notify pgrst,'reload schema';
commit;
