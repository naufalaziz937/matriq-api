const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

const ContentCategory = sequelize.define('ContentCategory', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  subtest: { type: DataTypes.STRING(3), allowNull: false },
  name: { type: DataTypes.STRING(100), allowNull: false },
  archived_at: { type: DataTypes.DATE, allowNull: true },
}, {
  tableName: 'content_categories',
  timestamps: false,
  indexes: [{ unique: true, fields: ['subtest', 'name'] }],
});

module.exports = ContentCategory;
