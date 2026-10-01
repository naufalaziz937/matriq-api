const { Op, QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const SUBTESTS = require('../config/subtests');
const VALID_CODES = new Set(SUBTESTS.map((item) => item.code));

function uniqueValues(value) {
  let values = value;
  if (typeof values === 'string') {
    try { values = JSON.parse(values); } catch { values = values.split(','); }
  }
  return [...new Set((Array.isArray(values) ? values : []).map(String).map((item) => item.trim()).filter(Boolean))];
}
async function prepareSchema() {
  await sequelize.query('ALTER TABLE materials ADD COLUMN IF NOT EXISTS code VARCHAR(40)');
  await sequelize.query(`UPDATE materials SET code='MAT-' || subtest::text || '-' || LPAD(id::text,6,'0') WHERE code IS NULL OR BTRIM(code)=''`);
  await sequelize.query('CREATE UNIQUE INDEX IF NOT EXISTS materials_code_unique_idx ON materials(code)');
  await sequelize.query('ALTER TABLE materials ALTER COLUMN code SET NOT NULL');
  await sequelize.query(`CREATE TABLE IF NOT EXISTS material_subtests (
    material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
    subtest VARCHAR(3) NOT NULL,
    PRIMARY KEY (material_id, subtest)
  )`);
  await sequelize.query(`CREATE TABLE IF NOT EXISTS material_categories (
    material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES content_categories(id) ON DELETE CASCADE,
    PRIMARY KEY (material_id, category_id)
  )`);
  await sequelize.query('INSERT INTO material_subtests(material_id,subtest) SELECT id,subtest::text FROM materials ON CONFLICT DO NOTHING');
  await sequelize.query('INSERT INTO material_categories(material_id,category_id) SELECT id,category_id FROM materials WHERE category_id IS NOT NULL ON CONFLICT DO NOTHING');
  await sequelize.query('CREATE INDEX IF NOT EXISTS material_subtests_subtest_idx ON material_subtests(subtest)');
  await sequelize.query('CREATE INDEX IF NOT EXISTS material_categories_category_idx ON material_categories(category_id)');
  await sequelize.query('CREATE INDEX IF NOT EXISTS practice_answers_question_answered_idx ON practice_answers(question_id, answered_at)');
  await sequelize.query('CREATE INDEX IF NOT EXISTS practice_sessions_user_session_idx ON practice_sessions(user_id, session_id)');
}
async function validateRelations(subtestsInput, categoryIdsInput) {
  const subtests = uniqueValues(subtestsInput).map((item) => item.toUpperCase());
  const categoryIds = uniqueValues(categoryIdsInput).map(Number);
  if (!subtests.length) return { error: 'Pilih minimal satu subtes' };
  if (subtests.some((code) => !VALID_CODES.has(code))) return { error: 'Subtes tidak valid' };
  if (!categoryIds.length || categoryIds.some((id) => !Number.isSafeInteger(id) || id < 1)) return { error: 'Pilih minimal satu kategori yang valid' };
  const { ContentCategory } = require('../models');
  const categories = await ContentCategory.findAll({ where: { id: { [Op.in]: categoryIds } }, attributes: ['id', 'subtest', 'name'], raw: true });
  if (categories.length !== categoryIds.length) return { error: 'Terdapat kategori yang tidak ditemukan' };
  if (categories.some((item) => !subtests.includes(item.subtest))) return { error: 'Kategori harus berasal dari subtes yang dipilih' };
  return { value: { subtests, categoryIds, categories } };
}
async function syncRelations(materialId, relations, transaction) {
  const { MaterialSubtest, MaterialCategory } = require('../models');
  await Promise.all([
    MaterialSubtest.destroy({ where: { material_id: materialId }, transaction }),
    MaterialCategory.destroy({ where: { material_id: materialId }, transaction }),
  ]);
  await MaterialSubtest.bulkCreate(relations.subtests.map((subtest) => ({ material_id: materialId, subtest })), { transaction, ignoreDuplicates: true });
  await MaterialCategory.bulkCreate(relations.categoryIds.map((category_id) => ({ material_id: materialId, category_id })), { transaction, ignoreDuplicates: true });
}
async function relationMaps(materialIds) {
  if (!materialIds.length) return { subtests: new Map(), categories: new Map() };
  const [subtestRows, categoryRows] = await Promise.all([
    sequelize.query(`SELECT ms.material_id,ms.subtest,s.name FROM material_subtests ms JOIN (VALUES ${SUBTESTS.map((_, index) => `(:c${index},:n${index})`).join(',')}) s(code,name) ON s.code=ms.subtest WHERE ms.material_id IN (:ids) ORDER BY ms.material_id,ms.subtest`, { replacements: { ids: materialIds, ...Object.fromEntries(SUBTESTS.flatMap((item, index) => [[`c${index}`, item.code], [`n${index}`, item.name]])) }, type: QueryTypes.SELECT }),
    sequelize.query('SELECT mc.material_id,c.id,c.subtest,c.name FROM material_categories mc JOIN content_categories c ON c.id=mc.category_id WHERE mc.material_id IN (:ids) ORDER BY mc.material_id,c.subtest,c.id', { replacements: { ids: materialIds }, type: QueryTypes.SELECT }),
  ]);
  const group = (rows, mapper) => rows.reduce((map, row) => { const id = Number(row.material_id); if (!map.has(id)) map.set(id, []); map.get(id).push(mapper(row)); return map; }, new Map());
  return { subtests: group(subtestRows, (row) => ({ code: row.subtest, name: row.name })), categories: group(categoryRows, (row) => ({ id: Number(row.id), subtest: row.subtest, name: row.name })) };
}
async function attachRelations(items) {
  const list = Array.isArray(items) ? items : [items];
  const plain = list.filter(Boolean).map((item) => typeof item.toJSON === 'function' ? item.toJSON() : { ...item });
  const maps = await relationMaps(plain.map((item) => item.id));
  const result = plain.map((item) => ({ ...item, subtests: maps.subtests.get(Number(item.id)) || [], categories: maps.categories.get(Number(item.id)) || [] }));
  return Array.isArray(items) ? result : result[0];
}
async function matchingMaterialIds(subtest, categoryId) {
  const replacements = { subtest, categoryId: Number(categoryId) || null };
  return sequelize.query(`SELECT DISTINCT ms.material_id AS id FROM material_subtests ms
    ${categoryId ? 'JOIN material_categories mc ON mc.material_id=ms.material_id JOIN content_categories c ON c.id=mc.category_id' : ''}
    WHERE ms.subtest=:subtest ${categoryId ? 'AND c.id=:categoryId AND c.subtest=:subtest' : ''}`, { replacements, type: QueryTypes.SELECT }).then((rows) => rows.map((row) => Number(row.id)));
}
module.exports = { prepareSchema, uniqueValues, validateRelations, syncRelations, attachRelations, matchingMaterialIds };
