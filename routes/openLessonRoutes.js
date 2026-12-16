const express = require('express')
const { downloadFilename } = require('../utils/downloadFilename')
const mongoose = require('mongoose')
const { PDFDocument } = require('pdf-lib')
const Lesson = require('../models/Lesson')
const OpenLesson = require('../models/OpenLesson')
const Attendance = require('../models/Attendance')
const Notification = require('../models/Notification')
const { notifyOpenLessonDecision } = require('../services/telegramNotification')
const User = require('../models/User')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const { addDays, getTodayDateKey } = require('../utils/week')
const { attendanceWindow } = require('../utils/attendanceWindow')
const { emitRealtime } = require('../utils/realtimeEvents')
const router = express.Router()
router.use(requireAuth)
const teacher = allowRoles('teacher', 'department_head')
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= max
router.get('/', asyncHandler(async (req, res) => {
  if (!['teacher', 'department_head', 'scientific_department'].includes(req.user.role)) return res.sendStatus(403)
  const filter = req.user.role === 'scientific_department' ? {} : { teacher: req.user._id }
  const rows = await OpenLesson.find(filter).populate('teacher', 'name').sort({ createdAt: -1 }).lean()
  res.json(rows.map(({ _id, ...row }) => ({ ...row, id: String(_id) })))
}))
const lessonDetails = query => query.populate({ path: 'subject', select: 'name direction', populate: { path: 'direction', populate: { path: 'department', populate: { path: 'faculty' } } } }).populate({ path: 'groups', select: 'name direction', populate: { path: 'direction', populate: { path: 'department', populate: { path: 'faculty' } } } })
function lessonDepartments(lesson) {
  const subjectDepartment = lesson.subject?.direction?.department
  const departments = subjectDepartment ? [subjectDepartment] : lesson.groups.map(group => group.direction?.department).filter(Boolean)
  const unique = [...new Map(departments.map(department => [String(department._id), department])).values()]
  return { department: unique.map(item => item.name).join(', '), faculty: [...new Set(unique.map(item => item.faculty?.name).filter(Boolean))].join(', '), departmentSource: subjectDepartment ? 'subject' : 'groups' }
}
router.get('/lesson/:lessonId/students', teacher, asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.lessonId)) return res.status(400).json({ message: 'Dars identifikatori noto‘g‘ri.' })
  const lesson = await lessonDetails(Lesson.findOne({ _id: req.params.lessonId, teacher: req.user._id, status: { $ne: 'cancelled' } }))
  if (!lesson) return res.status(404).json({ message: 'Dars topilmadi.' })
  const counts = await User.aggregate([
    { $match: { role: 'student', isActive: true, group: { $in: lesson.groups.map(group => group._id) } } },
    { $group: { _id: '$group', count: { $sum: 1 } } },
  ])
  const countByGroup = new Map(counts.map(row => [String(row._id), row.count]))
  const groups = lesson.groups.map(group => ({ name: group.name, studentCount: countByGroup.get(String(group._id)) || 0 }))
  res.json({ studentCount: groups.reduce((total, group) => total + group.studentCount, 0), groups, ...lessonDepartments(lesson) })
}))
router.post('/', teacher, asyncHandler(async (req, res) => {
  const { lessonId, kind, documentName, topic, location, onCampus, notes = '' } = req.body
  if (!mongoose.isValidObjectId(lessonId) || !['open', 'offsite', 'binary'].includes(kind) || !text(documentName, 160) || !text(topic, 500) || !text(location, 300) || typeof onCampus !== 'boolean' || typeof notes !== 'string' || notes.length > 2000) return res.status(400).json({ message: 'Barcha maydonlarni to‘g‘ri to‘ldiring.' })
  const lesson = await lessonDetails(Lesson.findOne({ _id: lessonId, teacher: req.user._id, status: { $ne: 'cancelled' } }))
  if (!lesson) return res.status(404).json({ message: 'Dars topilmadi.' })
  const date = addDays(lesson.weekStart, lesson.dayOfWeek - 1)
  const window = attendanceWindow(date, lesson.period)
  if (!window || date < addDays(getTodayDateKey(), 2)) return res.status(400).json({ message: 'E’lon bugundan kamida ikki kun keyin o‘tkaziladigan dars uchun beriladi.' })
  const studentCount = await User.countDocuments({ role: 'student', isActive: true, group: { $in: lesson.groups.map(group => group._id) } })
  const { department, faculty } = lessonDepartments(lesson)
  try {
    const item = await OpenLesson.create({ lesson: lesson._id, teacher: req.user._id, kind, documentName, topic, location, studentCount, onCampus, notes, subject: lesson.subject.name, department, faculty, groups: lesson.groups.map(g => g.name), lessonType: lesson.type, date, period: lesson.period, startsAt: window.startsAt })
    res.status(201).json({ id: item.id })
  } catch (error) { if (error.code === 11000) return res.status(409).json({ message: 'Bu dars uchun e’lon mavjud.' }); throw error }
}))
router.use('/:id', (req, res, next) => mongoose.isValidObjectId(req.params.id) ? next() : res.status(400).json({ message: 'Identifikator noto‘g‘ri.' }))
router.get('/:id/attendance', teacher, asyncHandler(async (req, res) => {
  const item = await OpenLesson.findOne({ _id: req.params.id, teacher: req.user._id }).select('lesson date status')
  if (!item) return res.status(404).json({ message: 'E’lon topilmadi.' })
  const attendance = await Attendance.findOne({ lesson: item.lesson, date: item.date }).select('entries takenAt').lean()
  if (!attendance) return res.json({ recorded: false })
  res.json({ recorded: true, present: attendance.entries.filter(entry => entry.status === 'present').length, absent: attendance.entries.filter(entry => entry.status === 'absent').length, takenAt: attendance.takenAt })
}))
router.post('/:id/report', teacher, asyncHandler(async (req, res) => {
  const { documentName, videoUrl, pdf } = req.body
  if (!text(documentName, 160) || !text(videoUrl, 2000) || typeof pdf !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(pdf) || pdf.length > 7 * 1024 * 1024) return res.status(400).json({ message: 'Bayonnoma ma’lumotlari va PDF faylni tekshiring.' })
  try { const url = new URL(videoUrl); if (!['http:', 'https:'].includes(url.protocol)) throw Error() } catch { return res.status(400).json({ message: 'Video havolasi noto‘g‘ri.' }) }
  const bytes = Buffer.from(pdf, 'base64')
  try { if (bytes.length > 5 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-' || !(await PDFDocument.load(bytes)).getPageCount()) throw Error() } catch { return res.status(400).json({ message: '5 MB gacha bo‘lgan yaroqli PDF yuklang.' }) }
  const announcement = await OpenLesson.findOne({ _id: req.params.id, teacher: req.user._id, status: 'permitted', startsAt: { $lte: new Date() } }).select('lesson date')
  if (!announcement) return res.status(400).json({ message: 'Bayonnoma faqat ruxsat berilgan va boshlangan darsga yuboriladi.' })
  const attendance = await Attendance.findOne({ lesson: announcement.lesson, date: announcement.date }).select('entries').lean()
  if (!attendance) return res.status(400).json({ message: 'Avval ushbu dars davomatini oling.' })
  const studentCount = attendance.entries.filter(entry => entry.status === 'present').length
  const item = await OpenLesson.findOneAndUpdate({ _id: req.params.id, teacher: req.user._id, status: 'permitted', startsAt: { $lte: new Date() } }, { $set: { report: { documentName, studentCount, videoUrl, pdf: bytes, submittedAt: new Date() }, status: 'report_review', decisionNote: '' } }, { new: true })
  if (!item) return res.status(400).json({ message: 'Bayonnoma faqat ruxsat berilgan va boshlangan darsga yuboriladi.' })
  res.json({ message: 'Bayonnoma yuborildi.' })
}))
router.patch('/:id/decision', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { action, note = '' } = req.body
  if (!['approve', 'reject'].includes(action) || typeof note !== 'string' || note.length > 1000 || (action === 'reject' && !note.trim())) return res.status(400).json({ message: 'Qaror va rad etish sababini kiriting.' })
  const item = await OpenLesson.findById(req.params.id)
  if (!item || !['pending', 'report_review'].includes(item.status)) return res.status(400).json({ message: 'Bu ariza hozir ko‘rib chiqilmaydi.' })
  const reportStage = item.status === 'report_review'
  const updated = await OpenLesson.findOneAndUpdate({ _id: item._id, status: item.status }, { $set: { status: action === 'approve' ? (reportStage ? 'approved' : 'permitted') : (reportStage ? 'permitted' : 'rejected'), decisionNote: note.trim(), ...(reportStage && action === 'approve' ? { reportReviewedAt: new Date() } : {}) } }, { new: true })
  if (!updated) return res.status(409).json({ message: 'Ariza holati o‘zgargan. Sahifani yangilang.' })
  const title = reportStage ? (action === 'approve' ? 'Bayonnoma tasdiqlandi' : 'Bayonnoma qaytarildi') : (action === 'approve' ? 'Darsga ruxsat berildi' : 'Dars e’loni rad etildi')
  if (reportStage && action === 'approve') emitRealtime(req, ['role:scientific_department', `user:${updated.teacher}`], { type: 'salary:changed' })
  void Notification.create({ recipient: updated.teacher, title, message: `${updated.subject} · ${updated.date}${updated.decisionNote ? ` — ${updated.decisionNote}` : ''}`, link: '/teacher/open-lessons' }).catch(error => console.error('[Notification] Open lesson:', error.message))
  void notifyOpenLessonDecision(updated, { action, reportStage }).catch(error => console.error('[Telegram] Open lesson:', error.message))
  res.json({ message: 'Qaror saqlandi.' })
}))
router.get('/:id/file', asyncHandler(async (req, res) => {
  if (!['scientific_department', 'teacher', 'department_head'].includes(req.user.role)) return res.sendStatus(403)
  const item = await OpenLesson.findOne({ _id: req.params.id, ...(req.user.role === 'scientific_department' ? {} : { teacher: req.user._id }) }).select('+report.pdf').populate('teacher', 'name')
  if (!item?.report?.pdf) return res.status(404).json({ message: 'Fayl topilmadi.' })
  const filename = downloadFilename([item.report.documentName || 'Bayonnoma', item.teacher?.name, item.groups?.join(', '), item.subject, item.date], 'pdf')
  res.attachment(filename).set('X-Content-Type-Options', 'nosniff').send(item.report.pdf)
}))
module.exports = router
