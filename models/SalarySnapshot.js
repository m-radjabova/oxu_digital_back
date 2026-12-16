const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  month: { type: String, required: true, match: /^(19|20)\d{2}-(0[1-9]|1[0-2])$/ },
  capturedAt: { type: Date, required: true },
  sources: { type: mongoose.Schema.Types.Mixed, default: {} },
  teacherView: { type: mongoose.Schema.Types.Mixed, required: true },
  scientificView: { type: mongoose.Schema.Types.Mixed, required: true },
}, { timestamps: true, minimize: false })
schema.index({ teacher: 1, month: 1 }, { unique: true })
schema.index({ month: 1, teacher: 1 })
module.exports = mongoose.model('SalarySnapshot', schema)
