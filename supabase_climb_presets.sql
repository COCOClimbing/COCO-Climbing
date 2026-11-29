-- Climb presets: saved lists of climbs (e.g. a board warmup) that can be
-- loaded into a session as placeholders. Only the preset itself syncs; the
-- placeholders stay on the phone and logged ones become normal climbs.
--
-- Safe to run before or after shipping: the app skips preset sync quietly
-- until this table exists.

create table if not exists public.climb_presets (
  id               text primary key,
  user_id          uuid references auth.users on delete cascade not null,
  name             text not null,
  climbs           jsonb not null default '[]',
  created_at_local text,
  updated_at_local text,
  synced_at        timestamptz default now()
);

create index if not exists climb_presets_user_id_idx on public.climb_presets (user_id);

alter table public.climb_presets enable row level security;

drop policy if exists "Users can manage own presets" on public.climb_presets;
create policy "Users can manage own presets"
  on public.climb_presets for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
