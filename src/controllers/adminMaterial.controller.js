const { Op } = require('sequelize');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Material, User, ContentCategory } = require('../models');
const { findCategory } = require('../services/contentCategory.service');
const { sequelize } = require('../config/database');
const { validateRelations, syncRelations, attachRelations, matchingMaterialIds } = require('../services/materialRelations.service');

const storageDir = path.resolve(process.env.MATERIAL_UPLOAD_DIR || path.join(__dirname, '../../uploads/materials'));
const SUBTESTS = new Set(['PU', 'PPU', 'PBM', 'PK', 'LBI', 'LBE', 'PM']);
const FORMATS = {
  '.pdf': { mime: 'application/pdf', signature: 'pdf' },
  '.doc': { mime: 'application/msword', signature: 'ole' },
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', signature: 'zip' },
  '.ppt': { mime: 'application/vnd.ms-powerpoint', signature: 'ole' },
  '.pptx': { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', signature: 'zip' },
  '.xls': { mime: 'application/vnd.ms-excel', signature: 'ole' },
  '.xlsx': { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signature: 'zip' },
  '.txt': { mime: 'text/plain; charset=utf-8', signature: 'text' },
};
const creator = [{ model: User, as: 'created_by', attributes: ['user_id', 'nama'] }];
const invalid = (message) => ({ success: false, message });
function positiveId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}
function normalizeIds(values) {
  if (!Array.isArray(values) || !values.length || values.length > 500) return null;
  const ids = [...new Set(values.map(positiveId))];
  return ids.length === values.length && ids.every(Boolean) ? ids : null;
}
function present(model) {
  const item = typeof model.toJSON === 'function' ? model.toJSON() : { ...model };
  delete item.file_key;
  item.file_url = `/api/admin/materials/${item.id}/file`;
  return item;
}
async function presentRelated(model) { return present(await attachRelations(model)); }
function validateFields(input) {
  const title = String(input.title ?? '').trim();
  const description = String(input.description ?? '').trim();
  const subtest = String(input.subtest ?? '').trim().toUpperCase();
  const category = String(input.category ?? '').trim();
  const status = String(input.status ?? 'draft').trim().toLowerCase();
  if (title.length < 3 || title.length > 200) return { error: 'Judul harus berisi 3–200 karakter' };
  if (description.length > 10000) return { error: 'Deskripsi maksimal 10000 karakter' };
  if (!SUBTESTS.has(subtest)) return { error: 'Subtes tidak valid' };
  if (!category || category.length > 100) return { error: 'Kategori wajib diisi (maksimal 100 karakter)' };
  if (!['draft', 'active'].includes(status)) return { error: 'Status tidak valid' };
  return { value: { title, description: description || null, subtest, category, status } };
}
function validateFile(file) {
  if (!file?.buffer?.length) return { error: 'File materi wajib diunggah' };
  const originalName = path.basename(path.win32.basename(file.originalname || ''))
    .replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255);
  const extension = path.extname(originalName).toLowerCase();
  const format = FORMATS[extension];
  if (!format) return { error: 'Format file harus PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, atau TXT' };
  if (file.size > 20 * 1024 * 1024) return { error: 'Ukuran file maksimal 20 MB' };
  const buffer = file.buffer;
  const pdf = buffer.subarray(0, 5).toString() === '%PDF-';
  const zip = buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  const ole = buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  const text = !buffer.includes(0) && Buffer.from(buffer.toString('utf8'), 'utf8').equals(buffer);
  if (!({ pdf, zip, ole, text })[format.signature]) return { error: 'Isi file tidak sesuai dengan formatnya' };
  if (format.signature === 'zip') {
    const requiredEntry = { '.docx': 'word/document.xml', '.pptx': 'ppt/presentation.xml', '.xlsx': 'xl/workbook.xml' }[extension];
    if (!buffer.includes(Buffer.from('[Content_Types].xml')) || !buffer.includes(Buffer.from(requiredEntry))) {
      return { error: 'Struktur dokumen Office tidak valid' };
    }
  }
  return { value: { originalName, extension, mime: format.mime, size: file.size } };
}
async function saveFile(file, details) {
  await fs.mkdir(storageDir, { recursive: true });
  const key = `${randomUUID()}${details.extension}`;
  await fs.writeFile(path.join(storageDir, key), file.buffer, { flag: 'wx' });
  return { file_key: key, file_name: details.originalName, file_mime: details.mime, file_size: details.size };
}
async function removeFile(key) {
  if (!key) return;
  try { await fs.unlink(path.join(storageDir, path.basename(key))); }
  catch (error) { if (error.code !== 'ENOENT') console.error('REMOVE MATERIAL FILE ERROR:', error); }
}
async function categories(subtest) {
  return ContentCategory.findAll({ where: subtest ? { subtest } : {}, attributes: ['id', 'subtest', 'name'], order: [['subtest', 'ASC'], ['id', 'ASC']], raw: true });
}
async function attachCategory(value) {
  const category = await findCategory(value.subtest, value.category);
  if (!category) return 'Kategori tidak tersedia untuk subtes yang dipilih';
  value.category = category.name;
  value.category_id = category.id;
  return null;
}
async function materialFilterWhere(filters = {}) {
  const search = String(filters.search ?? '').trim().slice(0, 200);
  const subtest = String(filters.subtest ?? '').trim().toUpperCase();
  const category = String(filters.category ?? '').trim();
  const status = String(filters.status ?? '').trim().toLowerCase();
  if (subtest && !SUBTESTS.has(subtest)) return { error: 'Filter subtes tidak valid' };
  if (status && !['draft', 'active'].includes(status)) return { error: 'Filter status tidak valid' };
  const where = {};
  let relationIds = null;
  if (subtest) relationIds = await matchingMaterialIds(subtest, null);
  if (category) {
    const categoryId = positiveId(category);
    const categoryRow = await ContentCategory.findOne({ where: categoryId ? { id: categoryId, ...(subtest ? { subtest } : {}) } : { ...(subtest ? { subtest } : {}), name: category }, attributes: ['id', 'subtest'], raw: true });
    relationIds = categoryRow ? await matchingMaterialIds(categoryRow.subtest, categoryRow.id) : [];
  }
  if (relationIds) where.id = { [Op.in]: relationIds };
  if (status) where.status = status;
  if (search) where[Op.or] = [{ title: { [Op.iLike]: `%${search}%` } }, { description: { [Op.iLike]: `%${search}%` } }, { category: { [Op.iLike]: `%${search}%` } }];
  return { where, hasFilters: Boolean(search || subtest || category || status) };
}

