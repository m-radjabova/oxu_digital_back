const mongoose = require('mongoose')

const schema = new mongoose.Schema({
  entityType: { type: String, enum: ['lesson', 'penalty', 'bonus', 'salary', 'calendar'], required: true },
  entityId: { type: mongoose.Schema.Types.ObjectId, required: true },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  action: { type: String, required: true, trim: true, maxlength: 50 },
  changes: { type: mongoose.Schema.Types.Mixed, default: [] },
  note: { type: String, trim: true, maxlength: 1000, default: '' },
}, { timestamps: true })

schema.index({ entityType: 1, entityId: 1, createdAt: -1 })
schema.index({ actor: 1, createdAt: -1 })

module.exports = mongoose.model('ChangeHistory', schema)
