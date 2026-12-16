const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  month: { type: String, required: true, match: /^(19|20)\d{2}-(0[1-9]|1[0-2])$/ },
  percent: { type: Number, min: 1, max: 50, validate: Number.isInteger, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 300 },
  note: { type: String, trim: true, maxlength: 1000, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  voidedAt: { type: Date, default: null },
  voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  voidReason: { type: String, trim: true, maxlength: 1000, default: '' },
}, { timestamps: true })
schema.index({ teacher: 1, month: 1, voidedAt: 1, createdAt: -1 })
module.exports = mongoose.model('TeacherPenalty', schema)
