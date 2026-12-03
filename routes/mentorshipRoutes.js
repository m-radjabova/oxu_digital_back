const express = require('express')
const mongoose = require('mongoose')
const Group = require('../models/Group')
const User = require('../models/User')
const Direction = require('../models/Direction')
const Department = require('../models/Department')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const router = express.Router()
router.use(requireAuth)
const validId = id => typeof id === 'string' && mongoose.isValidObjectId(id)

router.get('/groups', allowRoles('admin'), asyncHandler(async (_req, res) => {
  const groups = await Group.find({ isActive: true }).select('name year direction +mentor +mentorDepartment').populate({ path: 'direction', select: 'name department', populate: { path: 'department', select: 'name faculty', populate: { path: 'faculty', select: 'name' } } }).populate('mentor', 'name isActive role').populate({ path: 'mentorDepartment', select: 'name faculty', populate: { path: 'faculty', select: 'name' } }).sort({ name: 1 }).lean()
  res.json(groups.map(g => ({ id: String(g._id), name: g.name, year: g.year, direction: g.direction?.name || '', department: g.direction?.department?.name || '', faculty: g.direction?.department?.faculty?.name || '', mentor: g.mentor ? { id: String(g.mentor._id), name: g.mentor.name, isActive: g.mentor.isActive } : null, mentorDepartment: g.mentorDepartment ? { id: String(g.mentorDepartment._id), name: g.mentorDepartment.name, facultyId: g.mentorDepartment.faculty?._id?.toString() || '' } : null })))
}))
router.get('/teachers', allowRoles('admin'), asyncHandler(async (req, res) => {
  const departmentId = req.query.departmentId
  if (!validId(departmentId)) return res.status(400).json({ message: 'Kafedrani tanlang.' })
  const department = await Department.findOne({ _id: departmentId, isActive: true }).select('_id').lean()
  if (!department) return res.status(404).json({ message: 'Faol kafedra topilmadi.' })
  const directions = await Direction.find({ department: department._id }).select('_id').lean()
  const teachers = await User.find({ role: { $in: ['teacher', 'department_head'] }, isActive: true, $or: [{ directions: { $in: directions.map(d => d._id) } }, { managedDepartment: department._id }] }).select('name role').sort({ name: 1 }).lean()
  res.json(teachers.map(t => ({ id: String(t._id), name: t.name, role: t.role })))
}))
router.put('/groups/:id', allowRoles('admin'), asyncHandler(async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Guruh identifikatori noto‘g‘ri.' })
  const { teacherId, departmentId } = req.body || {}
  const group = await Group.findOne({ _id: req.params.id, isActive: true }).select('+mentor +mentorDepartment')
  if (!group) return res.status(404).json({ message: 'Faol guruh topilmadi.' })
  if (teacherId === null && departmentId === null) { group.mentor = null; group.mentorDepartment = null; await group.save(); return res.json({ message: 'Ustoz biriktiruvi olib tashlandi.' }) }
  if (!validId(teacherId) || !validId(departmentId)) return res.status(400).json({ message: 'Kafedra va o‘qituvchini tanlang.' })
  const department = await Department.findOne({ _id: departmentId, isActive: true }).select('_id').lean()
  if (!department) return res.status(400).json({ message: 'Faol kafedra topilmadi.' })
  const directions = await Direction.find({ department: department._id }).select('_id').lean()
  const teacher = await User.findOne({ _id: teacherId, role: { $in: ['teacher', 'department_head'] }, isActive: true, $or: [{ directions: { $in: directions.map(d => d._id) } }, { managedDepartment: department._id }] }).select('_id').lean()
  if (!teacher) return res.status(400).json({ message: 'Tanlangan o‘qituvchi faol emas yoki bu kafedraga biriktirilmagan.' })
  group.mentor = teacher._id; group.mentorDepartment = department._id; await group.save()
  res.json({ message: 'Ustoz guruhga biriktirildi.' })
}))
router.get('/my-groups', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const groups = await Group.find({ mentor: req.user._id, isActive: true }).select('name year direction').populate({ path: 'direction', select: 'name department', populate: { path: 'department', select: 'name faculty', populate: { path: 'faculty', select: 'name' } } }).sort({ name: 1 }).lean()
  const students = groups.length ? await User.find({ role: 'student', isActive: true, group: { $in: groups.map(g => g._id) } }).select('name email group').sort({ name: 1 }).lean() : []
  const grouped = new Map(groups.map(g => [String(g._id), []]))
  for (const student of students) grouped.get(String(student.group))?.push({ id: String(student._id), name: student.name, email: student.email })
  res.json(groups.map(g => ({ id: String(g._id), name: g.name, year: g.year, direction: g.direction?.name || '', department: g.direction?.department?.name || '', faculty: g.direction?.department?.faculty?.name || '', students: grouped.get(String(g._id)) })))
}))
module.exports = router