async function getMaterials(req, res) {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));
    const subtest = String(req.query.subtest ?? '').toUpperCase();
    const filter = await materialFilterWhere(req.query);
    if (filter.error) return res.status(400).json(invalid(filter.error));
    const where = filter.where;
    const [{ count, rows }, categoryList] = await Promise.all([
      Material.findAndCountAll({ where, include: creator, order: [['created_at', 'DESC'], ['id', 'DESC']], limit, offset: (page - 1) * limit }),
      categories(subtest),
    ]);
    const relatedRows = await attachRelations(rows);
    return res.json({ success: true, data: relatedRows.map(present), categories: categoryList, pagination: { page, limit, total: count, total_pages: Math.ceil(count / limit) } });
  } catch (error) {
    console.error('GET MATERIALS ERROR:', error);
    return res.status(500).json(invalid('Gagal memuat materi'));
  }
}
async function getSummary(req, res) {
  try {
    const [total, active, draft] = await Promise.all([Material.count(), Material.count({ where: { status: 'active' } }), Material.count({ where: { status: 'draft' } })]);
    return res.json({ success: true, data: { total, active, draft } });
  } catch (error) {
    console.error('GET MATERIAL SUMMARY ERROR:', error);
    return res.status(500).json(invalid('Gagal memuat ringkasan materi'));
  }
}
async function getMaterialById(req, res) {
  const id = positiveId(req.params.id);
  if (!id) return res.status(400).json(invalid('ID materi tidak valid'));
  try {
    const material = await Material.findByPk(id, { include: creator });
    if (!material) return res.status(404).json(invalid('Materi tidak ditemukan'));
    return res.json({ success: true, data: await presentRelated(material) });
  } catch (error) {
    console.error('GET MATERIAL ERROR:', error);
    return res.status(500).json(invalid('Gagal memuat detail materi'));
  }
}
async function getFile(req, res) {
  const id = positiveId(req.params.id);
  if (!id) return res.status(400).json(invalid('ID materi tidak valid'));
  try {
    const material = await Material.findByPk(id);
    if (!material) return res.status(404).json(invalid('Materi tidak ditemukan'));
    const filePath = path.join(storageDir, path.basename(material.file_key));
    await fs.access(filePath);
    const disposition = material.file_mime === 'application/pdf' ? 'inline' : 'attachment';
    const fallbackName = material.file_name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', material.file_mime);
    res.setHeader('Content-Length', material.file_size);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${disposition}; filename="${fallbackName}"; filename*=UTF-8''${encodeURIComponent(material.file_name)}`);
    return res.sendFile(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') return res.status(404).json(invalid('File materi tidak ditemukan'));
    console.error('GET MATERIAL FILE ERROR:', error);
    return res.status(500).json(invalid('Gagal membuka file materi'));
  }
}
async function createMaterial(req, res) {
  const relations = await validateRelations(req.body?.subtests, req.body?.category_ids);
  if (relations.error) return res.status(400).json(invalid(relations.error));
  const primaryCategory = relations.value.categories[0];
  const fields = validateFields({ ...(req.body ?? {}), subtest: relations.value.subtests[0], category: primaryCategory.name });
  if (fields.error) return res.status(400).json(invalid(fields.error));
  fields.value.category_id = primaryCategory.id;
  const file = validateFile(req.file);
  if (file.error) return res.status(400).json(invalid(file.error));
  let savedFile;
  try {
    savedFile = await saveFile(req.file, file.value);
    const material = await sequelize.transaction(async (transaction) => {
      const created = await Material.create({ ...fields.value, ...savedFile, created_by_id: req.user.user_id }, { transaction });
      await syncRelations(created.id, relations.value, transaction);
      return created;
    });
    const saved = await Material.findByPk(material.id, { include: creator });
    return res.status(201).json({ success: true, message: 'Materi berhasil dibuat', data: await presentRelated(saved) });
  } catch (error) {
    await removeFile(savedFile?.file_key);
    console.error('CREATE MATERIAL ERROR:', error);
    return res.status(500).json(invalid('Gagal membuat materi'));
  }
}
async function updateMaterial(req, res) {
  const id = positiveId(req.params.id);
  if (!id) return res.status(400).json(invalid('ID materi tidak valid'));
  let savedFile;
  try {
    const material = await Material.findByPk(id);
    if (!material) return res.status(404).json(invalid('Materi tidak ditemukan'));
    const relations = await validateRelations(req.body?.subtests, req.body?.category_ids);
    if (relations.error) return res.status(400).json(invalid(relations.error));
    const primaryCategory = relations.value.categories[0];
    const fields = validateFields({ ...material.toJSON(), ...(req.body ?? {}), subtest: relations.value.subtests[0], category: primaryCategory.name });
    if (fields.error) return res.status(400).json(invalid(fields.error));
    fields.value.category_id = primaryCategory.id;
    if (req.file) {
      const file = validateFile(req.file);
      if (file.error) return res.status(400).json(invalid(file.error));
      savedFile = await saveFile(req.file, file.value);
    }
    const previousKey = material.file_key;
    await sequelize.transaction(async (transaction) => {
      await material.update({ ...fields.value, ...(savedFile ?? {}) }, { transaction });
      await syncRelations(material.id, relations.value, transaction);
    });
    if (savedFile) await removeFile(previousKey);
    const updated = await Material.findByPk(id, { include: creator });
    return res.json({ success: true, message: 'Materi berhasil diperbarui', data: await presentRelated(updated) });
  } catch (error) {
    await removeFile(savedFile?.file_key);
    console.error('UPDATE MATERIAL ERROR:', error);
    return res.status(500).json(invalid('Gagal memperbarui materi'));
  }
}
async function deleteMaterial(req, res) {
  const id = positiveId(req.params.id);
  if (!id) return res.status(400).json(invalid('ID materi tidak valid'));
  try {
    const material = await Material.findByPk(id);
    if (!material) return res.status(404).json(invalid('Materi tidak ditemukan'));
    const [dependencies] = await sequelize.query(`SELECT
      (SELECT COUNT(*) FROM questions WHERE material_id=:id)::int AS questions,
      (SELECT COUNT(*) FROM practice_sessions WHERE material_id=:id)::int AS sessions,
      (SELECT COUNT(*) FROM user_material_progress WHERE material_id=:id)::int AS progress,
      (SELECT COUNT(*) FROM study_plans WHERE material_id=:id)::int AS plans`, { replacements: { id }, type: require('sequelize').QueryTypes.SELECT });
    const used = Number(dependencies.questions) + Number(dependencies.sessions) + Number(dependencies.progress) + Number(dependencies.plans);
    if (used) return res.status(409).json({ success: false, message: 'Materi tidak dapat dihapus karena masih digunakan.', data: dependencies });
    const key = material.file_key;
    await sequelize.transaction(transaction => material.destroy({ transaction }));
    await removeFile(key);
    return res.json({ success: true, message: 'Materi berhasil dihapus' });
  } catch (error) {
    console.error('DELETE MATERIAL ERROR:', error);
    return res.status(500).json(invalid('Gagal menghapus materi'));
  }
}

async function bulkDeleteMaterials(req, res) {
  const selection = String(req.body?.selection || '');
  let where;
  if (selection === 'ids') {
    const ids = normalizeIds(req.body?.ids);
    if (!ids) return res.status(400).json(invalid('Pilih minimal satu dan maksimal 500 ID materi yang valid.'));
    where = { id: { [Op.in]: ids } };
  } else if (selection === 'filter') {
    const filter = await materialFilterWhere(req.body?.filters);
    if (filter.error) return res.status(400).json(invalid(filter.error));
    if (!filter.hasFilters) return res.status(400).json(invalid('Bulk delete berdasarkan filter memerlukan minimal satu filter aktif.'));
    where = filter.where;
  } else if (selection === 'all') {
    if (req.body?.confirmation !== 'HAPUS') return res.status(400).json(invalid('Konfirmasi HAPUS diperlukan untuk menghapus seluruh Materi.'));
    where = {};
  } else return res.status(400).json(invalid('Cakupan bulk delete tidak valid.'));

  try {
    const candidates = await Material.findAll({ where, attributes: ['id', 'file_key'], raw: true });
    const ids = candidates.map(item => Number(item.id));
    if (!ids.length) return res.status(404).json(invalid('Tidak ada materi yang sesuai dengan cakupan pilihan.'));
    const [dependencies] = await sequelize.query(`SELECT
      COUNT(DISTINCT q.material_id)::int AS question_materials,
      COUNT(DISTINCT ps.material_id)::int AS session_materials,
      COUNT(DISTINCT ump.material_id)::int AS progress_materials,
      COUNT(DISTINCT sp.material_id)::int AS plan_materials,
      COUNT(DISTINCT selected.id) FILTER (WHERE q.material_id IS NOT NULL OR ps.material_id IS NOT NULL OR ump.material_id IS NOT NULL OR sp.material_id IS NOT NULL)::int AS blocked_materials
      FROM (SELECT UNNEST(ARRAY[:ids]::int[]) AS id) selected
      LEFT JOIN questions q ON q.material_id=selected.id
      LEFT JOIN practice_sessions ps ON ps.material_id=selected.id
      LEFT JOIN user_material_progress ump ON ump.material_id=selected.id
      LEFT JOIN study_plans sp ON sp.material_id=selected.id`, { replacements: { ids }, type: require('sequelize').QueryTypes.SELECT });
    const blocked = Number(dependencies.blocked_materials);
    if (blocked) return res.status(409).json({ success: false, message: `${blocked} materi tidak dapat dihapus karena masih digunakan. Tidak ada materi yang dihapus.`, data: dependencies });
    const deleted = await sequelize.transaction(transaction => Material.destroy({ where: { id: { [Op.in]: ids } }, transaction }));
    await Promise.all(candidates.map(item => removeFile(item.file_key)));
    return res.json({ success: true, message: `${deleted} materi berhasil dihapus.`, data: { deleted } });
  } catch (error) {
    console.error('BULK DELETE MATERIALS ERROR:', error);
    return res.status(500).json(invalid('Gagal menghapus materi.'));
  }
}

module.exports = { getMaterials, getSummary, getMaterialById, getFile, createMaterial, updateMaterial, deleteMaterial, bulkDeleteMaterials, validateFields, validateFile, saveFile, removeFile, attachCategory, storageDir };
