const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true },
  subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true })
schema.index({ department: 1, subject: 1, teacher: 1 }, { unique: true })
module.exports = mongoose.model('NbAssignment', schema)
