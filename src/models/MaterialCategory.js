const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');
module.exports = sequelize.define('MaterialCategory', {
  material_id: { type: DataTypes.INTEGER, primaryKey: true },
  category_id: { type: DataTypes.INTEGER, primaryKey: true },
}, { tableName: 'material_categories', timestamps: false });
