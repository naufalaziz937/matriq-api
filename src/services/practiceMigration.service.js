const { sequelize } = require('../config/database');

async function preparePracticeSchema() {
  if (!(await sequelize.getQueryInterface().tableExists('questions'))) return;
  await sequelize.query("ALTER TABLE IF EXISTS questions ADD COLUMN IF NOT EXISTS question_type VARCHAR(30) NOT NULL DEFAULT 'multiple_choice'");
  await sequelize.query('ALTER TABLE IF EXISTS questions ADD COLUMN IF NOT EXISTS difficulty_level INTEGER NOT NULL DEFAULT 1');
  await sequelize.query('ALTER TABLE IF EXISTS questions ADD COLUMN IF NOT EXISTS question_image_url TEXT');
  await sequelize.query('ALTER TABLE IF EXISTS questions ADD COLUMN IF NOT EXISTS explanation_image_url TEXT');
  if (await sequelize.getQueryInterface().tableExists('practice_sessions')) {
    await sequelize.query("ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS question_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb");
    await sequelize.query("ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS difficulty_levels JSONB NOT NULL DEFAULT '[]'::jsonb");
    await sequelize.query("ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS category_ids JSONB NOT NULL DEFAULT '[]'::jsonb");
    await sequelize.query("ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS category_names JSONB NOT NULL DEFAULT '[]'::jsonb");
    await sequelize.query('ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS duration_limit_seconds INTEGER NOT NULL DEFAULT 1800');
    await sequelize.query('ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ');
    await sequelize.query("UPDATE practice_sessions SET deadline_at=COALESCE(started_at,created_at,NOW()) + INTERVAL '30 minutes' WHERE deadline_at IS NULL");
    await sequelize.query('ALTER TABLE practice_sessions ALTER COLUMN deadline_at SET NOT NULL');
    const sessionColumns = await sequelize.getQueryInterface().describeTable('practice_sessions');
    if (sessionColumns.material_id?.allowNull === false) await sequelize.query('ALTER TABLE practice_sessions ALTER COLUMN material_id DROP NOT NULL');
    if (await sequelize.getQueryInterface().tableExists('questions')) {
      await sequelize.query(`UPDATE practice_sessions ps SET question_snapshot=COALESCE((SELECT jsonb_agg(jsonb_build_object('id',q.id,'question',q.question,'question_type',q.question_type,'subtest',q.subtest::text,'category',q.category,'category_id',q.category_id,'difficulty_level',q.difficulty_level,'options',q.options,'correct_answer',q.correct_answer,'explanation',q.explanation,'question_image_url',q.question_image_url,'explanation_image_url',q.explanation_image_url) ORDER BY item.ordinality) FROM jsonb_array_elements_text(ps.question_ids) WITH ORDINALITY item(question_id,ordinality) JOIN questions q ON q.id=item.question_id::int),'[]'::jsonb) WHERE ps.question_snapshot='[]'::jsonb`);
      await sequelize.query(`UPDATE practice_sessions ps SET category_ids=COALESCE((SELECT jsonb_agg(DISTINCT q.category_id) FROM jsonb_array_elements_text(ps.question_ids) id JOIN questions q ON q.id=id::int WHERE q.category_id IS NOT NULL),'[]'::jsonb),category_names=COALESCE((SELECT jsonb_agg(DISTINCT q.category) FROM jsonb_array_elements_text(ps.question_ids) id JOIN questions q ON q.id=id::int),'[]'::jsonb),difficulty_levels=COALESCE((SELECT jsonb_agg(DISTINCT q.difficulty_level) FROM jsonb_array_elements_text(ps.question_ids) id JOIN questions q ON q.id=id::int),'[]'::jsonb) WHERE ps.category_ids='[]'::jsonb OR ps.difficulty_levels='[]'::jsonb`);
    }
  }
  await sequelize.query("UPDATE questions SET difficulty_level=CASE difficulty WHEN 'medium' THEN 2 WHEN 'hard' THEN 3 ELSE 1 END WHERE difficulty_level=1 AND difficulty IN ('medium','hard')");
  await sequelize.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='questions_difficulty_level_check') THEN ALTER TABLE questions ADD CONSTRAINT questions_difficulty_level_check CHECK (difficulty_level BETWEEN 1 AND 4); END IF; END $$`);
}
module.exports = { preparePracticeSchema };
