-- User-editable profile details and private profile-picture storage.

alter table public."user"
  add column if not exists avatar_path text;

grant update (username, avatar_path) on public."user" to authenticated;

create or replace function public.sync_auth_profile_email()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public."user"
  set email = new.email
  where auth_user_id = new.id
    and email is distinct from new.email;
  return new;
end;
$$;
revoke all on function public.sync_auth_profile_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed_sync_profile on auth.users;
create trigger on_auth_user_email_changed_sync_profile
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function public.sync_auth_profile_email();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-pictures',
  'profile-pictures',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists profile_picture_read_own on storage.objects;
create policy profile_picture_read_own
  on storage.objects for select to authenticated
  using (
    bucket_id = 'profile-pictures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists profile_picture_insert_own on storage.objects;
create policy profile_picture_insert_own
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'profile-pictures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists profile_picture_update_own on storage.objects;
create policy profile_picture_update_own
  on storage.objects for update to authenticated
  using (
    bucket_id = 'profile-pictures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'profile-pictures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists profile_picture_delete_own on storage.objects;
create policy profile_picture_delete_own
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'profile-pictures'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

notify pgrst, 'reload schema';
