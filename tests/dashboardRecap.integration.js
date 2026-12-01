const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const { sequelize } = require('../src/config/database');
const { User, TryoutRecap } = require('../src/models');
const service = require('../src/services/userTryoutRecap.service');

test('Dashboard and recap history against PostgreSQL', async () => {
  const student = await User.findOne({ where: { role: 2 }, attributes: ['user_id', 'role'] });
  assert.ok(student, 'Database requires a student test account');
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const token = jwt.sign({ user_id: student.user_id, role: student.role }, process.env.JWT_SECRET, { expiresIn: '2m' });
    const base = 'http://127.0.0.1:' + server.address().port + '/api/user/';
    for (const [path, status, auth] of [
      ['dashboard', 200, true],
      ['dashboard', 401, false],
      ['tryout-recap/history?platform&date_from&date_to&sort=newest&page=1&limit=10', 200, true],
      ['tryout-recap/history?platform=QA-absence&date_from=2026-02-01&date_to=2026-03-01&sort=oldest&page=1&limit=10', 200, true],
      ['tryout-recap/history?date_from=2026-02-30', 400, true],
      ['tryout-recap/history?date_from=2026-04-01&date_to=2026-03-01', 400, true],
      ['tryout-recap/history?limit=101', 400, true],
      ['tryout-recap/history?sort=broken', 400, true],
      ['tryout-recap/history', 401, false],
    ]) {
      const response = await fetch(base + path, { headers: auth ? { Authorization: 'Bearer ' + token } : {} });
      assert.equal(response.status, status, path);
      const json = await response.json();
      if (status === 200) {
        assert.equal(json.success, true);
        if (path === 'dashboard') assert.equal(json.data.user.user_id, student.user_id);
        else assert.ok(Array.isArray(json.data.recaps));
        if (path.includes('QA-absence')) assert.equal(json.data.pagination.total, 0);
      }
      console.log(response.status, path);
    }
  } finally {
    server.close();
  }

  const transaction = await sequelize.transaction();
  const original = sequelize.query;
  const platform = 'QA-' + Date.now();
  try {
    const timestamp = '2026-11-18';
    for (const total_score of [600, 660]) {
      await TryoutRecap.create({ user_id: student.user_id, platform, total_score, recap_at: timestamp }, { transaction });
    }
    sequelize.query = function (sql, options) {
      return original.call(this, sql, { ...options, transaction });
    };
    const history = await service.history(student.user_id, { platform, date_from: timestamp, date_to: timestamp, sort:'oldest', page:'2', limit:'1' });
    assert.equal(history.pagination.total, 2);
    assert.equal(history.recaps[0].total_score, 660);
    assert.equal(history.recaps[0].delta, 60);
    console.log('Non-empty history: 2 rows, page 2, delta 60.');
  } finally {
    sequelize.query = original;
    await transaction.rollback();
  }
  assert.equal(await TryoutRecap.count({ where: { platform } }), 0);
  console.log('Rollback verified.');
});

test.after(() => sequelize.close());
