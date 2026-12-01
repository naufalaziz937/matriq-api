const router = require('express').Router();
const auth = require('../middlewares/auth.middleware');
const allowRoles = require('../middlewares/role.middleware');
const SUBTESTS = require('../config/subtests');
const { sequelize } = require('../config/database');
router.get('/categories', auth, allowRoles(1, 3), async (req, res) => {
  try {
    const codes = String(req.query.subtests || req.query.subtest || '').split(',').map(item => item.trim().toUpperCase()).filter(Boolean);
    if (!codes.length || codes.some(code => !SUBTESTS.some(item => item.code === code))) return res.status(400).json({ success: false, message: 'Subtes tidak valid.' });
    const data = await sequelize.query(`SELECT c.id,c.subtest,c.name,COUNT(q.id)::int AS question_count FROM content_categories c LEFT JOIN questions q ON q.category_id=c.id WHERE c.subtest IN (:codes) AND c.archived_at IS NULL GROUP BY c.id ORDER BY c.subtest,c.name`, { replacements:{codes}, type:require('sequelize').QueryTypes.SELECT });
    return res.json({ success: true, data });
  } catch (error) { console.error('QUESTION CATEGORIES:', error); return res.status(500).json({ success: false, message: 'Gagal memuat kategori.' }); }
});
module.exports = router;
