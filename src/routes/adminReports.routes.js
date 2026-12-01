const router = require('express').Router();
const auth = require('../middlewares/auth.middleware');
const allowRoles = require('../middlewares/role.middleware');
const { sequelize } = require('../config/database');
const { TYPES, run } = require('../services/adminReports.service');
const { csv, xlsx } = require('../utils/reportFiles');
const { getSettingValue }=require('../services/settings.service');

router.use(auth, allowRoles(1));
const respondError = (res,error) => { if (!error.status) console.error('REPORT ERROR:',error); res.status(error.status || 500).json({ success:false, message:error.status ? error.message : 'Gagal memuat laporan.' }); };
router.get('/types', async (req,res) => {
  try {
    const types = await Promise.all(Object.entries(TYPES).map(async ([id,meta]) => {
      const { total } = await run(id, {}, { limit: 0 });
      return { id, ...meta, total };
    }));
    res.json({ success:true, data:types });
  } catch(error) { respondError(res,error); }
});
router.get('/recent', async (req,res) => {
  try {
    const [rows] = await sequelize.query('SELECT report_type, format, filters, total_rows, created_at FROM report_exports WHERE admin_id=$admin_id ORDER BY created_at DESC LIMIT 10', { bind:{ admin_id:req.user.user_id } });
    res.json({ success:true, data:rows });
  } catch(error) { respondError(res,error); }
});
router.get('/:type/preview', async (req,res) => {
  try {
    const { rows,total,columns,filters } = await run(req.params.type,req.query,{ limit:20 });
    res.json({ success:true, data:{ rows,total,columns,filters,available:TYPES[req.params.type].available !== false, notice:TYPES[req.params.type].available === false ? TYPES[req.params.type].description : null } });
  } catch(error) { respondError(res,error); }
});
router.get('/:type/export/:format', async (req,res) => {
  try {
    const { type,format } = req.params;
    if (!['csv','xlsx'].includes(format)) return res.status(400).json({ success:false,message:'Format tidak didukung.' });
    if (!Object.hasOwn(TYPES, type)) return res.status(404).json({ success:false,message:'Jenis laporan tidak dikenal.' });
    if (TYPES[type].available === false) return res.status(409).json({ success:false,message:'Data laporan ini belum tersedia.' });
    const rowLimit = await getSettingValue('export_row_limit', 10000);
    const limit = Math.min(rowLimit, format === 'xlsx' ? 20000 : 50000);
    const { rows, columns, filters } = await run(type, req.query, { limit: limit + 1, includeTotal: false });
    if (rows.length > limit) return res.status(413).json({ success: false, message: `Ekspor ${format.toUpperCase()} dibatasi ${limit.toLocaleString('id-ID')} baris. Persempit filter laporan.` });
    const body = format === 'csv' ? Buffer.from(csv(columns, rows), 'utf8') : xlsx(columns, rows, TYPES[type].label);
    await sequelize.query(`INSERT INTO report_exports (admin_id,report_type,format,filters,total_rows,created_at) VALUES ($admin_id,$type,$format,$filters::jsonb,$total,NOW())`, { bind:{ admin_id:req.user.user_id,type,format,filters:JSON.stringify(filters),total:rows.length } });
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const filename=`matriq-${type}-${day}.${format}`;
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Type',format==='csv'?'text/csv; charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
    res.setHeader('Content-Length',body.length);
    res.send(body);
  } catch(error) { respondError(res,error); }
});
module.exports=router;
