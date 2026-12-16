const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  group: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true },
  groupName: { type: String, required: true },
  studentCount: { type: Number, required: true, min: 0 },
  topic: { type: String, required: true, maxlength: 500 },
  date: { type: String, required: true }, time: { type: String, required: true },
  location: { type: String, required: true, maxlength: 300 },
  status: { type: String, enum: ['pending', 'permitted', 'report_review', 'approved', 'rejected'], default: 'pending' },
  decisionNote: { type: String, default: '', maxlength: 1000 },
  report: { present: Number, note: String, telegramUrl: String, submittedAt: Date },
  reportReviewedAt: Date,
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true })
schema.index({ teacher: 1, status: 1, reportReviewedAt: 1 })
module.exports = mongoose.model('MentorshipSession', schema)
