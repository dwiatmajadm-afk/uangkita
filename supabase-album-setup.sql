-- Jalankan setelah supabase-setup.sql di Supabase SQL Editor.
-- Menyimpan metadata kenangan di database dan file foto di Storage privat.

create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  storage_path text not null,
  title text not null default '',
  caption text not null default '',
  date date not null,
  category text not null default 'lainnya',
  created_by uuid not null references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create index if not exists idx_memories_hh_date
  on public.memories (household_id, date desc, created_at desc);

alter table public.memories enable row level security;

drop policy if exists "memories_select_own" on public.memories;
create policy "memories_select_own" on public.memories
  for select to authenticated
  using (household_id = public.my_household_id());

drop policy if exists "memories_insert_own" on public.memories;
create policy "memories_insert_own" on public.memories
  for insert to authenticated
  with check (household_id = public.my_household_id() and created_by = auth.uid());

drop policy if exists "memories_update_own" on public.memories;
create policy "memories_update_own" on public.memories
  for update to authenticated
  using (household_id = public.my_household_id())
  with check (household_id = public.my_household_id());

drop policy if exists "memories_delete_own" on public.memories;
create policy "memories_delete_own" on public.memories
  for delete to authenticated
  using (household_id = public.my_household_id());

grant select, insert, update, delete on table public.memories to authenticated;

insert into storage.buckets (id, name, public)
values ('memory-photos', 'memory-photos', false)
on conflict (id) do update set public = false;

drop policy if exists "memory_photos_select_own" on storage.objects;
create policy "memory_photos_select_own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'memory-photos'
    and (storage.foldername(name))[1] = public.my_household_id()::text
  );

drop policy if exists "memory_photos_insert_own" on storage.objects;
create policy "memory_photos_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'memory-photos'
    and (storage.foldername(name))[1] = public.my_household_id()::text
  );

drop policy if exists "memory_photos_update_own" on storage.objects;
create policy "memory_photos_update_own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'memory-photos'
    and (storage.foldername(name))[1] = public.my_household_id()::text
  )
  with check (
    bucket_id = 'memory-photos'
    and (storage.foldername(name))[1] = public.my_household_id()::text
  );

drop policy if exists "memory_photos_delete_own" on storage.objects;
create policy "memory_photos_delete_own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'memory-photos'
    and (storage.foldername(name))[1] = public.my_household_id()::text
  );

create or replace function public.get_my_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hh_id uuid;
  v_hh record;
  v_display_name text;
  v_members jsonb;
  v_tx jsonb;
  v_budgets jsonb;
  v_memories jsonb;
begin
  if auth.uid() is null then raise exception 'Belum login.'; end if;

  select household_id, display_name into v_hh_id, v_display_name
  from public.household_members where user_id = auth.uid() limit 1;

  if v_hh_id is null then
    return jsonb_build_object('household', null, 'displayName', null);
  end if;

  select * into v_hh from public.households where id = v_hh_id;
  select coalesce(jsonb_agg(jsonb_build_object('username', display_name, 'createdAt', created_at) order by created_at asc), '[]'::jsonb)
    into v_members from public.household_members where household_id = v_hh_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'type', type, 'amount', amount, 'category', category, 'date', to_char(date, 'YYYY-MM-DD'), 'note', note, 'addedBy', added_by, 'createdAt', created_at) order by date desc, created_at desc), '[]'::jsonb)
    into v_tx from public.transactions where household_id = v_hh_id;
  select coalesce(jsonb_object_agg(month, amount), '{}'::jsonb)
    into v_budgets from public.budgets where household_id = v_hh_id;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'storagePath', storage_path, 'title', title, 'caption', caption, 'date', to_char(date, 'YYYY-MM-DD'), 'category', category, 'createdAt', created_at) order by date desc, created_at desc), '[]'::jsonb)
    into v_memories from public.memories where household_id = v_hh_id;

  return jsonb_build_object(
    'displayName', v_display_name,
    'household', jsonb_build_object(
      'id', v_hh.id, 'inviteCode', v_hh.invite_code, 'savingsTarget', v_hh.savings_target,
      'members', v_members, 'transactions', v_tx, 'budgets', v_budgets, 'memories', v_memories
    )
  );
end;
$$;

revoke all on function public.get_my_state() from public;
grant execute on function public.get_my_state() to authenticated;
