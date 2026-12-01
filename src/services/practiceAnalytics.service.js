const { Op } = require('sequelize');
const { PracticeSession } = require('../models');
const subtests = require('../config/subtests');

const jakarta = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
});
const shift = (day, offset) => new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
const average = (sum, count) => count ? Math.round(10 * sum / count) / 10 : null;
const totals = () => ({ correct: 0, wrong: 0, duration_seconds: 0, sessions: 0, score_sum: 0, scored: 0 });
function add(target, row) {
  target.correct += row.correct_count;
  target.wrong += row.wrong_count;
  target.duration_seconds += row.duration_seconds;
  target.sessions++;
  if (row.accuracy != null) {
    target.score_sum += Number(row.accuracy);
    target.scored++;
  }
}
function summarize({ correct, wrong, duration_seconds, sessions, score_sum, scored }) {
  return {
    correct, wrong, duration_seconds, sessions,
    answered: correct + wrong,
    accuracy: average(100 * correct, correct + wrong),
    average_score: average(score_sum, scored),
  };
}

async function analytics(userId, range = '30d') {
  if (!['7d', '30d', 'all'].includes(range)) {
    throw Object.assign(new Error('Periode latihan tidak valid.'), { status: 400 });
  }
  const today = jakarta.format(new Date());
  const from = range === 'all' ? null : shift(today, range === '7d' ? -6 : -29);
  const completedAt = { [Op.lt]: new Date(shift(today, 1) + 'T00:00:00+07:00') };
  if (from) completedAt[Op.gte] = new Date(from + 'T00:00:00+07:00');
  const history = await PracticeSession.findAll({
    where: { user_id: userId, status: 'completed', completed_at: completedAt },
    attributes: ['session_id', 'subtest', 'question_count', 'correct_count', 'wrong_count', 'accuracy', 'duration_seconds', 'completed_at'],
    order: [['completed_at', 'DESC'], ['session_id', 'DESC']],
    raw: true,
  });

  const overall = totals();
  const bySubtest = new Map(subtests.map(({ code }) => [code, totals()]));
  const byDate = new Map();
  const activeDays = new Set();
  for (const session of history) {
    const day = jakarta.format(session.completed_at);
    if (session.correct_count + session.wrong_count > 0) activeDays.add(day);
    const bucket = range === 'all' ? day.slice(0, 7) + '-01' : day;
    if (!byDate.has(bucket)) byDate.set(bucket, totals());
    add(overall, session);
    add(byDate.get(bucket), session);
    const subject = bySubtest.get(session.subtest);
    if (subject) add(subject, session);
  }
  let cursor = activeDays.has(today) ? today : shift(today, -1);
  let streak = 0;
  while (activeDays.has(cursor)) {
    streak++;
    cursor = shift(cursor, -1);
  }
  return {
    summary: { ...summarize(overall), streak_days: streak },
    subtests: subtests.map(subject => ({ ...subject, ...summarize(bySubtest.get(subject.code)) })),
    trend: [...byDate].reverse().map(([day, counts]) => ({ day, ...summarize(counts) })),
    history,
  };
}

module.exports = { analytics };
