const router = require('express').Router();
const { getAllSettings } = require('../services/settings.service');
const { scheduleActive, targets, requestRole } = require('../middlewares/maintenance.middleware');
const registry = require('../config/settings.registry');

router.get('/public', async (req, res) => {
  try {
    const current = await getAllSettings();
    const role = requestRole(req);
    const { system } = current;
    const publicSettings = {};
    for (const [key,spec] of Object.entries(registry)) {
      if (spec.public) (publicSettings[spec.category] ||= {})[key] = current[spec.category][key];
    }
    const start = system.maintenance_schedule === 'Terjadwal' ? system.maintenance_start : '';
    publicSettings.system.maintenance_mode = Boolean(system.maintenance_mode && scheduleActive(start, system.maintenance_end) && (role ? targets(system.maintenance_audience,role) : system.maintenance_audience !== 'Tutor'));
    publicSettings.system.maintenance_pending = Boolean(system.maintenance_mode && start &&
      Date.parse(start + ':00+07:00') > Date.now() && targets(system.maintenance_audience,role));
    // A disabled, unstarted, expired, or differently targeted announcement stays private.
    const active = system.announcement_items.filter(item => item.enabled && targets(item.audience,role) &&
      scheduleActive(item.start,item.end)).sort((a,b) => b.priority - a.priority);
    if (active.length || (system.announcement_enabled && targets(system.announcement_audience,role) &&
      scheduleActive(system.announcement_start, system.announcement_end))) {
      const keys = ['title','message','kind','placement','cta','url','dismiss'];
      publicSettings.announcements = active.length ? active.map(item => ({
        id:item.id, ...Object.fromEntries(keys.map(key => [key,item[key]])),
      })) : [Object.fromEntries(keys.map(key => [key,system['announcement_' + key]]))];
    }
    res.setHeader('Cache-Control','private, no-store');
    res.json({ success:true, data:publicSettings });
  } catch (error) {
    console.error('PUBLIC SETTINGS:',error);
    res.status(500).json({ success:false,message:'Gagal memuat pengaturan publik.' });
  }
});
module.exports = router;
