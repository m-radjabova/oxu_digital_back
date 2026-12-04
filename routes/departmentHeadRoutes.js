const express = require('express')
const mongoose = require('mongoose')
const TeacherFeedback = require('../models/TeacherFeedback')
const { notifyTeacherFeedback } = require('../services/telegramNotification')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const Department = require('../models/Department')
const Direction = require('../models/Direction')
const User = require('../models/User')
const Article = require('../models/Article')
const { calculateRankings } = require('../utils/researchRating')
const Lesson = require('../models/Lesson')
const TeacherAvailability = require('../models/TeacherAvailability')
const { addDays, getTodayDateKey, getWeekStart } = require('../utils/week')
const { academicPeriod, currentAcademicYear } = require('../utils/teacherWorkload')
const router = express.Router()
router.use(requireAuth, allowRoles('department_head'))
async function departmentScope(user) {
  const [department, directions] = await Promise.all([
    Department.findOne({ _id: user.managedDepartment, isActive: true }).select('name').lean(),
    Direction.find({ department: user.managedDepartment }).select('_id').lean(),
  ])
  if (!department) return null
  return { department, directions: directions.map(direction => direction._id) }
}

router.get('/staff', asyncHandler(async (req, res) => {
  const scope = await departmentScope(req.user)
  if (!scope) return res.status(403).json({ message: 'Kafedrangiz topilmadi yoki faol emas.' })
  const year = req.query.year === undefined ? currentAcademicYear() : Number(req.query.year)
  const semester = req.query.semester || academicPeriod(getTodayDateKey()).semester
  if (!Number.isInteger(year) || year < 1900 || year > 2100 || !['fall', 'spring'].includes(semester)) return res.status(400).json({ message: 'O‘quv yili yoki semestr noto‘g‘ri.' })
  const teachers = await User.find({ role: { $in: ['teacher', 'department_head'] }, isActive: true, directions: { $in: scope.directions } }).select('name email role employmentShare lastLoginAt').sort({ name: 1 }).lean()
  const semesterStart = semester === 'fall' ? `${year}-09-01` : `${year + 1}-02-01`
  const semesterEnd = semester === 'fall' ? `${year + 1}-02-01` : `${year + 1}-09-01`
  // Calculate totals in MongoDB so individual lesson records are not sent to Node.
  const grouped = teachers.length ? await Lesson.aggregate([
    { $match: { teacher: { $in: teachers.map(t => t._id) }, status: { $ne: 'cancelled' }, weekStart: { $gte: addDays(semesterStart, -6), $lt: semesterEnd } } },
    { $addFields: { lessonDate: { $add: [{ $dateFromString: { dateString: '$weekStart', format: '%Y-%m-%d', timezone: 'UTC' } }, { $multiply: [{ $subtract: ['$dayOfWeek', 1] }, 86400000] }] } } },
    { $match: { lessonDate: { $gte: new Date(`${semesterStart}T00:00:00Z`), $lt: new Date(`${semesterEnd}T00:00:00Z`) } } },
    { $group: { _id: '$teacher', total: { $sum: { $ifNull: ['$academicHours', 2] } }, lecture: { $sum: { $cond: [{ $eq: ['$type', 'lecture'] }, { $ifNull: ['$academicHours', 2] }, 0] } } } },
  ]) : []
  const totals = new Map(grouped.map(item => [String(item._id), { total: item.total, lecture: item.lecture }]))
  res.json({ department: scope.department.name, year, semester, teachers: teachers.map(t => ({ id: String(t._id), name: t.name, email: t.email, role: t.role, employmentShare: t.employmentShare ?? null, lastLoginAt: t.lastLoginAt || null, ...(totals.get(String(t._id)) || { total: 0, lecture: 0 }) })) })
}))

