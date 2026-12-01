-- Additive migration: retain all existing material and practice history.
BEGIN;

ALTER TABLE content_categories
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL;

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS question_image_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS explanation_image_url TEXT NULL;

ALTER TABLE practice_sessions
  ADD COLUMN IF NOT EXISTS question_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS difficulty_levels JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS category_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS category_names JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS duration_limit_seconds INTEGER NOT NULL DEFAULT 1800,
  ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ;

ALTER TABLE practice_sessions ALTER COLUMN material_id DROP NOT NULL;

UPDATE practice_sessions
SET deadline_at = COALESCE(started_at, created_at, NOW()) + INTERVAL '30 minutes'
WHERE deadline_at IS NULL;

ALTER TABLE practice_sessions ALTER COLUMN deadline_at SET NOT NULL;

-- Snapshot the currently referenced question content to protect existing history
-- from future edits. Existing answers remain attached to the original question IDs.
UPDATE practice_sessions ps
SET question_snapshot = COALESCE((
  SELECT jsonb_agg(jsonb_build_object(
    'id', q.id, 'question', q.question, 'question_type', q.question_type,
    'subtest', q.subtest::text, 'category', q.category, 'category_id', q.category_id,
    'difficulty_level', q.difficulty_level, 'options', q.options,
    'correct_answer', q.correct_answer, 'explanation', q.explanation,
    'question_image_url', q.question_image_url,
    'explanation_image_url', q.explanation_image_url
  ) ORDER BY seq.ordinality)
  FROM jsonb_array_elements_text(ps.question_ids) WITH ORDINALITY AS seq(question_id, ordinality)
  JOIN questions q ON q.id = seq.question_id::int
), '[]'::jsonb)
WHERE question_snapshot = '[]'::jsonb;

CREATE INDEX IF NOT EXISTS questions_subtest_level_category_status_idx
  ON questions(subtest, difficulty_level, category_id, status);

COMMIT;
