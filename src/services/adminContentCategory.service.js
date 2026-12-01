const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const SUBTESTS = require('../config/subtests');

const validSubtest = code => SUBTESTS.some(item => item.code === code);
const idValue = value => {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};

async function list({ subtest = '' } = {}) {
  const filterSql = subtest ? 'WHERE c.subtest=:subtest' : '';
  return sequelize.query(`SELECT c.id,c.subtest,c.name,c.archived_at,COUNT(q.id)::int AS question_count
    FROM content_categories c LEFT JOIN questions q ON q.category_id=c.id
    ${filterSql}
    GROUP BY c.id ORDER BY c.subtest,c.name`, {
    replacements: subtest ? { subtest } : {}, type: QueryTypes.SELECT,
  });
}

async function create({ subtest, name }) {
  const [row] = await sequelize.query(`INSERT INTO content_categories(subtest,name)
    VALUES(:subtest,:name) RETURNING id,subtest,name,archived_at`, {
    replacements: { subtest, name }, type: QueryTypes.SELECT,
  });
  return row;
}

async function update(id, name) {
  const [row] = await sequelize.query(`UPDATE content_categories SET name=:name
    WHERE id=:id RETURNING id,subtest,name,archived_at`, {
    replacements: { id, name }, type: QueryTypes.SELECT,
  });
  return row || null;
}

async function archive(id) {
  const [row] = await sequelize.query(`UPDATE content_categories
    SET archived_at=COALESCE(archived_at,NOW())
    WHERE id=:id RETURNING id,subtest,name,archived_at`, {
    replacements: { id }, type: QueryTypes.SELECT,
  });
  return row || null;
}

async function remove(id) {
  const references = [['questions', 'category_id'], ['materials', 'category_id'], ['material_categories', 'category_id']];
  return sequelize.transaction(async transaction => {
    const [category] = await sequelize.query('SELECT id FROM content_categories WHERE id=:id FOR UPDATE', {
      replacements: { id }, type: QueryTypes.SELECT, transaction,
    });
    if (!category) return { missing: true };
    for (const [table, column] of references) {
      if (!(await sequelize.getQueryInterface().tableExists(table))) continue;
      const columns = await sequelize.getQueryInterface().describeTable(table);
      if (!columns[column]) continue;
      const [row] = await sequelize.query(`SELECT COUNT(*)::int AS count FROM "${table}" WHERE "${column}"=:id`, {
        replacements: { id }, type: QueryTypes.SELECT, transaction,
      });
      if (Number(row.count) > 0) return { inUse: true };
    }
    await sequelize.query('DELETE FROM content_categories WHERE id=:id', { replacements: { id }, transaction });
    return { deleted: true };
  });
}

module.exports = { validSubtest, idValue, list, create, update, archive, remove };
