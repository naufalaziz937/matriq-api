const { getSetting } = require('../services/settings.service');
module.exports = key => async (req,res,next) => {
  try {
    if ((await getSetting(key))?.value !== false) return next();
    return res.status(403).json({success:false,code:'FEATURE_DISABLED',message:'Fitur sedang dinonaktifkan.'});
  } catch (error) { return next(error); }
};
