const mongoose = require('mongoose')
const schema = new mongoose.Schema({
  lesson: { type: mongoose.Schema.Types.ObjectId, ref: 'Lesson', required: true, unique: true },
  teacher: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['open', 'offsite', 'binary'], required: true },
  documentName: { type: String, required: true, trim: true, maxlength: 160 },
  topic: { type: String, required: true, trim: true, maxlength: 500 },
  location: { type: String, required: true, trim: true, maxlength: 300 },
  studentCount: { type: Number, required: true, min: 0, max: 5000 },
  onCampus: { type: Boolean, required: true },
  notes: { type: String, trim: true, maxlength: 2000, default: '' },
  subject: String, department: String, faculty: String, groups: [String], lessonType: String,
  date: String, period: Number, startsAt: Date,
  status: { type: String, enum: ['pending', 'permitted', 'report_review', 'approved', 'rejected'], default: 'pending' },
  reportReviewedAt: { type: Date, default: null },
  decisionNote: { type: String, default: '', maxlength: 1000 },
  socialLinks: { instagram: { type: String, default: '' }, youtube: { type: String, default: '' }, updatedAt: Date },
  report: { documentName: String, studentCount: Number, videoUrl: String, pdf: { type: Buffer, select: false }, submittedAt: Date },
}, { timestamps: true })
module.exports = mongoose.model('OpenLesson', schema)
