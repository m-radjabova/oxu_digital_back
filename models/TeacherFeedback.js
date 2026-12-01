const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  message: { type: String, required: true, trim: true, maxlength: 1000 },
}, { timestamps: true, toJSON: { transform(_doc, value) { value.id = String(value._id); delete value._id; delete value.__v; return value } } })
schema.index({ teacher: 1, createdAt: -1 })
module.exports = mongoose.model('TeacherFeedback', schema)
