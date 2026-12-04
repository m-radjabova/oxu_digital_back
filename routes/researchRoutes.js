const express = require('express')
const mongoose = require('mongoose')
const Article = require('../models/Article')
const User = require('../models/User')
const Notification = require('../models/Notification')
const TeacherFeedback = require('../models/TeacherFeedback')
const { notifyTeacherResearchReview } = require('../services/telegramNotification')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const { documentPage, myRating } = require('../services/researchReports')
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
  const { page = '1', limit = '10', name = '', teacher = '', kindLabel = '', departmentName = '', min = '', max = '', sort = '', order = 'asc' } = req.query
  if ([page, limit, name, teacher, kindLabel, departmentName, min, max, sort, order].some(v => typeof v !== 'string' || v.length > 300) ||
      !Number.isSafeInteger(Number(page)) || Number(page) < 1 || ![10,20,50].includes(Number(limit)) ||
      !['', 'name', 'teacher', 'kind', 'departmentName', 'score'].includes(sort) || !['asc','desc'].includes(order) ||
      !Number.isFinite(Number(min)) || !Number.isFinite(Number(max))) {
    return res.status(400).json({ message: 'Sahifa yoki filtr noto‘g‘ri.' })
  }
  res.json(await documentPage({ search: search.trim(), kind, department, status, year, page: Number(page), limit: Number(limit), name, teacher, kindLabel, departmentName, min: min ? Number(min) : -Infinity, max: max ? Number(max) : Infinity, sort, desc: order === 'desc' }))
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
  const rating = await myRating(String(req.user._id))
  if (!rating) return res.status(404).json({ message: 'Reyting ma’lumotlari topilmadi.' })
  res.json(rating)
}))
module.exports = router
