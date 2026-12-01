-- Stage 2 Additive Migration: Bank Soal categories, StudyProgress session tracking, and achievement updates.
-- Does NOT drop Materi tables or columns yet (handled in Stage 4 after code cutover and validation).
BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS content_categories_subtest_name_ci_uidx
  ON content_categories (subtest, LOWER(BTRIM(name)));

ALTER TABLE study_progress
  ADD COLUMN IF NOT EXISTS session_id INTEGER NULL,
  ADD COLUMN IF NOT EXISTS subtest VARCHAR(3) NULL,
  ADD COLUMN IF NOT EXISTS category_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS study_progress_session_id_uidx
  ON study_progress (session_id)
  WHERE session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS study_progress_user_subtest_idx
  ON study_progress (user_id, subtest);

CREATE INDEX IF NOT EXISTS practice_sessions_user_status_completed_idx
  ON practice_sessions (user_id, status, completed_at DESC);

-- Deactivate material-only achievements while preserving user_achievements history.
UPDATE achievements
SET is_active = false, updated_at = NOW()
WHERE condition_type IN ('materials_completed', 'material_master')
  AND is_active = true;

COMMIT;
