-- Cosmetic Box v0.2 — Supabase setup
-- Supabase Dashboard > SQL Editor 에서 한 번 실행하세요.

create extension if not exists pgcrypto;

create table if not exists public.cosmetics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  type text not null check (type in ('skincare','base','color')),
  category text not null,
  brand text not null default '',
  name text not null,
  volume text not null default '',
  storage_location text not null default '',
  purchase_price numeric not null default 0 check (purchase_price >= 0),
  purchase_date date,
  tags text[] not null default '{}',
  memo text not null default '',
  image_paths jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.wishlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  category text not null check (category in ('기초','베이스','색조','기타')),
  brand text not null default '',
  price numeric not null default 0 check (price >= 0),
  priority text not null default '보통' check (priority in ('관심','보통','가져야해')),
  purchase_status text not null default '아직못삼' check (purchase_status in ('아직못삼','안사기로함','구매!')),
  seller text not null default '',
  sale_url text not null default '',
  purchase_date date,
  tags text[] not null default '{}',
  memo text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cosmetics_user_updated_idx on public.cosmetics(user_id, updated_at desc);
create index if not exists wishlist_user_updated_idx on public.wishlist(user_id, updated_at desc);

alter table public.cosmetics enable row level security;
alter table public.wishlist enable row level security;

-- Re-running this file safely replaces policies.
drop policy if exists "cosmetics_select_own" on public.cosmetics;
drop policy if exists "cosmetics_insert_own" on public.cosmetics;
drop policy if exists "cosmetics_update_own" on public.cosmetics;
drop policy if exists "cosmetics_delete_own" on public.cosmetics;
create policy "cosmetics_select_own" on public.cosmetics for select to authenticated using ((select auth.uid()) = user_id);
create policy "cosmetics_insert_own" on public.cosmetics for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "cosmetics_update_own" on public.cosmetics for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "cosmetics_delete_own" on public.cosmetics for delete to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "wishlist_select_own" on public.wishlist;
drop policy if exists "wishlist_insert_own" on public.wishlist;
drop policy if exists "wishlist_update_own" on public.wishlist;
drop policy if exists "wishlist_delete_own" on public.wishlist;
create policy "wishlist_select_own" on public.wishlist for select to authenticated using ((select auth.uid()) = user_id);
create policy "wishlist_insert_own" on public.wishlist for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "wishlist_update_own" on public.wishlist for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "wishlist_delete_own" on public.wishlist for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on table public.cosmetics to authenticated;
grant select, insert, update, delete on table public.wishlist to authenticated;

-- Private image bucket. Images are served with temporary signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'cosmetic-images',
  'cosmetic-images',
  false,
  10485760,
  array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "cosmetic_images_select_own" on storage.objects;
drop policy if exists "cosmetic_images_insert_own" on storage.objects;
drop policy if exists "cosmetic_images_update_own" on storage.objects;
drop policy if exists "cosmetic_images_delete_own" on storage.objects;

create policy "cosmetic_images_select_own"
on storage.objects for select to authenticated
using (
  bucket_id = 'cosmetic-images'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "cosmetic_images_insert_own"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'cosmetic-images'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "cosmetic_images_update_own"
on storage.objects for update to authenticated
using (
  bucket_id = 'cosmetic-images'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
)
with check (
  bucket_id = 'cosmetic-images'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "cosmetic_images_delete_own"
on storage.objects for delete to authenticated
using (
  bucket_id = 'cosmetic-images'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);