router.get('/staff/:id/schedule', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'O‘qituvchi identifikatori noto‘g‘ri.' })
  const scope = await departmentScope(req.user)
  if (!scope) return res.status(403).json({ message: 'Kafedrangiz topilmadi yoki faol emas.' })
  const teacher = await User.findOne({ _id: req.params.id, role: { $in: ['teacher', 'department_head'] }, isActive: true, directions: { $in: scope.directions } }).select('name').lean()
  if (!teacher) return res.status(404).json({ message: 'O‘qituvchi kafedrangizda topilmadi.' })
  const weekStart = req.query.weekStart === undefined ? getWeekStart(getTodayDateKey()) : typeof req.query.weekStart === 'string' ? getWeekStart(req.query.weekStart) : null
  if (!weekStart) return res.status(400).json({ message: 'Hafta sanasi noto‘g‘ri.' })
  const [lessons, unavailable] = await Promise.all([
    Lesson.find({ teacher: teacher._id, weekStart, status: { $ne: 'cancelled' } }).select('subject groups type dayOfWeek period room').populate('subject', 'name').populate('groups', 'name').lean(),
    TeacherAvailability.find({ teacher: teacher._id, weekStart }).select('dayOfWeek period').lean(),
  ])
  res.json({ teacher: teacher.name, weekStart, lessons: lessons.map(l => ({ id: String(l._id), subject: l.subject?.name || 'Fan ko‘rsatilmagan', groups: l.groups.filter(Boolean).map(g => g.name), type: l.type, dayOfWeek: l.dayOfWeek, period: l.period, room: l.room })), unavailable: unavailable.map(slot => ({ dayOfWeek: slot.dayOfWeek, period: slot.period })) })
}))
router.get('/limits', asyncHandler(async (req, res) => {
  const department = await Department.findOne({ _id: req.user.managedDepartment, isActive: true }).select('name')
  if (!department) return res.status(403).json({ message: 'Kafedrangiz topilmadi yoki faol emas.' })
  const local = new Date(Date.now() + 5 * 60 * 60 * 1000)
  const year = local.getUTCFullYear() - (local.getUTCMonth() < 8 ? 1 : 0)
  const from = new Date(`${year}-08-31T19:00:00.000Z`)
  const to = new Date(`${year + 1}-08-31T19:00:00.000Z`)
  const [docs, teachers] = await Promise.all([
    Article.find({ department: department._id, status: 'approved', createdAt: { $gte: from, $lt: to }, kind: { $in: ['dgu', 'book', 'monograph', 'manual', 'contract', 'article', 'thesis'] } }).select('teacher articleType thesisType kind certificateType contractAmount contractNumber partnerOrganization documentName author createdAt reviewedAt').sort({ reviewedAt: -1, _id: 1 }).lean(),
    (async () => {
      const directions = await Direction.find({ department: department._id }).select('_id')
      return User.find({ role: { $in: ['teacher', 'department_head'] }, isActive: true, directions: { $in: directions.map(d => d._id) } }).select('name').sort({ name: 1 }).lean()
    })(),
  ])
  const count = kind => docs.filter(doc => doc.kind === kind && (kind !== 'dgu' || doc.certificateType === 'dgu')).length
  res.json({ teachers: teachers.map(t => ({ id: String(t._id), name: t.name })), documents: docs.filter(doc => doc.kind !== 'dgu' || doc.certificateType === 'dgu').map(doc => ({ id: String(doc._id), kind: doc.kind, teacherId: String(doc.teacher), articleType: doc.articleType, thesisType: doc.thesisType, createdAt: doc.createdAt, name: doc.documentName, author: doc.author, amount: doc.contractAmount, contractNumber: doc.contractNumber, partnerOrganization: doc.partnerOrganization, reviewedAt: doc.reviewedAt })), department: department.name, period: `${year}–${year + 1} o‘quv yili`, limits: [{ key: 'dgu', label: 'DGU', target: 6, unit: 'ta', completed: count('dgu') }, { key: 'book', label: 'Kitob', target: 3, unit: 'ta', completed: count('book') }, { key: 'monograph', label: 'Monografiya', target: 4, unit: 'ta', completed: count('monograph') }, { key: 'manual', label: 'O‘quv qo‘llanma', target: 4, unit: 'ta', completed: count('manual') }, { key: 'contract', label: 'Xo‘jalik shartnomasi', target: 10000000, unit: 'so‘m', completed: docs.filter(doc => doc.kind === 'contract').reduce((sum, doc) => sum + (doc.contractAmount || 0), 0) }], message: 'Ko‘rsatkichlar tanlangan o‘quv yilida yuklangan va tasdiqlangan hujjatlar sonini ko‘rsatadi. Tasdiqlangan xo‘jalik shartnomalari summalari jamlanadi. Kafedralar ball reytingi qoidalari hali aniqlanmagan.' })
}))
router.get('/dashboard', asyncHandler(async (req, res) => {
  const department = await Department.findById(req.user.managedDepartment).select('name isActive')
  if (!department || !department.isActive) return res.status(403).json({ message: 'Kafedrangiz topilmadi yoki faol emas. Administratorga murojaat qiling.' })
  const directions = await Direction.find({ department: department._id }).select('_id')
  const teachers = await User.find({ role: { $in: ['teacher', 'department_head'] }, isActive: true, directions: { $in: directions.map((d) => d._id) } }).select('name email directions').populate('directions', 'name department').sort({ name: 1 })
  const documents = await Article.find({ teacher: { $in: teachers.map((t) => t._id) }, status: 'approved' }).select('teacher department kind thesisType certificateType authorCount status createdAt reviewedAt').lean()
  const rankings = calculateRankings(teachers, documents, department._id)
  res.json({ department: { id: department.id, name: department.name }, teachers: rankings.map(({ teacher: t, rank, total, counts, scores }) => ({ id: t.id, name: t.name, email: t.email, directions: t.directions.filter((d) => String(d.department) === String(department._id)).map((d) => d.name), rank, total, counts, scores })) })
}))
router.post('/teachers/:id/feedback', asyncHandler(async (req, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : ''
  if (!mongoose.isValidObjectId(req.params.id) || !message || message.length > 1000) return res.status(400).json({ message: 'Izohni kiriting (1000 belgigacha).' })
  const department = await Department.findOne({ _id: req.user.managedDepartment, isActive: true }).select('_id name')
  if (!department) return res.status(403).json({ message: 'Kafedra mavjud emas yoki faol emas.' })
  const directions = await Direction.find({ department: department._id }).select('_id').lean()
  const teacher = await User.findOne({ _id: req.params.id, role: { $in: ['teacher', 'department_head'] }, isActive: true, directions: { $in: directions.map((d) => d._id) } }).select('_id')
  if (!teacher) return res.status(404).json({ message: 'O‘qituvchi kafedrangizda topilmadi.' })
  const feedback = await TeacherFeedback.create({ department: department._id, teacher: teacher._id, author: req.user._id, message })
  void notifyTeacherFeedback({ teacher: teacher._id, departmentName: department.name, message }).catch((error) => console.error('[Telegram] Feedback notification failed:', error.message))
  res.status(201).json(feedback)
}))
module.exports = router
