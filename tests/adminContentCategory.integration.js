const assert = require('node:assert/strict');
require('dotenv').config();
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const { sequelize } = require('../src/config/database');
const { User, ContentCategory } = require('../src/models');

async function run() {
  await sequelize.authenticate();
  const admin = await User.findOne({ where: { role: 1 }, attributes: ['user_id'] });
  if (!admin) throw new Error('Admin test account is required for integration test');
  const token = jwt.sign({ user_id: admin.user_id, role: 1 }, process.env.JWT_SECRET);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/admin/content-categories`;
  const sqlStatements = [];
  const originalLogging = sequelize.options.logging;
  sequelize.options.logging = (sql) => sqlStatements.push(sql);
  let categoryId;
  let archiveId;
  async function request(path = '', method = 'GET', body, authenticated = true) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(authenticated ? { Authorization: `Bearer ${token}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  }

  try {
    const unauthorized = await request('', 'GET', undefined, false);
    assert.equal(unauthorized.status, 401);
    const nonAdminToken = jwt.sign({ user_id: admin.user_id, role: 2 }, process.env.JWT_SECRET);
    const forbidden = await fetch(base, { headers: { Authorization: `Bearer ${nonAdminToken}` } });
    assert.equal(forbidden.status, 403);

    const expectedCategoryCount = await ContentCategory.count();
    const list = await request();
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(Array.isArray(list.body.data));
    assert.equal(list.body.data.length, expectedCategoryCount);

    const subtest = 'PK';
    const suffix = Date.now();
    const created = await request('', 'POST', { subtest, name: `Kategori uji ${suffix}` });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    categoryId = created.body.data.id;
    assert.equal(created.body.data.subtest, subtest);

    const filtered = await request(`?subtest=${subtest}`);
    assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
    assert.ok(filtered.body.data.some((item) => item.id === categoryId));
    assert.ok(filtered.body.data.every((item) => item.subtest === subtest));
    assert.ok(sqlStatements.some((sql) => sql.includes('FROM content_categories c') && !sql.includes(':subtest')));
    assert.ok(sqlStatements.some((sql) => sql.includes('FROM content_categories c') && sql.includes(`c.subtest='${subtest}'`) && !sql.includes(':subtest')));

    const updated = await request(`/${categoryId}`, 'PUT', { name: `Kategori edit ${suffix}` });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.data.name, `Kategori edit ${suffix}`);

    const deleted = await request(`/${categoryId}`, 'DELETE');
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    categoryId = null;

    const archiveCreated = await request('', 'POST', { subtest, name: `Kategori arsip ${suffix}` });
    assert.equal(archiveCreated.status, 201, JSON.stringify(archiveCreated.body));
    archiveId = archiveCreated.body.data.id;
    const archived = await request(`/${archiveId}/archive`, 'POST');
    assert.equal(archived.status, 200, JSON.stringify(archived.body));
    assert.ok(archived.body.data.archived_at);
    const archiveDeleted = await request(`/${archiveId}`, 'DELETE');
    assert.equal(archiveDeleted.status, 200, JSON.stringify(archiveDeleted.body));
    archiveId = null;

    console.log('Content category API GET/POST/PUT/DELETE/archive and admin auth passed');
  } finally {
    sequelize.options.logging = originalLogging;
    if (categoryId) await ContentCategory.destroy({ where: { id: categoryId } });
    if (archiveId) await ContentCategory.destroy({ where: { id: archiveId } });
    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
