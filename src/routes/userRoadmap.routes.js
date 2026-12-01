const router = require('express').Router();
const auth = require('../middlewares/auth.middleware');
const allowRoles = require('../middlewares/role.middleware');
const { getUserRoadmap } = require('../controllers/userRoadmap.controller');

router.get('/roadmap', auth, allowRoles(2), require('../middlewares/featureEnabled.middleware')('roadmap_enabled'), getUserRoadmap);
module.exports = router;
