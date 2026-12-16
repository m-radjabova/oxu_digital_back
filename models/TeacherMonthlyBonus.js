const mongoose = require('mongoose')

const schema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  month: { type: String, required: true, match: /^(19|20)\d{2}-(0[1-9]|1[0-2])$/ },
  responsibility: { type: Number, enum: [0, 5, 10], required: true, default: 0 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
schema.index({ teacher: 1, month: 1 }, { unique: true })
module.exports = mongoose.model('TeacherMonthlyBonus', schema)
