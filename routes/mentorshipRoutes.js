const express = require('express')
const mongoose = require('mongoose')
const Group = require('../models/Group')
const User = require('../models/User')
const Direction = require('../models/Direction')
const Department = require('../models/Department')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const { emitRealtime } = require('../utils/realtimeEvents')
const Session = require('../models/MentorshipSession')
const Notification = require('../models/Notification')
const router = express.Router()
router.use(requireAuth)
const validId = id => typeof id === 'string' && mongoose.isValidObjectId(id)

const teacherRole = allowRoles('teacher', 'department_head')
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
router.get('/sessions', allowRoles('teacher', 'department_head', 'scientific_department'), asyncHandler(async (req, res) => {
  const filter = req.user.role === 'scientific_department' ? {} : { teacher: req.user._id }
  const rows = await Session.find(filter).populate('teacher', 'name').sort({ createdAt: -1 }).lean()
  res.json(rows.map(row => ({ ...row, id: String(row._id) })))
}))
router.post('/sessions', teacherRole, asyncHandler(async (req, res) => {
  const { groupId, topic, date, time, location } = req.body || {}
  if (!validId(groupId) || !text(topic, 500) || !text(location, 300) || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date || typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return res.status(400).json({ message: 'Guruh, mavzu, sana, vaqt va joyni to‘g‘ri kiriting.' })
  const startsAt = new Date(`${date}T${time}:00+05:00`)
  if (startsAt <= new Date()) return res.status(400).json({ message: 'Kelajakdagi vaqtni tanlang.' })
  const group = await Group.findOne({ _id: groupId, mentor: req.user._id, isActive: true }).select('name').lean()
  if (!group) return res.status(403).json({ message: 'Faqat sizga biriktirilgan faol guruhni tanlang.' })
  const studentCount = await User.countDocuments({ role: 'student', isActive: true, group: group._id })
  const item = await Session.create({ teacher: req.user._id, group: group._id, groupName: group.name, studentCount, topic: topic.trim(), date, time, location: location.trim() })
  emitRealtime(req, ['role:scientific_department'], { type: 'mentorship:changed' })
  res.status(201).json({ id: item.id })
}))
router.post('/sessions/:id/report', teacherRole, asyncHandler(async (req, res) => {
  const { present, note, telegramUrl } = req.body || {}
  let url
  try { url = new URL(telegramUrl); if (url.protocol !== 'https:' || !['t.me', 'telegram.me'].includes(url.hostname) || !/^\/(?:[A-Za-z0-9_]{4,}|c\/\d+)\/\d+\/?$/.test(url.pathname) || url.search || url.hash) throw Error() } catch { return res.status(400).json({ message: 'Telegram xabarining to‘liq havolasini kiriting.' }) }
  if (!validId(req.params.id) || !Number.isInteger(present) || present < 0 || !text(note, 2000)) return res.status(400).json({ message: 'Qatnashganlar soni va izohni tekshiring.' })
  const item = await Session.findOne({ _id: req.params.id, teacher: req.user._id, status: 'permitted' }).lean()
  if (!item || new Date(`${item.date}T${item.time}:00+05:00`) > new Date() || present > item.studentCount) return res.status(400).json({ message: 'Hisobot faqat boshlangan va ruxsat berilgan mashg‘ulot uchun yuboriladi; qatnashganlar sonini tekshiring.' })
  const updated = await Session.findOneAndUpdate({ _id: item._id, teacher: req.user._id, status: 'permitted' }, { $set: { report: { present, note: note.trim(), telegramUrl: url.href, submittedAt: new Date() }, status: 'report_review', decisionNote: '' } }, { new: true })
  if (!updated) return res.status(409).json({ message: 'Holat o‘zgargan. Sahifani yangilang.' })
  emitRealtime(req, ['role:scientific_department'], { type: 'mentorship:changed' })
  res.json({ message: 'Hisobot yuborildi.' })
}))
router.patch('/sessions/:id/decision', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { action, note = '' } = req.body || {}
  if (!validId(req.params.id) || !['approve', 'reject'].includes(action) || typeof note !== 'string' || note.length > 1000 || (action === 'reject' && !note.trim())) return res.status(400).json({ message: 'Qaror va rad etish sababini kiriting.' })
  const item = await Session.findById(req.params.id).lean()
  if (!item || !['pending', 'report_review'].includes(item.status)) return res.status(409).json({ message: 'Ariza holati o‘zgargan.' })
  const report = item.status === 'report_review'
  const status = action === 'approve' ? (report ? 'approved' : 'permitted') : (report ? 'permitted' : 'rejected')
  const updated = await Session.findOneAndUpdate({ _id: item._id, status: item.status }, { $set: { status, decisionNote: note.trim(), reviewedBy: req.user._id, ...(report && action === 'approve' ? { reportReviewedAt: new Date() } : {}) } }, { new: true })
  if (!updated) return res.status(409).json({ message: 'Ariza holati o‘zgargan. Sahifani yangilang.' })
  void Notification.create({ recipient: updated.teacher, title: report ? (action === 'approve' ? 'Ustoz-shogird hisoboti tasdiqlandi' : 'Hisobot qaytarildi') : (action === 'approve' ? 'Mashg‘ulotga ruxsat berildi' : 'Mashg‘ulot rad etildi'), message: `${updated.groupName} · ${updated.topic}${note ? ` — ${note.trim()}` : ''}`, link: '/teacher/mentorship' }).catch(error => console.error('[Mentorship notification]', error.message))
  emitRealtime(req, ['role:scientific_department', `user:${updated.teacher}`], { type: 'mentorship:changed' })
  if (report && action === 'approve') emitRealtime(req, ['role:scientific_department', `user:${updated.teacher}`], { type: 'salary:changed' })
  res.json({ message: 'Qaror saqlandi.' })
}))
router.get('/groups', allowRoles('admin', 'scientific_department'), asyncHandler(async (_req, res) => {
  const groups = await Group.find({ isActive: true }).select('name year educationForm admissionYear direction +mentor +mentorDepartment').populate({ path: 'direction', select: 'name department', populate: { path: 'department', select: 'name faculty', populate: { path: 'faculty', select: 'name' } } }).populate('mentor', 'name isActive role').populate({ path: 'mentorDepartment', select: 'name faculty', populate: { path: 'faculty', select: 'name' } }).sort({ name: 1 }).lean()
  res.json(groups.map(g => ({ id: String(g._id), name: g.name, year: g.year, educationForm: g.educationForm, admissionYear: g.admissionYear, direction: g.direction?.name || '', department: g.direction?.department?.name || '', faculty: g.direction?.department?.faculty?.name || '', mentor: g.mentor ? { id: String(g.mentor._id), name: g.mentor.name, isActive: g.mentor.isActive } : null, mentorDepartment: g.mentorDepartment ? { id: String(g.mentorDepartment._id), name: g.mentorDepartment.name, facultyId: g.mentorDepartment.faculty?._id?.toString() || '' } : null })))
}))
router.get('/teachers', allowRoles('admin', 'scientific_department'), asyncHandler(async (req, res) => {
  const departmentId = req.query.departmentId
  if (!validId(departmentId)) return res.status(400).json({ message: 'Kafedrani tanlang.' })
  const department = await Department.findOne({ _id: departmentId, isActive: true }).select('_id').lean()
  if (!department) return res.status(404).json({ message: 'Faol kafedra topilmadi.' })
  const directions = await Direction.find({ department: department._id }).select('_id').lean()
  const teachers = await User.find({ role: { $in: ['teacher', 'department_head'] }, isActive: true, $or: [{ directions: { $in: directions.map(d => d._id) } }, { managedDepartment: department._id }] }).select('name role').sort({ name: 1 }).lean()
  res.json(teachers.map(t => ({ id: String(t._id), name: t.name, role: t.role })))
}))
router.put('/groups/:id', allowRoles('admin', 'scientific_department'), asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Guruh identifikatori noto‘g‘ri.' })
  const { teacherId, departmentId } = req.body || {}
  const group = await Group.findOne({ _id: req.params.id, isActive: true }).select('+mentor +mentorDepartment')
  if (!group) return res.status(404).json({ message: 'Faol guruh topilmadi.' })
  const previousMentor = group.mentor ? String(group.mentor) : ''
  const notifySalary = () => emitRealtime(req, ['role:scientific_department', ...(previousMentor ? [`user:${previousMentor}`] : []), ...(teacherId ? [`user:${teacherId}`] : [])], { type: 'salary:changed' })
  if (teacherId === null && departmentId === null) { group.mentor = null; group.mentorDepartment = null; await group.save(); notifySalary(); return res.json({ message: 'Ustoz biriktiruvi olib tashlandi.' }) }
  if (!validId(teacherId) || !validId(departmentId)) return res.status(400).json({ message: 'Kafedra va o‘qituvchini tanlang.' })
  const department = await Department.findOne({ _id: departmentId, isActive: true }).select('_id').lean()
  if (!department) return res.status(400).json({ message: 'Faol kafedra topilmadi.' })
  const directions = await Direction.find({ department: department._id }).select('_id').lean()
  const teacher = await User.findOne({ _id: teacherId, role: { $in: ['teacher', 'department_head'] }, isActive: true, $or: [{ directions: { $in: directions.map(d => d._id) } }, { managedDepartment: department._id }] }).select('_id').lean()
  if (!teacher) return res.status(400).json({ message: 'Tanlangan o‘qituvchi faol emas yoki bu kafedraga biriktirilmagan.' })
  group.mentor = teacher._id; group.mentorDepartment = department._id; await group.save(); notifySalary()
  res.json({ message: 'Ustoz guruhga biriktirildi.' })
}))
router.get('/my-groups', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const groups = await Group.find({ mentor: req.user._id, isActive: true }).select('name year educationForm admissionYear direction').populate({ path: 'direction', select: 'name department', populate: { path: 'department', select: 'name faculty', populate: { path: 'faculty', select: 'name' } } }).sort({ name: 1 }).lean()
  const students = groups.length ? await User.find({ role: 'student', isActive: true, group: { $in: groups.map(g => g._id) } }).select('name email group').sort({ name: 1 }).lean() : []
  const grouped = new Map(groups.map(g => [String(g._id), []]))
  for (const student of students) grouped.get(String(student.group))?.push({ id: String(student._id), name: student.name, email: student.email })
  res.json(groups.map(g => ({ id: String(g._id), name: g.name, year: g.year, educationForm: g.educationForm, admissionYear: g.admissionYear, direction: g.direction?.name || '', department: g.direction?.department?.name || '', faculty: g.direction?.department?.faculty?.name || '', students: grouped.get(String(g._id)) })))
}))
module.exports = router
