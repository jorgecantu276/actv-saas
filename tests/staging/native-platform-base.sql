-- Native PostgreSQL rehearsal only. These minimal schemas model SQL dependencies,
-- not the Supabase Auth, PostgREST or Storage services.
do $$ begin
  if current_database() not in ('actv_native_platform','actv_native_retained','actv_legacy_containment','actv_export_fixture') then
    raise exception 'Native platform fixture database required';
  end if;
end $$;

create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb default '{}'::jsonb,
  raw_app_meta_data jsonb default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),current_user::text)
$$;

create schema storage;
create table storage.buckets (
  id text primary key,
  name text,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text,
  metadata jsonb
);
alter table storage.objects enable row level security;
grant usage on schema auth,storage to anon,authenticated,service_role;
grant select,insert,update,delete on storage.objects to anon,authenticated,service_role;
