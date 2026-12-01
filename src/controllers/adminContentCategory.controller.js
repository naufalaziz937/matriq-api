const service = require('../services/adminContentCategory.service');

const fail = (res, error, message) => {
  if (error.name === 'SequelizeUniqueConstraintError' || error.original?.code === '23505') {
    return res.status(409).json({ success: false, message: 'Kategori dengan nama tersebut sudah ada pada subtes ini.' });
  }
  console.error('ADMIN CONTENT CATEGORIES:', error);
  return res.status(500).json({ success: false, message });
};

async function list(req, res) {
  const subtest = String(req.query.subtest || '').trim().toUpperCase();
  if (subtest && !service.validSubtest(subtest)) return res.status(400).json({ success: false, message: 'Subtes tidak valid.' });
  try { return res.json({ success: true, data: await service.list({ subtest }) }); }
  catch (error) { return fail(res, error, 'Gagal memuat kategori.'); }
}

async function create(req, res) {
  const subtest = String(req.body?.subtest || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  if (!service.validSubtest(subtest) || !name || name.length > 100) return res.status(400).json({ success: false, message: 'Subtes atau nama kategori tidak valid.' });
  try { return res.status(201).json({ success: true, data: await service.create({ subtest, name }) }); }
  catch (error) { return fail(res, error, 'Gagal membuat kategori.'); }
}

async function update(req, res) {
  const id = service.idValue(req.params.id);
  const name = String(req.body?.name || '').trim();
  if (!id || !name || name.length > 100) return res.status(400).json({ success: false, message: 'ID atau nama kategori tidak valid.' });
  try {
    const row = await service.update(id, name);
    return row ? res.json({ success: true, data: row }) : res.status(404).json({ success: false, message: 'Kategori tidak ditemukan.' });
  } catch (error) { return fail(res, error, 'Gagal mengubah kategori.'); }
}

async function archive(req, res) {
  const id = service.idValue(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: 'ID kategori tidak valid.' });
  try {
    const row = await service.archive(id);
    return row ? res.json({ success: true, data: row }) : res.status(404).json({ success: false, message: 'Kategori tidak ditemukan.' });
  } catch (error) { return fail(res, error, 'Gagal mengarsipkan kategori.'); }
}

async function remove(req, res) {
  const id = service.idValue(req.params.id);
  if (!id) return res.status(400).json({ success: false, message: 'ID kategori tidak valid.' });
  try {
    const result = await service.remove(id);
    if (result.missing) return res.status(404).json({ success: false, message: 'Kategori tidak ditemukan.' });
    if (result.inUse) return res.status(409).json({ success: false, message: 'Kategori masih digunakan. Arsipkan agar data tetap utuh.' });
    return res.json({ success: true, message: 'Kategori dihapus.' });
  } catch (error) { return fail(res, error, 'Gagal menghapus kategori.'); }
}

module.exports = { list, create, update, archive, remove };
