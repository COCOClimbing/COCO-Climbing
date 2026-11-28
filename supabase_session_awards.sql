-- ─── Session awards (2026-11-28) ─────────────────────────────────────────────
--
-- What each session earned (trophies and badges), so the Activity feed can
-- show a friend's awards with one small query instead of downloading their
-- whole climb history (see utils/awardsSync.ts and utils/achievements.ts).
--
-- Each phone works out its own awards from its full local history and writes
-- one row per session that earned something; sessions that earned nothing
-- have no row. `awards` is a list of ids, e.g. ["grade-chaser","gold"].
-- `rules_version` matches AWARD_RULES_VERSION in utils/achievements.ts, so a
-- rules change makes every phone rewrite its rows once.
--
-- Reads follow the sessions table: a row is visible exactly when its session
-- is (own, friends, public profiles; soft-deleted sessions stay hidden),
-- because the policy's subquery runs under the sessions RLS. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.session_awards (
  session_id    text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  awards        jsonb NOT NULL DEFAULT '[]',
  rules_version int NOT NULL DEFAULT 1,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS session_awards_user_id_idx ON public.session_awards (user_id);

ALTER TABLE public.session_awards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "View awards of visible sessions" ON public.session_awards;
DROP POLICY IF EXISTS "Users can insert own awards"     ON public.session_awards;
DROP POLICY IF EXISTS "Users can update own awards"     ON public.session_awards;
DROP POLICY IF EXISTS "Users can delete own awards"     ON public.session_awards;

CREATE POLICY "View awards of visible sessions"
  ON public.session_awards FOR SELECT
  USING (
    auth.uid() = user_id
    OR EXISTS (SELECT 1 FROM public.sessions s WHERE s.id = session_awards.session_id)
  );

-- Awards are derived data the owner's phone rewrites, so the owner may also
-- delete them (unlike sessions/climbs, which only soft-delete)
CREATE POLICY "Users can insert own awards"
  ON public.session_awards FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update own awards"
  ON public.session_awards FOR UPDATE
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete own awards"
  ON public.session_awards FOR DELETE
  USING (auth.uid() = user_id);
