const express = require('express')
const { positions } = require('../services/academicPositions')
const { articleBonusPeriod, monthPeriod, calculateSalary } = require('../utils/salary')
const mongoose = require('mongoose')
const Article = require('../models/Article')
const OpenLesson = require('../models/OpenLesson')
const SocialSubmission = require('../models/SocialSubmission')
const User = require('../models/User')
const Notification = require('../models/Notification')
const TeacherFeedback = require('../models/TeacherFeedback')
const { notifyTeacherResearchReview } = require('../services/telegramNotification')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const { documentPage, myRating } = require('../services/researchReports')
const TeacherMonthlyBonus = require('../models/TeacherMonthlyBonus')
const TeacherPenalty = require('../models/TeacherPenalty')
const SalarySnapshot = require('../models/SalarySnapshot')
const { currentSalaryMonth } = require('../services/salaryHistory')
const { supplementalBonuses, bonusPercentages } = require('../services/teacherBonuses')
const { emitRealtime } = require('../utils/realtimeEvents')
const ChangeHistory = require('../models/ChangeHistory')
const router = express.Router()
router.use(requireAuth)
router.get('/my-feedback', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const items = await TeacherFeedback.find({ teacher: req.user._id }).populate('author', 'name').populate('department', 'name').sort({ createdAt: -1 }).limit(50)
  res.json(items)
}))
router.get('/documents', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { search = '', kind = 'all', department = 'all', status = 'all', year = 'all' } = req.query
  if ([search, kind, department, status, year].some((value) => typeof value !== 'string') || search.length > 200 ||
      !['all', 'article', 'manual', 'monograph', 'book', 'thesis', 'dgu', 'contract'].includes(kind) ||
      !['all', 'pending', 'approved', 'rejected'].includes(status) ||
      (department !== 'all' && !mongoose.isValidObjectId(department)) ||
      (year !== 'all' && !/^(19|20)\d{2}$/.test(year))) {
    return res.status(400).json({ message: 'Filtr qiymatlari noto‘g‘ri.' })
  }
  const { page = '1', limit = '10', name = '', teacher = '', kindLabel = '', departmentName = '', min = '', max = '', sort = '', order = 'asc' } = req.query
  if ([page, limit, name, teacher, kindLabel, departmentName, min, max, sort, order].some(v => typeof v !== 'string' || v.length > 300) ||
      !Number.isSafeInteger(Number(page)) || Number(page) < 1 || ![10,20,50].includes(Number(limit)) ||
      !['', 'name', 'teacher', 'kind', 'departmentName', 'score'].includes(sort) || !['asc','desc'].includes(order) ||
      !Number.isFinite(Number(min)) || !Number.isFinite(Number(max))) {
    return res.status(400).json({ message: 'Sahifa yoki filtr noto‘g‘ri.' })
  }
  res.json(await documentPage({ search: search.trim(), kind, department, status, year, page: Number(page), limit: Number(limit), name, teacher, kindLabel, departmentName, min: min ? Number(min) : -Infinity, max: max ? Number(max) : Infinity, sort, desc: order === 'desc' }))
}))
router.get('/documents/:id/file', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Hujjat identifikatori noto‘g‘ri.' })
  const document = await Article.findById(req.params.id).select('+pdf')
  if (!document) return res.status(404).json({ message: 'Hujjat topilmadi.' })
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="hujjat.pdf"', 'X-Content-Type-Options': 'nosniff' }).send(document.pdf)
}))
router.patch('/documents/:id/review', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !['approved', 'rejected'].includes(req.body.status)) return res.status(400).json({ message: 'Tasdiqlash holati noto‘g‘ri.' })
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : ''
  if (note.length > 1000 || (req.body.status === 'rejected' && !note)) return res.status(400).json({ message: 'Rad etish sababini kiriting (1000 belgigacha).' })
  const doc = await Article.findOneAndUpdate({ _id: req.params.id, $or: [{ status: 'pending' }, { status: { $exists: false } }] }, { status: req.body.status, reviewNote: note, reviewedBy: req.user._id, reviewedAt: new Date() }, { new: true, runValidators: true })
  if (!doc) return res.status(409).json({ message: 'Hujjat topilmadi yoki avval ko‘rib chiqilgan.' })
  if (req.body.status === 'approved' && doc.kind === 'article') emitRealtime(req, ['role:scientific_department', `user:${doc.teacher}`], { type: 'salary:changed' })
  void Notification.create({ recipient: doc.teacher, title: req.body.status === 'approved' ? 'Hujjat tasdiqlandi' : 'Hujjat rad etildi', message: `${doc.documentName}${note ? ` — ${note}` : ''}`, link: '/teacher/documents' }).catch((error) => console.error('[Notification]', error.message))
  void notifyTeacherResearchReview(doc).catch((error) => console.error('[Telegram] Research notification failed:', error.message))
  res.json(doc)
}))
router.put('/teacher-salaries/:id/responsibility', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { month, percent } = req.body || {}
  if (!mongoose.isValidObjectId(req.params.id) || !monthPeriod(month) || ![0, 5, 10].includes(percent)) {
    return res.status(400).json({ message: 'O‘qituvchi, hisob oyi yoki foiz noto‘g‘ri. 0%, 5% yoki 10% tanlang.' })
  }
  if (month !== currentSalaryMonth()) return res.status(409).json({ message: 'Mas’uliyat ustamasini faqat joriy oy uchun o‘zgartirish mumkin.' })
  const teacher = await User.findOne({ _id: req.params.id, role: { $in: ['teacher', 'department_head'] } }).select('_id').lean()
  if (!teacher) return res.status(404).json({ message: 'O‘qituvchi topilmadi.' })
  const filter = { teacher: teacher._id, month }
  const update = { $set: { responsibility: percent, reviewedBy: req.user._id } }
  let saved
  try {
    saved = await TeacherMonthlyBonus.findOneAndUpdate(filter, update, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true })
  } catch (error) {
    if (error.code !== 11000) throw error
    saved = await TeacherMonthlyBonus.findOneAndUpdate(filter, update, { new: true, runValidators: true })
  }
  emitRealtime(req, ['role:scientific_department', `user:${teacher._id}`], { type: 'salary:changed' })
  void ChangeHistory.create({
    entityType: 'bonus',
    entityId: saved._id,
    actor: req.user._id,
    action: 'responsibility_updated',
    changes: [{ field: 'responsibility', from: null, to: `${percent}%` }],
  }).catch((error) => console.error('[ChangeHistory]', error.message))
  res.json({ teacherId: String(teacher._id), month: saved.month, percent: saved.responsibility })
}))
router.get('/teacher-salaries/:id/penalties', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { month } = req.query
  if (!mongoose.isValidObjectId(req.params.id) || !monthPeriod(month)) return res.status(400).json({ message: 'O‘qituvchi yoki oy noto‘g‘ri.' })
  const items = await TeacherPenalty.find({ teacher: req.params.id, month }).select('percent reason note createdAt createdBy voidedAt voidedBy voidReason').populate('createdBy', 'name').populate('voidedBy', 'name').sort({ createdAt: -1, _id: -1 }).lean()
  res.json({ items: items.map(({ _id, ...item }) => ({ ...item, id: String(_id) })) })
}))
router.post('/teacher-salaries/:id/penalties', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { month, reason, percent, note } = req.body || {}
  if (!mongoose.isValidObjectId(req.params.id) || !monthPeriod(month) || (!Number.isInteger(percent) || percent < 1 || percent > 50) || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 300 || typeof note !== 'string' || !note.trim() || note.trim().length > 1000) return res.status(400).json({ message: 'Oy, jarima bandi, 1–50 oralig‘idagi butun foiz va izohni to‘g‘ri kiriting.' })
  if (month !== currentSalaryMonth()) return res.status(409).json({ message: 'Jarimani faqat joriy oyga kiritish mumkin.' })
  const teacher = await User.findOne({ _id: req.params.id, role: { $in: ['teacher', 'department_head'] } }).select('_id').lean()
  if (!teacher) return res.status(404).json({ message: 'O‘qituvchi topilmadi.' })
  const item = await TeacherPenalty.create({ teacher: teacher._id, month, percent, reason: reason.trim(), note: note.trim(), createdBy: req.user._id })
  void ChangeHistory.create({
    entityType: 'penalty',
    entityId: item._id,
    actor: req.user._id,
    action: 'created',
    changes: [{ field: 'penalty', from: null, to: `−${percent}% — ${reason.trim()}` }],
    note: note.trim(),
  }).catch((error) => console.error('[ChangeHistory]', error.message))
  void Notification.create({ recipient: teacher._id, title: 'Jarima belgilandi', message: `${reason.trim()} · −${percent}% — ${note.trim()}`, link: '/teacher/penalties' }).catch(error => console.error('[Notification] Penalty:', error.message))
  emitRealtime(req, ['role:scientific_department', `user:${teacher._id}`], { type: 'salary:changed' })
  res.status(201).json({ id: String(item._id), message: 'Jarima kiritildi.' })
}))
router.patch('/teacher-salaries/:id/penalties/:penaltyId/void', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { month, reason } = req.body || {}
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.penaltyId) || !monthPeriod(month) || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000) return res.status(400).json({ message: 'Bekor qilish sababini kiriting.' })
  if (month !== currentSalaryMonth()) return res.status(409).json({ message: 'Faqat joriy oy jarimasini bekor qilish mumkin.' })
  const item = await TeacherPenalty.findOneAndUpdate({ _id: req.params.penaltyId, teacher: req.params.id, month, voidedAt: null }, { $set: { voidedAt: new Date(), voidedBy: req.user._id, voidReason: reason.trim() } }, { new: true, runValidators: true })
  if (!item) return res.status(409).json({ message: 'Jarima topilmadi yoki avval bekor qilingan.' })
  emitRealtime(req, ['role:scientific_department', `user:${item.teacher}`], { type: 'salary:changed' })
  void ChangeHistory.create({
    entityType: 'penalty',
    entityId: item._id,
    actor: req.user._id,
    action: 'voided',
    changes: [{ field: 'status', from: 'active', to: 'voided' }],
    note: reason.trim(),
  }).catch((error) => console.error('[ChangeHistory]', error.message))
  res.json({ message: 'Jarima bekor qilindi.' })
}))
router.get('/teacher-salaries', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const period = articleBonusPeriod(req.query.month)
  if (!period) return res.status(400).json({ message: 'Oyni YYYY-MM formatida kiriting.' })
  if (!req.salaryCapture && req.query.month < currentSalaryMonth()) {
    const history = await SalarySnapshot.find({ month: req.query.month }).sort({ 'scientificView.name': 1 }).lean()
    return res.json({ month: req.query.month, history: true, items: history.map(item => ({ ...item.scientificView, capturedAt: item.capturedAt })) })
  }
  const month = monthPeriod(req.query.month)
  const [teachers, articles, lessons, socialPosts, penalties] = await Promise.all([
    User.find({ role: { $in: ['teacher', 'department_head'] } }).select('name email role isActive academicPosition employmentShare directions managedDepartment').populate({ path: 'directions', select: 'name department', populate: { path: 'department', select: 'name' } }).populate('managedDepartment', 'name').sort({ name: 1 }).lean(),
    Article.find({ kind: 'article', status: 'approved', reviewedAt: { $gte: period.start, $lt: period.end } }).select('teacher').lean(),
    OpenLesson.find({ status: 'approved', reportReviewedAt: { $gte: month.start, $lt: month.end } }).select('teacher kind').lean(),
    SocialSubmission.find({ status: 'approved', reviewedAt: { $gte: month.start, $lt: month.end } }).select('teacher').lean(),
    TeacherPenalty.find({ month: req.query.month, voidedAt: null }).select('teacher percent reason note createdAt').sort({ createdAt: -1 }).lean(),
  ])
  const positionMap = Object.fromEntries((await positions()).map(item => [item.value, item]))
  const supplemental = await supplementalBonuses(teachers.map(teacher => teacher._id), req.query.month)
  const articleTeachers = new Set(articles.map(item => String(item.teacher)))
  const lessonTeachers = new Set(lessons.filter(item => ['open', 'offsite'].includes(item.kind)).map(item => String(item.teacher)))
  const socialTeachers = new Set(socialPosts.map(item => String(item.teacher)))
  const penaltiesByTeacher = new Map()
  for (const penalty of penalties) { const id = String(penalty.teacher); if (!penaltiesByTeacher.has(id)) penaltiesByTeacher.set(id, []); penaltiesByTeacher.get(id).push({ id: String(penalty._id), percent: penalty.percent ?? 1, reason: penalty.reason, note: penalty.note, createdAt: penalty.createdAt }) }
  const items = teachers.map(teacher => {
    const id = String(teacher._id)
    const percentages = bonusPercentages({ article: articleTeachers.has(id), openLesson: lessonTeachers.has(id), social: socialTeachers.has(id), ...supplemental(id) })
    const departments = [...new Map([...(teacher.directions || []).map(direction => direction.department).filter(Boolean), teacher.managedDepartment].filter(Boolean).map(department => [String(department._id), { id: String(department._id), name: department.name }])).values()]
    const teacherPenalties = penaltiesByTeacher.get(id) || []
    return { penalties: teacherPenalties, id, name: teacher.name, email: teacher.email, role: teacher.role, isActive: teacher.isActive !== false, positionKey: teacher.academicPosition || '', position: positionMap[teacher.academicPosition] || null, employmentShare: teacher.employmentShare ?? null, departments, percentages, totalPercent: Object.values(percentages).reduce((a, b) => a + b, 0), calculation: calculateSalary(positionMap[teacher.academicPosition], teacher.employmentShare, percentages, teacherPenalties) }
  })
  res.json({ month: req.query.month, items })
}))
router.get('/my-article-bonus', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const period = articleBonusPeriod(req.query.month)
  if (!period) return res.status(400).json({ message: 'Oyni YYYY-MM formatida kiriting.' })
  if (!req.salaryCapture && req.query.month < currentSalaryMonth()) {
    const saved = await SalarySnapshot.findOne({ teacher: req.user._id, month: req.query.month }).lean()
    if (!saved) return res.status(404).json({ message: 'Bu oy uchun saqlangan maosh tarixi mavjud emas.' })
    return res.json({ ...saved.teacherView, history: true, capturedAt: saved.capturedAt })
  }
  const articles = await Article.find({ teacher: req.user._id, kind: 'article', status: 'approved', reviewedAt: { $gte: period.start, $lt: period.end } }).select('documentName reviewedAt').sort({ reviewedAt: -1 }).lean()
  const month = monthPeriod(req.query.month)
  const lessons = await OpenLesson.find({ teacher: req.user._id, status: 'approved', reportReviewedAt: { $gte: month.start, $lt: month.end } }).select('subject kind reportReviewedAt socialLinks').lean()
  const qualifyingLessons = lessons.filter(item => ['open', 'offsite'].includes(item.kind))
  const socialPosts = await SocialSubmission.find({ teacher: req.user._id, status: 'approved', reviewedAt: { $gte: month.start, $lt: month.end } }).select('platform url reviewedAt').lean()
  const position = (await positions()).find(item => item.value === req.user.academicPosition)
  const supplemental = await supplementalBonuses([req.user._id], req.query.month)
  const percentages = bonusPercentages({ article: articles.length > 0, openLesson: qualifyingLessons.length > 0, social: socialPosts.length > 0, ...supplemental(req.user._id) })
  const penalties = await TeacherPenalty.find({ teacher: req.user._id, month: req.query.month, voidedAt: null }).select('percent reason note createdAt').sort({ createdAt: -1 }).lean()
  const calculation = calculateSalary(position, req.user.employmentShare, percentages, penalties)
  res.json({ calculation, penalties: penalties.map(item => ({ id: String(item._id), percent: item.percent ?? 1, reason: item.reason, note: item.note, createdAt: item.createdAt })), openLessonPercent: qualifyingLessons.length ? 5 : 0, socialPercent: socialPosts.length ? 5 : 0, lessons: lessons.map(item => ({ id: String(item._id), subject: item.subject, kind: item.kind, reviewedAt: item.reportReviewedAt, hasSocial: false })), month: req.query.month, position: position || null, employmentShare: req.user.employmentShare ?? null, percent: articles.length ? 5 : 0, articles: articles.map(item => ({ id: String(item._id), documentName: item.documentName, reviewedAt: item.reviewedAt })) })
}))
router.get('/my-rating', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const rating = await myRating(String(req.user._id))
  if (!rating) return res.status(404).json({ message: 'Reyting ma’lumotlari topilmadi.' })
  res.json(rating)
}))
module.exports = router
