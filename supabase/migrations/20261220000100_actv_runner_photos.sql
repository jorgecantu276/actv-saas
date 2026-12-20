begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('actv-runner-photos', 'actv-runner-photos', false, 2097152, array['image/jpeg']);

-- A single private image per authenticated account. Restrictive policies also
-- protect this bucket from permissive legacy storage policies.
create policy actv_runner_photo_owner on storage.objects for all to authenticated
using (bucket_id = 'actv-runner-photos' and name = (select auth.uid())::text || '/profile.jpg')
with check (bucket_id = 'actv-runner-photos' and name = (select auth.uid())::text || '/profile.jpg');

create policy actv_runner_photo_guard on storage.objects as restrictive for all to public
using (bucket_id <> 'actv-runner-photos' or
  (auth.role() = 'authenticated' and name = (select auth.uid())::text || '/profile.jpg'))
with check (bucket_id <> 'actv-runner-photos' or
  (auth.role() = 'authenticated' and name = (select auth.uid())::text || '/profile.jpg'));

create policy actv_runner_photo_bucket_insert on storage.buckets as restrictive for insert to anon, authenticated
with check (id <> 'actv-runner-photos');
create policy actv_runner_photo_bucket_update on storage.buckets as restrictive for update to anon, authenticated
using (id <> 'actv-runner-photos') with check (id <> 'actv-runner-photos');
create policy actv_runner_photo_bucket_delete on storage.buckets as restrictive for delete to anon, authenticated
using (id <> 'actv-runner-photos');

commit;
