-- Lets climbers rearrange the climbs in a session (long-press and drag).
-- Holds the climb ids in the chosen order; null means the order they were logged.
-- Run this before shipping the update that sends climb_order.
alter table public.sessions add column if not exists climb_order text[];
