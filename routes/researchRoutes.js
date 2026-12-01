const express = require('express')
const mongoose = require('mongoose')
const Article = require('../models/Article')
const User = require('../models/User')
const Notification = require('../models/Notification')
const TeacherFeedback = require('../models/TeacherFeedback')
const { notifyTeacherResearchReview } = require('../services/telegramNotification')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const { POINTS, calculateRankings, documentScores } = require('../utils/researchRating')
const router = express.Router()
router.use(requireAuth)
router.get('/my-feedback', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const items = await TeacherFeedback.find({ teacher: req.user._id }).populate('author', 'name').populate('department', 'name').sort({ createdAt: -1 }).limit(50)
  res.json(items)
}))
router.get('/documents', allowRoles('admin'), asyncHandler(async (req, res) => {
  const { search = '', kind = 'all', department = 'all', status = 'all', year = 'all' } = req.query
  if ([search, kind, department, status, year].some((value) => typeof value !== 'string') || search.length > 200 ||
      !['all', 'article', 'manual', 'monograph', 'book', 'thesis', 'dgu', 'contract'].includes(kind) ||
      !['all', 'pending', 'approved', 'rejected'].includes(status) ||
      (department !== 'all' && !mongoose.isValidObjectId(department)) ||
      (year !== 'all' && !/^(19|20)\d{2}$/.test(year))) {
    return res.status(400).json({ message: 'Filtr qiymatlari noto‘g‘ri.' })
  }
  const conditions = []
  if (kind !== 'all') conditions.push(kind === 'article' ? { $or: [{ kind }, { kind: { $exists: false } }] } : { kind })
  if (status !== 'all') conditions.push(status === 'pending' ? { $or: [{ status }, { status: { $exists: false } }] } : { status })
  if (department !== 'all') conditions.push({ department })
  // Academic years run from September 1 to August 31 in Tashkent (UTC+5).
  if (year !== 'all') conditions.push({ createdAt: { $gte: new Date(`${year}-08-31T19:00:00.000Z`), $lt: new Date(`${Number(year) + 1}-08-31T19:00:00.000Z`) } })
  const term = search.trim()
  if (term) {
    const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    const teachers = await User.find({ $or: [{ name: pattern }, { email: pattern }] }).select('_id').lean()
    const labels = { article: 'Maqola', manual: 'O‘quv qo‘llanma', monograph: 'Monografiya', book: 'Kitob', thesis: 'Tezis', dgu: 'DGU / patent', contract: 'Xo‘jalik shartnomasi' }
    const matchingKinds = Object.keys(labels).filter((key) => pattern.test(labels[key]))
    const matches = [{ documentName: pattern }, { teacher: { $in: teachers.map((teacher) => teacher._id) } }, { kind: { $in: matchingKinds } }]
    if (matchingKinds.includes('article')) matches.push({ kind: { $exists: false } })
    conditions.push({ $or: matches })
  }
  const documents = await Article.find(conditions.length ? { $and: conditions } : {}).populate('teacher', 'name email').populate('department', 'name').populate('reviewedBy', 'name').sort({ createdAt: -1 })
  const approved = await Article.find({ status: 'approved' }).select('teacher kind thesisType certificateType authorCount status createdAt reviewedAt').lean()
  const points = documentScores(documents, approved)
  res.json(documents.map((doc, index) => ({ ...doc.toJSON(), score: points[index] })))
}))
router.get('/documents/:id/file', allowRoles('admin'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Hujjat identifikatori noto‘g‘ri.' })
  const document = await Article.findById(req.params.id).select('+pdf')
  if (!document) return res.status(404).json({ message: 'Hujjat topilmadi.' })
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="hujjat.pdf"', 'X-Content-Type-Options': 'nosniff' }).send(document.pdf)
}))
router.patch('/documents/:id/review', allowRoles('admin'), asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !['approved', 'rejected'].includes(req.body.status)) return res.status(400).json({ message: 'Tasdiqlash holati noto‘g‘ri.' })
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : ''
  if (note.length > 1000 || (req.body.status === 'rejected' && !note)) return res.status(400).json({ message: 'Rad etish sababini kiriting (1000 belgigacha).' })
  const doc = await Article.findOneAndUpdate({ _id: req.params.id, $or: [{ status: 'pending' }, { status: { $exists: false } }] }, { status: req.body.status, reviewNote: note, reviewedBy: req.user._id, reviewedAt: new Date() }, { new: true, runValidators: true })
  if (!doc) return res.status(409).json({ message: 'Hujjat topilmadi yoki avval ko‘rib chiqilgan.' })
  void Notification.create({ recipient: doc.teacher, title: req.body.status === 'approved' ? 'Hujjat tasdiqlandi' : 'Hujjat rad etildi', message: `${doc.documentName}${note ? ` — ${note}` : ''}`, link: '/teacher/documents' }).catch((error) => console.error('[Notification]', error.message))
  void notifyTeacherResearchReview(doc).catch((error) => console.error('[Telegram] Research notification failed:', error.message))
  res.json(doc)
}))
router.get('/my-rating', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const teachers = await User.find({ role: { $in: ['teacher', 'department_head'] }, isActive: true }).select('name directions').populate({ path: 'directions', select: 'department', populate: { path: 'department', select: 'name isActive' } }).lean()
  const documents = await Article.find({ status: 'approved' }).select('teacher department kind thesisType certificateType authorCount status createdAt reviewedAt').lean()
  const university = calculateRankings(teachers, documents)
  const mine = university.find((row) => String(row.teacher._id) === String(req.user._id))
  if (!mine) return res.status(404).json({ message: 'Reyting ma’lumotlari topilmadi.' })
  const departments = [...new Map((mine.teacher.directions || []).filter((d) => d.department?.isActive).map((d) => [String(d.department._id), d.department])).values()]
  const departmentRanks = departments.map((department) => {
    const members = teachers.filter((teacher) => teacher.directions.some((direction) => String(direction.department?._id) === String(department._id)))
    const ranks = calculateRankings(members, documents, department._id)
    const rank = ranks.find((row) => String(row.teacher._id) === String(req.user._id))
    return { id: String(department._id), name: department.name, rank: rank.rank, total: rank.total, members: ranks.length }
  })
  res.json({ points: POINTS, total: mine.total, counts: mine.counts, scores: mine.scores, university: { rank: mine.rank, members: university.length }, departments: departmentRanks })
}))
module.exports = router
