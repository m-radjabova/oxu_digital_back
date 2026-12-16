const express = require('express')
const mongoose = require('mongoose')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const { positions, lockCatalog } = require('../services/academicPositions')
const { validateTeacherQuota } = require('../services/teacherQuota')
const { emitRealtime } = require('../utils/realtimeEvents')
const User = require('../models/User')
const router = express.Router()
router.use(requireAuth)
router.get('/', allowRoles('admin', 'teacher', 'department_head', 'scientific_department'), asyncHandler(async (_req, res) => res.json(await positions())))
function valid(body) {
  return body && typeof body.label === 'string' && body.label.trim().length > 0 && body.label.trim().length <= 100 &&
    ['salary', 'hours'].every(key => typeof body[key] === 'number' && Number.isFinite(body[key]) && body[key] >= 0 && Number.isSafeInteger(Math.round(body[key] * 100)) && Math.abs(body[key] * 100 - Math.round(body[key] * 100)) < 0.00001) &&
    (body.tariffShare === undefined || (typeof body.tariffShare === 'number' && Number.isFinite(body.tariffShare) && body.tariffShare >= 0.01 && Number.isSafeInteger(Math.round(body.tariffShare * 100)) && Math.abs(body.tariffShare * 100 - Math.round(body.tariffShare * 100)) < 0.00001))
}
async function save(req, res, create) {
  const body = req.body
  const value = create ? body?.value : req.params.value
  if (!valid(body) || typeof value !== 'string' || !/^[a-z][a-z0-9_]{1,49}$/.test(value)) return res.status(400).json({ message: 'Nom, kod, manfiy bo‘lmagan maosh va yillik soat hamda 0.01 dan kam bo‘lmagan hissani kiriting (2 kasrgacha).' })
  const session = await mongoose.startSession()
  let saved
  try {
    await session.withTransaction(async () => {
      const catalog = await lockCatalog(session)
      const index = catalog.items.findIndex(item => item.value === value)
      if (create ? index !== -1 : index === -1) { const e = new Error(create ? 'Bu kod mavjud.' : 'Lavozim topilmadi.'); e.code = 'CATALOG_CONFLICT'; throw e }
      saved = { value, label: body.label.trim(), salary: body.salary, hours: body.hours }
      if (body.tariffShare !== undefined || (!create && catalog.items[index].tariffShare !== undefined)) saved.tariffShare = body.tariffShare ?? catalog.items[index].tariffShare
      if (create) catalog.items.push(saved)
      else catalog.items[index] = saved
      const teachers = await User.find({ academicPosition: value, role: { $in: ['teacher', 'department_head'] } }).session(session)
      for (const teacher of teachers) await validateTeacherQuota({ teacher, items: catalog.items, session })
      await catalog.save({ session })
    })
  } catch (error) {
    if (['TEACHER_QUOTA', 'CATALOG_CONFLICT'].includes(error.code)) return res.status(409).json({ message: error.message })
    throw error
  } finally { await session.endSession() }
  emitRealtime(req, ['role:admin', 'role:teacher', 'role:department_head', 'role:scientific_department'], { type: 'employment:changed' })
  res.status(create ? 201 : 200).json(saved)
}
router.post('/', allowRoles('admin'), asyncHandler((req, res) => save(req, res, true)))
router.put('/:value', allowRoles('admin'), asyncHandler((req, res) => save(req, res, false)))
module.exports = router
