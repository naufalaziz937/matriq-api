const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');
module.exports = sequelize.define('MaterialSubtest', {
  material_id: { type: DataTypes.INTEGER, primaryKey: true },
  subtest: { type: DataTypes.STRING(3), primaryKey: true },
}, { tableName: 'material_subtests', timestamps: false });
