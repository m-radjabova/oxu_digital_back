const test = require('node:test')
const assert = require('node:assert/strict')
const { quotaSummary, validateTeacherQuota } = require('../services/teacherQuota')
const { buildWorkload, currentAcademicYear } = require('../utils/teacherWorkload')
const Lesson = require('../models/Lesson')
const Catalog = require('../models/AcademicPositionCatalog')
const { positions } = require('../services/academicPositions')
const User = require('../models/User')
const mongoose = require('mongoose')
const { updateUser } = require('../controllers/userController')
const position = { value: 'custom', label: 'Yangi tur', salary: 100, hours: 5 }
const year = currentAcademicYear()
const lesson = (extra = {}) => ({ weekStart: `${year}-09-01`, dayOfWeek: 1, academicHours: 2, ...extra })
test('fractional shares have exact annual target and expose under, exact and excess', () => {
  assert.deepEqual(quotaSummary(position, 0.5, 2, 1), { expected: 2.5, planned: 2, completed: 1, remaining: 0.5, excess: 0, toComplete: 1.5, status: 'under' })
  assert.equal(quotaSummary(position, 0.5, 2.5).status, 'exact')
  assert.equal(quotaSummary(position, 0.5, 3).excess, 0.5)
  assert.equal(quotaSummary(null, 1, 0).status, 'unconfigured')
  assert.equal(quotaSummary(position, 0, 0).expected, 0)
})
test('combined lecture counts once; cancelled lessons excluded; attendance completes once; filters preserve annual totals', () => {
  const lessons = [lesson({ subject: { _id: 'subject', name: 'Fan' }, groups: [{ _id: 'a', name: 'A' }, { _id: 'b', name: 'B' }], type: 'lecture', status: 'completed', attendanceRecorded: true }), lesson({ status: 'cancelled', academicHours: 100 }), lesson({ weekStart: `${year + 1}-09-01` })]
  const result = buildWorkload({ lessons, year, semester: 'spring', search: 'no match' })
  assert.equal(result.rows.length, 0)
  assert.equal(result.annual.total, 2)
  assert.equal(result.annual.completed, 2)
  assert.equal(buildWorkload({ lessons, year, semester: 'all' }).rows[0].hours, 2)
})
test('quota validation rejects overflow and missing configuration, permits exact limit, scopes actual date not Monday', async t => {
  let query
  let records = [lesson()]
  t.mock.method(Lesson, 'find', filter => { query = filter; return { select() { return this }, session() { return this }, lean: async () => records } })
  const teacher = { _id: 'teacher', academicPosition: 'custom', employmentShare: 1 }
  const options = { teacher, items: [position], session: {}, excludeId: 'old', newLesson: lesson() }
  await validateTeacherQuota(options)
  assert.equal(query._id.$ne, 'old')
  assert.equal(query.status.$ne, 'cancelled')
  await assert.rejects(validateTeacherQuota({ ...options, newLesson: lesson({ academicHours: 4 }) }), { code: 'TEACHER_QUOTA' })
  await assert.rejects(validateTeacherQuota({ ...options, teacher: { ...teacher, academicPosition: null } }), { code: 'TEACHER_QUOTA' })
  records = [lesson({ academicHours: 3 })]
  await validateTeacherQuota(options)
  records = [lesson({ weekStart: `${year - 1}-09-01`, academicHours: 100 })]
  await validateTeacherQuota(options)
})
test('catalog returns persisted custom tariffs and salary calculations follow updated amounts', async t => {
  t.mock.method(Catalog, 'findById', () => ({ lean: async () => ({ items: [position] }) }))
  assert.deepEqual(await positions(), [position])
  const { calculateSalary } = require('../utils/salary')
  assert.equal(calculateSalary((await positions())[0], 0.5, {}).base, 50)
})
test('account share cannot be reduced below its existing annual schedule', async t => {
  const user = { _id: '507f1f77bcf86cd799439011', role: 'teacher', directions: ['direction'], subjects: [], name: 'Teacher', email: 'a@b.uz', academicPosition: 'custom', employmentShare: 1, save() { throw new Error('Must not save') } }
  t.mock.method(User, 'findById', async () => user)
  t.mock.method(User, 'exists', async () => false)
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }))
  t.mock.method(Catalog, 'findOneAndUpdate', async () => ({ items: [position] }))
  t.mock.method(Lesson, 'find', () => ({ select() { return this }, session() { return this }, lean: async () => [lesson({ academicHours: 4 })] }))
  const response = { status(code) { this.code = code; return this }, json(data) { this.data = data } }
  await updateUser({ params: { id: user._id }, body: { name: user.name, email: user.email, role: 'teacher', employmentShare: 0.5 } }, response)
  assert.equal(response.code, 409)
})
