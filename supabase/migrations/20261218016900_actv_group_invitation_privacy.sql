begin;

-- A purchase gives the purchaser access to order recovery and the folio they
-- bought. It does not grant access to an independently verified contact
-- address recorded by staff for another person.
create or replace function actv_payments.participant_invitation_json(p_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',v.id,'registration_id',r.id,'event_id',r.evento_id,'folio',r.folio_asignado,
    'recipient_email',case when v.created_by=auth.uid()
      or v.recipient_email=actv_payments.verified_email(auth.uid())
      or actv_payments.can_sell(auth.uid(),r.evento_id) then v.recipient_email end,
    'created_at',v.created_at,'expires_at',v.expires_at,'verification_method',v.verification_method,
    'can_revoke',coalesce(v.redeemed_at is null and v.revoked_at is null and v.expires_at>clock_timestamp()
      and actv_payments.can_invite_participant(auth.uid(),r.id)
      and (v.created_by=auth.uid() or actv_payments.can_sell(auth.uid(),r.evento_id)),false),
    'state',case when v.redeemed_at is not null then 'linked' when v.revoked_at is not null then 'revoked'
      when v.expires_at<=clock_timestamp() then 'expired' else 'pending' end)
  from actv_payments.participant_invitations v join public.inscripciones r on r.id=v.registration_id where v.id=p_id
$$;

-- Preserve scoped staff oversight and the buyer's own invitation management.
-- A buyer may not cancel a different actor's in-person identity verification.
-- Redemption remains immutable regardless of which actor created the link.
create or replace function public.actv_revoke_participant_invitation(p_request_id uuid,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare invitation actv_payments.participant_invitations; r_id uuid; event_id uuid; begin
  perform pg_advisory_xact_lock(20261126,12100);
  select registration_id into r_id from actv_payments.participant_invitations where id=p_request_id;
  if not actv_payments.can_invite_participant(auth.uid(),r_id) then raise insufficient_privilege; end if;
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then raise invalid_parameter_value; end if;
  select evento_id into strict event_id from public.inscripciones where id=r_id for update;
  select * into strict invitation from actv_payments.participant_invitations where id=p_request_id for update;
  if invitation.created_by is distinct from auth.uid()
    and not actv_payments.can_sell(auth.uid(),event_id) then raise insufficient_privilege; end if;
  if invitation.redeemed_at is not null then raise exception 'La titularidad ya vinculada requiere otro procedimiento' using errcode='23514'; end if;
  if invitation.revoked_at is null then
    update actv_payments.participant_invitations set revoked_at=clock_timestamp(),revoked_by=auth.uid(),revoked_reason=btrim(p_reason)
      where id=invitation.id;
    insert into actv_payments.participant_link_audit(invitation_id,registration_id,actor,action,reason)
      values(invitation.id,r_id,auth.uid(),'revoked',btrim(p_reason));
  end if;
  return actv_payments.participant_invitation_json(invitation.id);
end $$;

notify pgrst,'reload schema';
commit;
