const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  subject: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  topicRef: { type: mongoose.Schema.Types.ObjectId, ref: 'NbTopic', default: null, index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  topic: { type: String, required: true, trim: true, maxlength: 300 },
  lessonType: { type: String, required: true, enum: ['lecture', 'practice', 'lab'] },
  topicCode: { type: String, trim: true, maxlength: 60, default: '' },
  pdf: { type: Buffer, required: true, select: false },
}, { timestamps: true })
module.exports = mongoose.model('NbResource', schema)
