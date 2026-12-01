const jwt = require('jsonwebtoken');
const { getMaintenanceSettings } = require('../services/settings.service');

const wib = value => value ? Date.parse(value + ':00+07:00') : NaN;
const scheduleActive = (starts, ends, now = Date.now()) =>
  (!starts || now >= wib(starts)) && (!ends || now < wib(ends));
const targets = (audience, role) => audience === 'Admin' ? role === 1 :
  audience === 'Siswa' ? role === 2 : audience === 'Tutor' ? role === 3 : [2, 3].includes(role);

function requestRole(req) {
  try {
    const match = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
    const claims = match ? jwt.verify(match[1], process.env.JWT_SECRET) : null;
    return claims?.user_id ? Number(claims.role) : null;
  } catch { return null; }
}

async function middleware(req, res, next) {
  if (req.path === '/auth/login' || req.path === '/settings/public') return next();
  try {
    const role = requestRole(req);
    if (role === 1) return next();
    const system = await getMaintenanceSettings();
    const start = system.maintenance_schedule === 'Terjadwal' ? system.maintenance_start : '';
    if (!system.maintenance_mode || !scheduleActive(start, system.maintenance_end)) return next();
    if (role && !targets(system.maintenance_audience, role)) return next();
    if (!role && system.maintenance_audience === 'Tutor') return next();
    if (req.path === '/auth/me') return next();
    // The practice controllers still authenticate and verify ownership of an existing session.
    if (/^\/user\/practice\/session\/[^/]+(?:\/(?:answer|complete|result))?\/?$/.test(req.path)) return next();
    const seconds = Math.ceil((wib(system.maintenance_end) - Date.now()) / 1000);
    if (seconds > 0) res.setHeader('Retry-After', String(seconds));
    return res.status(503).json({ success:false, code:'MAINTENANCE_MODE', message:system.maintenance_message });
  } catch (error) { return next(error); }
}

module.exports = middleware;
module.exports.scheduleActive = scheduleActive;
module.exports.targets = targets;
module.exports.requestRole = requestRole;
