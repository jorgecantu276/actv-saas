begin;

-- A printed receipt can start a review, never establish ownership. Staff must still
-- verify the participant and use the audited invitation and acceptance contracts.
create table actv_payments.counter_reviews (
  requester uuid not null references auth.users(id) on delete cascade,
  registration_id uuid not null references public.inscripciones(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (requester,registration_id)
);
alter table actv_payments.counter_reviews enable row level security;
revoke all on actv_payments.counter_reviews from public,anon,authenticated,service_role;
create index counter_reviews_registration on actv_payments.counter_reviews(registration_id,created_at);

create function public.actv_request_counter_review(p_receipt uuid,p_folio text) returns void
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
  if actv_payments.verified_email(actor) is null then raise insufficient_privilege; end if;
  if p_receipt is null or p_folio is null or length(btrim(p_folio)) not between 1 and 64 then
    raise invalid_parameter_value;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,22500));
  delete from actv_payments.counter_reviews where requester=actor and created_at<now()-interval '14 days';
  if (select count(*) from actv_payments.counter_reviews where requester=actor and created_at>now()-interval '24 hours')>=10 then
    raise exception 'Límite diario de revisión de comprobantes' using errcode='23514';
  end if;
  -- Do not disclose a registration, participant, payment or existing owner to the requester.
  insert into actv_payments.counter_reviews(requester,registration_id)
  select actor,r.id from actv_payments.orders o
    join actv_payments.items i on i.order_id=o.id
    join public.inscripciones r on r.actv_order_item_id=i.id and r.evento_id=o.event_id
    where o.id=p_receipt and o.channel in ('cash','terminal') and o.state='issued'
      and lower(r.folio_asignado)=lower(btrim(p_folio))
      and actv_payments.participant_linkable(r.id)
      and not exists(select 1 from actv_payments.runner_entries where registration_id=r.id)
  on conflict (requester,registration_id) do nothing;
end $$;

create function public.actv_counter_reviews(p_event_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or actv_payments.verified_email(auth.uid()) is null
     or actv_payments.can_sell(auth.uid(),p_event_id) is not true then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('registration_id',r.id,'folio',r.folio_asignado,
    'email',actv_payments.verified_email(c.requester)) order by c.created_at)
    from actv_payments.counter_reviews c join public.inscripciones r on r.id=c.registration_id
    where r.evento_id=p_event_id and c.created_at>now()-interval '14 days'
      and actv_payments.verified_email(c.requester) is not null
      and actv_payments.participant_linkable(r.id)
      and not exists(select 1 from actv_payments.runner_entries where registration_id=r.id)
      and not exists(select 1 from actv_payments.participant_invitations v where v.registration_id=r.id
        and v.revoked_at is null and v.redeemed_at is null and v.expires_at>now())), '[]'::jsonb);
end $$;

revoke all on function public.actv_request_counter_review(uuid,text),public.actv_counter_reviews(uuid) from public,anon;
grant execute on function public.actv_request_counter_review(uuid,text),public.actv_counter_reviews(uuid) to authenticated;
commit;
