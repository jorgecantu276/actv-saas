begin;

-- Accounts and public quote requests are project-wide data; unlike orders,
-- they have no event or trusted per-order payment mode. An unknown project
-- therefore requires the published policy. Only the database owner may
-- enroll a dedicated synthetic project in sandbox mode.
create table actv_payments.public_capture_configuration (
  singleton boolean primary key default true check (singleton),
  sandbox_enabled boolean not null default false
);
insert into actv_payments.public_capture_configuration default values;
alter table actv_payments.public_capture_configuration enable row level security;
revoke all on actv_payments.public_capture_configuration from public,anon,authenticated,service_role;

create function public.actv_public_capture_status() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('sandbox_enabled',coalesce(config.sandbox_enabled,false),
    'allowed',coalesce(config.sandbox_enabled,false) or actv_payments.privacy_ready())
  from (select true as singleton) s
  left join actv_payments.public_capture_configuration config using(singleton)
$$;

create function actv_payments.guard_public_capture() returns trigger
language plpgsql security definer set search_path='' as $$
declare is_sandbox boolean;
begin
  -- Serialize capture against mode changes and policy withdrawal. There is
  -- deliberately no bypass based on JWT claims, user metadata or API role.
  select sandbox_enabled into is_sandbox
    from actv_payments.public_capture_configuration where singleton for share;
  perform pg_advisory_xact_lock_shared(20261218,16800);
  if not coalesce(is_sandbox,false) and not actv_payments.privacy_ready() then
    raise exception 'El aviso de privacidad de ACTV debe estar publicado.' using errcode='23514';
  end if;
  return new;
end $$;

-- The database trigger also covers direct signup, OTP sign-up and admin
-- creation (including invitations); existing sign-in/recovery never inserts
-- an auth.users row. Do not depend on optional hosted Auth Hook enrollment.
create trigger actv_privacy_new_auth_user before insert on auth.users
for each row execute function actv_payments.guard_public_capture();

-- Guard inserts, rather than replacing the quote RPC: exact retries of a
-- previously accepted request still return its original result.
create trigger actv_privacy_new_quote before insert on actv_payments.quote_requests
for each row execute function actv_payments.guard_public_capture();

revoke all on function actv_payments.guard_public_capture(),public.actv_public_capture_status()
  from public,anon,authenticated,service_role;
grant execute on function public.actv_public_capture_status() to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
