const mongoose = require('mongoose')

const schema = new mongoose.Schema({
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true },
  subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, required: true, trim: true, maxlength: 300 },
  lessonType: { type: String, required: true, enum: ['lecture', 'practice', 'lab'] },
  code: { type: String, required: true, unique: true },
  slot: { type: Number, required: true, min: 1 },
}, { timestamps: true })
schema.index({ department: 1, subject: 1, lessonType: 1, slot: 1 }, { unique: true })
module.exports = mongoose.model('NbTopic', schema)
