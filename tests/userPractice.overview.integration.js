require('dotenv').config();
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const { sequelize } = require('../src/config/database');
const { User, PracticeSession } = require('../src/models');

async function run() {
  await sequelize.authenticate();
  const students = await User.findAll({ where: { role: 2 }, attributes: ['user_id'], raw: true, limit: 25 });
  if (!students.length) throw new Error('A student account is required for the authenticated endpoint check');

  let student = students[0];
  let hasCompletedSessions = true;
  for (const candidate of students) {
    const count = await PracticeSession.count({ where: { user_id: candidate.user_id, status: 'completed' } });
    if (!count) {
      student = candidate;
      hasCompletedSessions = false;
      break;
    }
  }

  const server = app.listen(0);
  const url = `http://127.0.0.1:${server.address().port}/api/user/practice`;
  const token = jwt.sign({ user_id: student.user_id, role: 2 }, process.env.JWT_SECRET, { expiresIn: '5m' });
  try {
    const unauthenticated = await fetch(url);
    assert.equal(unauthenticated.status, 401);

    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.success, true);
    assert.equal(body.data.subtests.length, 7);
    assert.ok(Array.isArray(body.data.recent_sessions));
    assert.equal(typeof body.data.summary.questions_attempted, 'number');
    assert.equal(typeof body.data.summary.categories_practiced, 'number');
    if (!hasCompletedSessions) {
      assert.equal(body.data.summary.questions_attempted, 0);
      assert.equal(body.data.summary.categories_practiced, 0);
      assert.deepEqual(body.data.recent_sessions, []);
    }

    console.log(`User Practice overview GET passed (student=${student.user_id}, empty history=${!hasCompletedSessions})`);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await sequelize.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
