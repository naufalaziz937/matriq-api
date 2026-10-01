const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const definitions = require('../config/contentCategories');

async function prepareSchema() {
  await sequelize.query(`CREATE TABLE IF NOT EXISTS content_categories (
    id SERIAL PRIMARY KEY,
    subtest VARCHAR(3) NOT NULL,
    name VARCHAR(100) NOT NULL,
    CONSTRAINT content_categories_subtest_name_key UNIQUE (subtest, name)
  )`);
  for (const [subtest, names] of Object.entries(definitions)) {
    for (const name of names) {
      await sequelize.query('INSERT INTO content_categories (subtest,name) VALUES (:subtest,:name) ON CONFLICT (subtest,name) DO NOTHING', { replacements: { subtest, name } });
    }
  }
  await sequelize.query('ALTER TABLE materials ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES content_categories(id)');
  await sequelize.query('ALTER TABLE questions ADD COLUMN IF NOT EXISTS category_id INTEGER REFERENCES content_categories(id)');
  await sequelize.query(`UPDATE materials m SET category_id=c.id FROM content_categories c WHERE m.category_id IS NULL AND m.subtest::text=c.subtest AND LOWER(TRIM(m.category))=LOWER(TRIM(c.name))`);
  await sequelize.query(`UPDATE questions q SET category_id=c.id FROM content_categories c WHERE q.category_id IS NULL AND q.subtest::text=c.subtest AND LOWER(TRIM(q.category))=LOWER(TRIM(c.name))`);
  await sequelize.query('CREATE INDEX IF NOT EXISTS materials_category_id_idx ON materials(category_id)');
  await sequelize.query('CREATE INDEX IF NOT EXISTS questions_category_id_idx ON questions(category_id)');
}

async function findCategory(subtest, name) {
  const rows = await sequelize.query('SELECT id,subtest,name FROM content_categories WHERE subtest=:subtest AND LOWER(TRIM(name))=LOWER(TRIM(:name)) LIMIT 1', { replacements: { subtest, name }, type: QueryTypes.SELECT });
  return rows[0] || null;
}

module.exports = { prepareSchema, findCategory };
