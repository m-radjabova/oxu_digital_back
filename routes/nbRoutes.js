const express = require('express')
const mongoose = require('mongoose')
const { randomInt } = require('crypto')
const { PDFDocument } = require('pdf-lib')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const Department = require('../models/Department')
const Direction = require('../models/Direction')
const Subject = require('../models/Subject')
const User = require('../models/User')
const Assignment = require('../models/NbAssignment')
const Resource = require('../models/NbResource')
const Topic = require('../models/NbTopic')
const Group = require('../models/Group')
const router = express.Router()
router.use(requireAuth, allowRoles('admin', 'department_head', 'teacher', 'student'))
const id = value => mongoose.isValidObjectId(value)
function createTopicCode(subjectCode) {
  const digits = (subjectCode || '').replace(/\D/g, '')
  const prefix = digits.slice(0, 5)
  const remaining = 6 - prefix.length
  return prefix + String(randomInt(0, 10 ** remaining)).padStart(remaining, '0')
}
async function scope(user) {
  const departments = await Department.find({ isActive: true, ...(user.role === 'department_head' ? { _id: user.managedDepartment } : {}) }).select('name').lean()
  if (user.role === 'department_head' && !departments.length) return null
  const directions = await Direction.find({ isActive: true, department: { $in: departments.map(d => d._id) } }).select('name department').lean()
  return { departments, directions }
}
router.get('/', asyncHandler(async (req, res) => {
  if (req.user.role === 'student') return res.status(403).json({ message: 'Bu amal uchun ruxsat yo‘q.' })
  const s = await scope(req.user)
  if (!s) return res.status(403).json({ message: 'Kafedrangiz topilmadi yoki faol emas.' })
  const directionIds = s.directions.map(d => d._id)
  const [subjects, teachers, assignments, resources, topics] = await Promise.all([
    Subject.find({ direction: { $in: directionIds } }).select('name code direction educationForm hours').sort({ name: 1 }).lean(),
    User.find({ role: 'teacher', isActive: true, directions: { $in: directionIds } }).select('name directions').sort({ name: 1 }).lean(),
    Assignment.find({ department: { $in: s.departments.map(d => d._id) }, ...(req.user.role === 'teacher' ? { teacher: req.user._id } : {}) }).lean(),
    Resource.find({ department: { $in: s.departments.map(d => d._id) } }).select('-pdf').sort({ createdAt: -1 }).lean(),
    Topic.find({ department: { $in: s.departments.map(d => d._id) } }).sort({ lessonType: 1, slot: 1 }).lean(),
  ])
  const directions = new Map(s.directions.map(d => [String(d._id), d]))
  const validSubjects = new Map(subjects.map(x => [String(x._id), x]))
  const validTeachers = new Map(teachers.map(x => [String(x._id), x]))
  const validAssignments = assignments.filter(a => {
    const subject = validSubjects.get(String(a.subject)); const teacher = validTeachers.get(String(a.teacher))
    const direction = subject && directions.get(String(subject.direction))
    return direction && teacher && String(direction.department) === String(a.department) && teacher.directions.some(d => String(d) === String(subject.direction) || String(directions.get(String(d))?.department) === String(a.department))
  })
  const allowed = new Set(validAssignments.map(a => `${a.department}:${a.subject}`))
  const visibleSubjects = req.user.role === 'teacher' ? subjects.filter(x => { const d = directions.get(String(x.direction)); return d && allowed.has(`${d.department}:${x._id}`) }) : subjects
  const visibleIds = new Set(visibleSubjects.map(x => String(x._id)))
  const visibleResources = resources.filter(r => visibleIds.has(String(r.subject)) && String(directions.get(String(validSubjects.get(String(r.subject))?.direction))?.department) === String(r.department) && (req.user.role !== 'teacher' || allowed.has(`${r.department}:${r.subject}`)))
  res.json({ departments: s.departments.map(d => ({ id: String(d._id), name: d.name })), subjects: visibleSubjects.map(x => ({ id: String(x._id), name: `${x.name} (${x.educationForm === 'evening' ? 'kechki' : 'kunduzgi'})`, code: x.code || '', hours: x.hours || {}, departmentId: String(directions.get(String(x.direction)).department), direction: directions.get(String(x.direction)).name })), teachers: req.user.role === 'teacher' ? [] : teachers.map(t => ({ id: String(t._id), name: t.name, departmentIds: [...new Set(t.directions.map(d => directions.get(String(d))).filter(Boolean).map(d => String(d.department)))] })), assignments: validAssignments.map(a => ({ id: String(a._id), departmentId: String(a.department), subjectId: String(a.subject), teacherId: String(a.teacher), teacherName: validTeachers.get(String(a.teacher))?.name || '' })), topics: topics.filter(t => visibleIds.has(String(t.subject)) && String(directions.get(String(validSubjects.get(String(t.subject))?.direction))?.department) === String(t.department)).map(t => ({ id: String(t._id), subjectId: String(t.subject), teacherId: String(t.teacher), name: t.name, lessonType: t.lessonType, code: t.code, slot: t.slot })), resources: visibleResources.map(r => ({ id: String(r._id), subjectId: String(r.subject), topicId: r.topicRef ? String(r.topicRef) : null, departmentId: String(r.department), teacherId: String(r.teacher), teacherName: validTeachers.get(String(r.teacher))?.name || 'O‘qituvchi', title: r.title, topic: r.topic || '', lessonType: r.lessonType || '', topicCode: r.topicCode || '', createdAt: r.createdAt })) })
}))
router.get('/student', allowRoles('student'), asyncHandler(async (req, res) => {
  const groupId = req.user.group?._id || req.user.group
  const group = groupId && await Group.findOne({ _id: groupId, isActive: true }).select('_id').lean()
  if (!group) return res.json({ subjects: [], resources: [] })
  const subjects = await Subject.find({ groups: group._id }).select('name code direction educationForm').sort({ name: 1 }).lean()
  const directions = await Direction.find({ _id: { $in: subjects.map(s => s.direction).filter(Boolean) }, isActive: true }).select('department').lean()
  const departments = await Department.find({ _id: { $in: directions.map(d => d.department) }, isActive: true }).select('_id').lean()
  const active = new Set(departments.map(d => String(d._id)))
  const directionMap = new Map(directions.filter(d => active.has(String(d.department))).map(d => [String(d._id), String(d.department)]))
  const allowed = new Map(subjects.filter(s => directionMap.has(String(s.direction))).map(s => [String(s._id), directionMap.get(String(s.direction))]))
  const resources = await Resource.find({ subject: { $in: subjects.filter(s => allowed.has(String(s._id))).map(s => s._id) } }).select('-pdf').populate('teacher', 'name').sort({ createdAt: -1 }).lean()
  res.json({ subjects: subjects.filter(s => allowed.has(String(s._id))).map(s => ({ id: String(s._id), name: `${s.name} (${s.educationForm === 'evening' ? 'kechki' : 'kunduzgi'})`, code: s.code || '' })), resources: resources.filter(r => allowed.get(String(r.subject)) === String(r.department)).map(r => ({ id: String(r._id), subjectId: String(r.subject), title: r.title, topic: r.topic || '', lessonType: r.lessonType || '', topicCode: r.topicCode || '', teacherName: r.teacher?.name || 'O‘qituvchi', createdAt: r.createdAt })) })
}))
router.post('/assignments', allowRoles('department_head'), asyncHandler(async (req, res) => {
  const { subjectId, teacherId } = req.body || {}
  if (!id(subjectId) || !id(teacherId)) return res.status(400).json({ message: 'Fan va o‘qituvchini tanlang.' })
  const s = await scope(req.user)
  if (!s) return res.status(403).json({ message: 'Kafedrangiz faol emas.' })
  const dirs = s.directions.map(d => d._id)
  const [subject, teacher] = await Promise.all([Subject.exists({ _id: subjectId, direction: { $in: dirs } }), User.exists({ _id: teacherId, role: 'teacher', isActive: true, directions: { $in: dirs } })])
  if (!subject || !teacher) return res.status(400).json({ message: 'Fan va o‘qituvchi kafedrangizga tegishli bo‘lishi kerak.' })
  await Assignment.updateOne({ department: req.user.managedDepartment, subject: subjectId, teacher: teacherId }, { $setOnInsert: { department: req.user.managedDepartment, subject: subjectId, teacher: teacherId } }, { upsert: true })
  res.status(201).json({ message: 'O‘qituvchi biriktirildi.' })
}))
router.delete('/assignments/:id', allowRoles('department_head'), asyncHandler(async (req, res) => {
  if (!id(req.params.id)) return res.status(400).json({ message: 'Identifikator noto‘g‘ri.' })
  if (!await scope(req.user)) return res.status(403).json({ message: 'Kafedrangiz faol emas.' })
  const result = await Assignment.deleteOne({ _id: req.params.id, department: req.user.managedDepartment })
  if (!result.deletedCount) return res.status(404).json({ message: 'Biriktirish topilmadi.' })
  res.status(204).end()
}))
router.post('/topics', allowRoles('teacher'), express.json({ limit: '8mb' }), asyncHandler(async (req, res) => {
  const { subjectId, name, lessonType, resource } = req.body || {}
  if (!id(subjectId) || typeof name !== 'string' || !name.trim() || name.trim().length > 300 || !['lecture', 'practice', 'lab'].includes(lessonType)) return res.status(400).json({ message: 'Fan, mavzu nomi va mashg‘ulot turini to‘g‘ri kiriting.' })
  let bytes
  if (resource !== undefined) {
    if (!resource || typeof resource !== 'object' || typeof resource.title !== 'string' || !resource.title.trim() || resource.title.trim().length > 200 || typeof resource.pdf !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(resource.pdf) || resource.pdf.length > 7 * 1024 * 1024) return res.status(400).json({ message: 'Resurs nomi va 5 MB gacha PDF fayl kiriting.' })
    bytes = Buffer.from(resource.pdf, 'base64')
    if (bytes.length > 5 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-') return res.status(400).json({ message: 'Faqat 5 MB gacha PDF fayl yuklang.' })
    try { const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }); if (!doc.getPageCount()) throw new Error() } catch { return res.status(400).json({ message: 'PDF faylni o‘qib bo‘lmadi.' }) }
  }
  const s = await scope(req.user)
  const subject = await Subject.findById(subjectId).select('direction hours code').lean()
  const direction = s.directions.find(d => String(d._id) === String(subject?.direction))
  if (!direction || !req.user.directions.some(x => s.directions.some(d => String(d._id) === String(x) && String(d.department) === String(direction.department))) || !await Assignment.exists({ department: direction.department, subject: subjectId, teacher: req.user._id })) return res.status(403).json({ message: 'Bu fan uchun mavzu kiritish huquqingiz yo‘q.' })
  const limit = Math.floor((Number(subject.hours?.[lessonType]) || 0) / 2)
  for (let attempt = 0; attempt < 100; attempt++) {
    const existing = await Topic.find({ department: direction.department, subject: subjectId, lessonType }).select('slot').lean()
    const used = new Set(existing.map(t => t.slot))
    let slot = 1
    while (used.has(slot) && slot <= limit) slot++
    if (slot > limit) return res.status(409).json({ message: 'Bu mashg‘ulot turi uchun mavzular limiti to‘lgan.' })
    try {
      const topicData = { department: direction.department, subject: subjectId, teacher: req.user._id, name: name.trim(), lessonType, slot, code: createTopicCode(subject.code) }
      if (!resource) {
        const topic = await Topic.create(topicData)
        return res.status(201).json({ id: String(topic._id), code: topic.code })
      }
      const session = await mongoose.startSession()
      let topic
      try {
        await session.withTransaction(async () => {
          ;[topic] = await Topic.create([topicData], { session })
          await Resource.create([{ department: direction.department, subject: subjectId, teacher: req.user._id, title: resource.title.trim(), topicRef: topic._id, topic: topic.name, lessonType: topic.lessonType, topicCode: topic.code, pdf: bytes }], { session })
        })
      } finally { await session.endSession() }
      return res.status(201).json({ id: String(topic._id), code: topic.code, message: 'Mavzu va resurs qo‘shildi.' })
    } catch (error) { if (error.code !== 11000 || attempt === 99) throw error }
  }
}))
router.post('/resources', allowRoles('teacher'), express.json({ limit: '8mb' }), asyncHandler(async (req, res) => {
  const { subjectId, topicId, title, pdf } = req.body || {}
  if (!id(topicId)) return res.status(400).json({ message: 'Mavzuni tanlang.' })
  if (!id(subjectId) || typeof title !== 'string' || !title.trim() || title.trim().length > 200 || typeof pdf !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(pdf) || pdf.length > 7 * 1024 * 1024) return res.status(400).json({ message: 'Nom va 5 MB gacha PDF fayl kiriting.' })
  const s = await scope(req.user); const subject = await Subject.findById(subjectId).select('direction').lean()
  const direction = s.directions.find(d => String(d._id) === String(subject?.direction))
  if (!direction || !req.user.directions.some(x => s.directions.some(d => String(d._id) === String(x) && String(d.department) === String(direction.department))) || !await Assignment.exists({ department: direction.department, subject: subjectId, teacher: req.user._id })) return res.status(403).json({ message: 'Bu fanga resurs yuklash huquqingiz yo‘q.' })
  const topic = await Topic.findOne({ _id: topicId, department: direction.department, subject: subjectId }).lean()
  if (!topic) return res.status(400).json({ message: 'Tanlangan mavzu ushbu fanga tegishli emas.' })
  const bytes = Buffer.from(pdf, 'base64')
  if (bytes.length > 5 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== '%PDF-') return res.status(400).json({ message: 'Faqat 5 MB gacha PDF fayl yuklang.' })
  try { const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }); if (!doc.getPageCount()) throw new Error() } catch { return res.status(400).json({ message: 'PDF faylni o‘qib bo‘lmadi.' }) }
  await Resource.create({ department: direction.department, subject: subjectId, teacher: req.user._id, title: title.trim(), topicRef: topic._id, topic: topic.name, lessonType: topic.lessonType, topicCode: topic.code, pdf: bytes })
  res.status(201).json({ message: 'Resurs yuklandi.' })
}))
router.delete('/resources/:id', allowRoles('teacher'), asyncHandler(async (req, res) => {
  if (!id(req.params.id)) return res.status(400).json({ message: 'Identifikator noto‘g‘ri.' })
  const s = await scope(req.user)
  const resource = await Resource.findOne({ _id: req.params.id, teacher: req.user._id }).select('department subject').lean()
  if (!resource) return res.status(404).json({ message: 'Resurs topilmadi.' })
  const subject = await Subject.findById(resource.subject).select('direction').lean()
  const direction = s.directions.find(d => String(d._id) === String(subject?.direction) && String(d.department) === String(resource.department))
  if (!direction || !req.user.directions.some(x => s.directions.some(d => String(d._id) === String(x) && String(d.department) === String(resource.department))) || !await Assignment.exists({ department: resource.department, subject: resource.subject, teacher: req.user._id })) return res.status(404).json({ message: 'Resurs topilmadi.' })
  const result = await Resource.deleteOne({ _id: resource._id, teacher: req.user._id })
  if (!result.deletedCount) return res.status(404).json({ message: 'Resurs topilmadi.' })
  res.status(204).end()
}))
router.get('/resources/:id/file', asyncHandler(async (req, res) => {
  if (!id(req.params.id)) return res.status(400).json({ message: 'Identifikator noto‘g‘ri.' })
  const s = await scope(req.user)
  if (!s) return res.status(403).json({ message: 'Kafedrangiz faol emas.' })
  const resource = await Resource.findById(req.params.id).select('+pdf')
  if (!resource || !s.departments.some(d => String(d._id) === String(resource.department))) return res.status(404).json({ message: 'Resurs topilmadi.' })
  const subject = await Subject.findById(resource.subject).select('direction').lean()
  const direction = s.directions.find(d => String(d._id) === String(subject?.direction) && String(d.department) === String(resource.department))
  if (req.user.role === 'student') {
    const groupId = req.user.group?._id || req.user.group
    const group = groupId && await Group.exists({ _id: groupId, isActive: true })
    if (!direction || !group || !await Subject.exists({ _id: resource.subject, groups: groupId })) return res.status(404).json({ message: 'Resurs topilmadi.' })
  }
  if (!direction || (req.user.role === 'teacher' && (!req.user.directions.some(x => s.directions.some(d => String(d._id) === String(x) && String(d.department) === String(resource.department))) || !await Assignment.exists({ department: resource.department, subject: resource.subject, teacher: req.user._id })))) return res.status(404).json({ message: 'Resurs topilmadi.' })
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="nb-resource.pdf"', 'X-Content-Type-Options': 'nosniff' }).send(resource.pdf)
}))
module.exports = router
