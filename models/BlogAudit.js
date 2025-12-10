// backend/models/BlogAudit.js
const mongoose = require('mongoose');

const BlogAuditSchema = new mongoose.Schema({
  blog: { type: mongoose.Schema.Types.ObjectId, ref: 'Blog', required: true },
  action: { type: String, enum: ['created','submitted','approved','rejected','updated'], required: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, default: null },
  timestamp: { type: Date, default: Date.now }
});

module.exports = mongoose.model('BlogAudit', BlogAuditSchema);
