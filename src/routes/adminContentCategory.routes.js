const router = require('express').Router();
const auth = require('../middlewares/auth.middleware');
const allowRoles = require('../middlewares/role.middleware');
const controller = require('../controllers/adminContentCategory.controller');

router.use(auth, allowRoles(1));
router.get('/', controller.list);
router.post('/', controller.create);
router.put('/:id', controller.update);
router.post('/:id/archive', controller.archive);
router.delete('/:id', controller.remove);

module.exports = router;
