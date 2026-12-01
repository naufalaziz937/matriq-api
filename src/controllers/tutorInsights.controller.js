const { sequelize } = require('../config/database');
const { QueryTypes } = require('sequelize');
const query = (sql, userId) => sequelize.query(sql, { bind: { userId }, type: QueryTypes.SELECT });
const handle = fn => async (req, res) => {
  try { res.json({ success: true, data: await fn(req.user.user_id) }); }
  catch (error) { console.error('TUTOR INSIGHTS:', error); res.status(500).json({ success: false, message: 'Gagal memuat data Tutor.' }); }
};

const dashboard = handle(async userId => {
  const [summaryRows, recentContent, recentModeration, contributionTrend] = await Promise.all([
    query(`SELECT COUNT(*)::int total_questions,
      COUNT(*) FILTER (WHERE status='review')::int pending_review,
      COUNT(*) FILTER (WHERE status='active')::int active_content,
      COUNT(*) FILTER (WHERE status='rejected')::int rejected_content,
      COUNT(*) FILTER (WHERE status='draft')::int draft_content
      FROM questions WHERE created_by_id=$userId`, userId),
    query(`SELECT id,'Soal' AS type,LEFT(question,140) AS title,status::text,created_at
      FROM questions WHERE created_by_id=$userId ORDER BY created_at DESC,id DESC LIMIT 8`, userId),
    query(`SELECT id,'Soal' AS type,LEFT(question,140) AS title,status::text,rejection_reason,reviewed_at
      FROM questions WHERE created_by_id=$userId AND reviewed_at IS NOT NULL ORDER BY reviewed_at DESC,id DESC LIMIT 5`, userId),
    query(`SELECT date_trunc('week',created_at)::date AS week,COUNT(*)::int questions
      FROM questions WHERE created_by_id=$userId AND created_at>=NOW()-INTERVAL '12 weeks'
      GROUP BY 1 ORDER BY 1`, userId),
  ]);
  return { summary: summaryRows[0], recent_content: recentContent, recent_moderation: recentModeration, contribution_trend: contributionTrend };
});

const analytics = handle(async userId => {
  const [counts, topSubtests] = await Promise.all([
    query(`SELECT COUNT(*)::int total_questions,
      COUNT(*) FILTER (WHERE status='active')::int approved_questions,
      COUNT(*) FILTER (WHERE status='review')::int pending_questions,
      COUNT(*) FILTER (WHERE status='rejected')::int rejected_questions
      FROM questions WHERE created_by_id=$userId`, userId),
    query(`SELECT subtest::text,COUNT(*)::int total FROM questions
      WHERE created_by_id=$userId GROUP BY subtest ORDER BY total DESC,subtest LIMIT 7`, userId),
  ]);
  return { ...counts[0], top_subtests: topSubtests, total_attempts: null, average_accuracy: null, notice: 'Data pengerjaan soal siswa belum tersedia.' };
});

const studentInsights = handle(async () => ({ average_accuracy: null, hardest_subtests: [], hardest_categories: [], question_attempt_count: null, trend: [], available: false, notice: 'Data pengerjaan soal siswa belum tersedia. Insights hanya akan menampilkan agregat saat data tersebut tercatat.' }));
const moderation = handle(async userId => query(`SELECT id,'Soal' AS type,LEFT(question,180) AS title,status::text,rejection_reason,submitted_at,reviewed_at,created_at
  FROM questions WHERE created_by_id=$userId ORDER BY COALESCE(reviewed_at,submitted_at,created_at) DESC,id DESC LIMIT 100`, userId));

module.exports = { dashboard, analytics, studentInsights, moderation };
