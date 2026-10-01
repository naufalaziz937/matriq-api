const router = require('express').Router();
const auth = require('../middlewares/auth.middleware');
const allowRoles = require('../middlewares/role.middleware');
const { Material, ContentCategory } = require('../models');
const SUBTESTS = require('../config/subtests');
const { matchingMaterialIds, attachRelations } = require('../services/materialRelations.service');
router.get('/categories', auth, allowRoles(1, 3), async (req, res) => {
  try {
    const codes = String(req.query.subtests || req.query.subtest || '').split(',').map(item => item.trim().toUpperCase()).filter(Boolean);
    if (!codes.length || codes.some(code => !SUBTESTS.some(item => item.code === code))) return res.status(400).json({ success: false, message: 'Subtes tidak valid.' });
    const data = await ContentCategory.findAll({ where: { subtest: codes }, attributes: ['id', 'subtest', 'name'], order: [['subtest', 'ASC'], ['id', 'ASC']] });
    return res.json({ success: true, data });
  } catch (error) { console.error('QUESTION CATEGORIES:', error); return res.status(500).json({ success: false, message: 'Gagal memuat kategori.' }); }
});
router.get('/', auth, allowRoles(1, 3), async (req, res) => {
  try {
    const code = String(req.query.subtest || '').toUpperCase();
    if (code && !SUBTESTS.some(item => item.code === code)) return res.status(400).json({ success: false, message: 'Subtes tidak valid.' });
    const categoryId = Number(req.query.category_id) || null;
    if (!code) return res.status(400).json({ success: false, message: 'Subtes wajib dipilih.' });
    const ids = await matchingMaterialIds(code, categoryId);
    const rows = ids.length ? await Material.findAll({ where: { status: 'active', id: ids }, attributes: ['id', 'title', 'subtest', 'category', 'category_id'], order: [['title', 'ASC']], limit: 300 }) : [];
    return res.json({ success: true, data: await attachRelations(rows) });
  } catch (error) { console.error('QUESTION MATERIALS:', error); return res.status(500).json({ success: false, message: 'Gagal memuat materi.' }); }
});
module.exports = router;
