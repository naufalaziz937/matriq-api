-- Stable, human-readable import identifier. Existing IDs remain internal and all
-- existing material rows are preserved.
ALTER TABLE materials ADD COLUMN IF NOT EXISTS code VARCHAR(40);
UPDATE materials
SET code = 'MAT-' || subtest::text || '-' || LPAD(id::text, 6, '0')
WHERE code IS NULL OR BTRIM(code) = '';
CREATE UNIQUE INDEX IF NOT EXISTS materials_code_unique_idx ON materials(code);
ALTER TABLE materials ALTER COLUMN code SET NOT NULL;

-- Supports unseen-first question selection without loading answer history into
-- the browser or issuing one query per question.
CREATE INDEX IF NOT EXISTS practice_answers_question_answered_idx
  ON practice_answers(question_id, answered_at);
CREATE INDEX IF NOT EXISTS practice_sessions_user_session_idx
  ON practice_sessions(user_id, session_id);
