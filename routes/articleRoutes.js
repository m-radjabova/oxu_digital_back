const express = require('express')
const mongoose = require('mongoose')
const { PDFDocument } = require('pdf-lib')
const Article = require('../models/Article')
const Department = require('../models/Department')
const Direction = require('../models/Direction')
const User = require('../models/User')
const { TYPES, documentScores } = require('../utils/researchRating')
const asyncHandler = require('../middleware/asyncHandler')
const { requireAuth, allowRoles } = require('../middleware/auth')
const router = express.Router()
router.use(requireAuth, allowRoles('teacher', 'department_head'))
router.get('/coauthors', asyncHandler(async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : ''
  const role = req.query.role || 'all'
  if (!['all', 'teacher', 'student'].includes(role)) return res.status(400).json({ message: 'Hammuallif turi noto‘g‘ri.' })
  const terms = search.split(/\s+/).filter(Boolean).map((term) => new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'))
  const searchUsers = (roles) => User.find({ role: { $in: roles }, isActive: { $ne: false }, _id: { $ne: req.user._id }, ...(terms.length ? { $and: terms.map((term) => ({ name: term })) } : {}) })
    .select('name role group').populate('group', 'name').sort({ name: 1 }).limit(50).lean()
  const [students, teachers] = await Promise.all([
    role === 'teacher' ? [] : searchUsers(['student']),
    role === 'student' ? [] : searchUsers(['teacher', 'department_head']),
  ])
  res.json([...teachers, ...students].map((person) => ({ id: String(person._id), name: person.name, role: person.role === 'student' ? 'student' : 'teacher', group: person.group?.name || '' })))
}))
router.get('/', asyncHandler(async (req, res) => {
  const documents = await Article.find({ teacher: req.user._id }).populate('department', 'name').sort({ createdAt: -1 })
  const points = documentScores(documents)
  res.json(documents.map((doc, index) => ({ ...doc.toJSON(), score: points[index] })))
}))
router.post('/', express.json({ limit: '8mb' }), asyncHandler(async (req, res) => {
  const { pdf, ...input } = req.body
  if (typeof pdf !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(pdf) || pdf.length > 7 * 1024 * 1024) return res.status(400).json({ message: 'PDF faylni tanlang (maksimum 5 MB).' })
  const bytes = Buffer.from(pdf, 'base64')
  if (bytes.length > 5 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-') return res.status(400).json({ message: 'Faqat 5 MB gacha bo‘lgan PDF fayl yuklang.' })
  try {
    const document = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
    if (document.getPageCount() < 1) throw new Error('Empty PDF')
  } catch {
    return res.status(400).json({ message: 'PDF faylni o‘qib bo‘lmadi. Buzilmagan va parol bilan himoyalanmagan PDF yuklang.' })
  }
  const fields = ['contractNumber', 'partnerOrganization', 'contractAmount', 'certificateType', 'certificateTitle', 'certificateNumber', 'issuingOrganization', 'kind', 'documentName', 'author', 'coauthors', 'authorCount', 'topic', 'journal', 'thesisType', 'conferenceName', 'conferenceLocation', 'monographTitle', 'publisher', 'publishedAt', 'department', 'withStudent', 'articleType', 'impactFactor', 'scopus', 'url', 'issn', 'pages', 'pageCount', 'quarter']
  const data = Object.fromEntries(fields.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]))
  data.kind = data.kind || 'article'
  if (!TYPES.includes(data.kind) || data.kind === 'manual') return res.status(400).json({ message: 'Hujjat turi noto‘g‘ri.' })
  if (!mongoose.isValidObjectId(data.department) || !(await Department.exists({ _id: data.department, isActive: true })) || !(await Direction.exists({ _id: { $in: req.user.directions }, department: data.department }))) return res.status(400).json({ message: 'Mavjud kafedrani tanlang.' })
  if (data.url) { try { const url = new URL(data.url); if (!['http:', 'https:'].includes(url.protocol)) throw new Error() } catch { return res.status(400).json({ message: 'Internet manzilini to‘g‘ri kiriting.' }) } }
  if (data.kind === 'contract') {
    if (typeof data.documentName !== 'string' || !data.documentName.trim() || typeof data.contractNumber !== 'string' || !data.contractNumber.trim() || data.contractNumber.length > 150 || typeof data.partnerOrganization !== 'string' || !data.partnerOrganization.trim() || data.partnerOrganization.length > 300 || !Number.isSafeInteger(data.contractAmount) || data.contractAmount < 1 || data.contractAmount > 100000000000000 || !data.publishedAt || !Number.isFinite(new Date(data.publishedAt).getTime())) return res.status(400).json({ message: 'Shartnoma raqami, tashkilot, sana va summani to‘g‘ri kiriting.' })
    data.author = req.user.name
  }
  if (data.kind === 'dgu' && (!['dgu', 'invention', 'utility_model', 'industrial_design'].includes(data.certificateType) || ['certificateTitle', 'certificateNumber', 'issuingOrganization'].some(key => typeof data[key] !== 'string' || !data[key].trim()) || !Number.isInteger(data.authorCount) || data.authorCount < 1 || data.authorCount > 100 || !data.publishedAt || !Number.isFinite(new Date(data.publishedAt).getTime()))) return res.status(400).json({ message: 'Guvohnoma ma’lumotlarini to‘liq kiriting.' })
  if (data.kind === 'thesis') {
    const requiredText = ['topic', 'conferenceName', 'conferenceLocation', 'pages', 'url']
    if (!['national', 'international'].includes(data.thesisType) || requiredText.some((key) => typeof data[key] !== 'string' || !data[key].trim()) || !Number.isInteger(data.authorCount) || data.authorCount < 1 || data.authorCount > 100 || !Number.isInteger(data.pageCount) || data.pageCount < 1 || typeof data.impactFactor !== 'number' || !Number.isFinite(data.impactFactor) || data.impactFactor < 0 || typeof data.withStudent !== 'boolean' || typeof data.scopus !== 'boolean') return res.status(400).json({ message: 'Tezis ma’lumotlarini to‘liq va to‘g‘ri kiriting.' })
  }
  if (['monograph', 'book'].includes(data.kind) && (typeof data.monographTitle !== 'string' || !data.monographTitle.trim() || typeof data.publisher !== 'string' || !data.publisher.trim() || !Number.isInteger(data.authorCount) || data.authorCount < 1 || data.authorCount > 100)) return res.status(400).json({ message: 'Asar nomi, nashriyot va mualliflar sonini to‘g‘ri kiriting.' })
  if (data.kind === 'article' && (![true, false].includes(data.withStudent) || ![true, false].includes(data.scopus) || !Number.isInteger(Number(data.authorCount)) || !Number.isInteger(Number(data.pageCount)) || !Number.isInteger(Number(data.quarter)))) return res.status(400).json({ message: 'Maydonlarni to‘g‘ri to‘ldiring.' })
  const article = await Article.create({ ...data, teacher: req.user._id, pdf: bytes })
  res.status(201).json(article)
}))
router.use('/:id', (req, res, next) => mongoose.isValidObjectId(req.params.id) ? next() : res.status(400).json({ message: 'Hujjat identifikatori noto‘g‘ri.' }))
router.get('/:id/file', asyncHandler(async (req, res) => {
  const article = await Article.findOne({ _id: req.params.id, teacher: req.user._id }).select('+pdf')
  if (!article) return res.status(404).json({ message: 'Hujjat topilmadi.' })
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="maqola.pdf"', 'X-Content-Type-Options': 'nosniff' }).send(article.pdf)
}))
router.patch('/:id', asyncHandler(async (req, res) => {
  if (typeof req.body.archived !== 'boolean') return res.status(400).json({ message: 'Arxiv holati noto‘g‘ri.' })
  const article = await Article.findOneAndUpdate({ _id: req.params.id, teacher: req.user._id }, { archived: req.body.archived }, { new: true }).populate('department', 'name')
  if (!article) return res.status(404).json({ message: 'Hujjat topilmadi.' })
  res.json(article)
}))
router.delete('/:id', asyncHandler(async (req, res) => {
  const article = await Article.findOneAndDelete({ _id: req.params.id, teacher: req.user._id, status: { $ne: 'approved' } })
  if (!article) return res.status(404).json({ message: 'Hujjat topilmadi yoki tasdiqlangani uchun o‘chirib bo‘lmaydi.' })
  res.status(204).end()
}))
module.exports = router
