const test = require('node:test')
const assert = require('node:assert/strict')
const { articleBonusPeriod } = require('../utils/salary')
const Catalog = require('../models/AcademicPositionCatalog')
const Session = require('../models/MentorshipSession')
const Monthly = require('../models/TeacherMonthlyBonus')
const SocialSubmission = require('../models/SocialSubmission')
const TeacherPenalty = require('../models/TeacherPenalty')
test.beforeEach(t => {
  t.mock.method(TeacherPenalty, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [] }) }) }))
  t.mock.method(SocialSubmission, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Catalog, 'findById', () => ({ lean: async () => null }))
  t.mock.method(Session, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Monthly, 'find', () => ({ lean: async () => [] }))
})
const Article = require('../models/Article')
const OpenLesson = require('../models/OpenLesson')
const router = require('../routes/researchRoutes')
const handler = router.stack.find(layer => layer.route?.path === '/my-article-bonus').route.stack.at(-1).handle
function call(req) { return new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }; handler({ ...req, salaryCapture: true }, res, reject) }) }
test('article bonus period includes two Tashkent months across the year boundary', () => {
  const period = articleBonusPeriod('2026-01')
  assert.equal(period.start.toISOString(), '2025-11-30T19:00:00.000Z')
  assert.equal(period.end.toISOString(), '2026-01-31T19:00:00.000Z')
  assert.equal(articleBonusPeriod('2026-13'), null)
})
test('article bonus is 5 percent once and scoped to approved articles for the teacher', async t => {
  let filter
  t.mock.method(OpenLesson, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Article, 'find', query => { filter = query; return { select: () => ({ sort: () => ({ lean: async () => [{ _id: 'a', documentName: 'Maqola', reviewedAt: new Date() }, { _id: 'b', documentName: 'Maqola 2', reviewedAt: new Date() }] }) }) } })
  const result = await call({ user: { _id: 'teacher' }, query: { month: '2026-01' } })
  assert.equal(result.data.percent, 5)
  assert.equal(filter.teacher, 'teacher')
  assert.equal(filter.status, 'approved')
  assert.equal(filter.kind, 'article')
})
test('monthly lesson and social bonuses are separate and do not accumulate for multiple lessons', async t => {
  t.mock.method(Article, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [] }) }) }))
  let filter
  t.mock.method(OpenLesson, 'find', query => { filter = query; return { select: () => ({ lean: async () => [{ _id: '1', kind: 'open', subject: 'Fan', socialLinks: { instagram: 'https://instagram.com/p/a' } }, { _id: '2', kind: 'offsite', subject: 'Fan 2' }] }) } })
  const result = await call({ user: { _id: 'teacher' }, query: { month: '2026-01' } })
  assert.equal(result.data.openLessonPercent, 5)
  assert.equal(result.data.socialPercent, 0)
  assert.equal(filter.reportReviewedAt.$gte.toISOString(), '2025-12-31T19:00:00.000Z')
  assert.equal(filter.reportReviewedAt.$lt.toISOString(), '2026-01-31T19:00:00.000Z')
})
test('salary and workload scale dynamically and bonuses use scaled base', () => {
  const { POSITIONS, calculateSalary } = require('../utils/salary')
  for (const share of [0.25, 0.5, 0.75, 1, 1.25, 1.5]) {
    const result = calculateSalary(POSITIONS.intern, share, { article: 5, openLesson: 5, social: 5 })
    assert.equal(result.base, 10000000 * share)
    assert.equal(result.hours, 850 * share)
    assert.equal(result.total, 11500000 * share)
  }
  assert.equal(calculateSalary(POSITIONS.intern, null, { article: 5 }), null)
  assert.equal(calculateSalary(null, 1, { article: 5 }), null)
})
test('scientific dashboard calculates each teacher separately and leaves missing salary data unset', async t => {
  const User = require('../models/User')
  const dashboard = router.stack.find(layer => layer.route?.path === '/teacher-salaries').route.stack.at(-1).handle
  const chain = { select() { return this }, populate() { return this }, sort() { return this }, async lean() { return [{ _id: 'teacher-a', name: 'A', role: 'teacher', academicPosition: 'intern', employmentShare: 0.5, directions: [] }, { _id: 'teacher-b', name: 'B', role: 'department_head', directions: [] }] } }
  t.mock.method(User, 'find', () => chain)
  t.mock.method(Article, 'find', () => ({ select: () => ({ lean: async () => [{ teacher: 'teacher-a' }] }) }))
  t.mock.method(OpenLesson, 'find', () => ({ select: () => ({ lean: async () => [{ teacher: 'teacher-a', kind: 'open', socialLinks: { youtube: 'https://youtu.be/a' } }] }) }))
  const result = await new Promise((resolve, reject) => dashboard({ salaryCapture: true, query: { month: '2026-01' } }, { status() { return this }, json: resolve }, reject))
  assert.equal(result.items[0].totalPercent, 10)
  assert.equal(result.items[0].calculation.total, 5500000)
  assert.equal(result.items[1].totalPercent, 0)
  assert.equal(result.items[1].calculation, null)
})


test('mentorship is awarded once for multiple approved sessions and responsibility is monthly', async t => {
  const { supplementalBonuses, bonusPercentages } = require('../services/teacherBonuses')
  let groupFilter; let monthlyFilter
  t.mock.method(Session, 'find', query => { groupFilter = query; return { select: () => ({ lean: async () => [{ teacher: 'a' }, { teacher: 'a' }] }) } })
  t.mock.method(Monthly, 'find', query => { monthlyFilter = query; return { lean: async () => query.month === '2026-12' ? [{ teacher: 'a', responsibility: 10 }] : [] } })
  const current = await supplementalBonuses(['a', 'b'], '2026-12')
  assert.deepEqual(current('a'), { mentorship: 5, responsibility: 10 })
  assert.deepEqual(current('b'), { mentorship: 0, responsibility: 0 })
  assert.equal(groupFilter.status, 'approved')
  assert.deepEqual(groupFilter.teacher.$in, ['a', 'b'])
  assert.equal(monthlyFilter.month, '2026-12')
  const other = await supplementalBonuses(['a'], '2026-11')
  assert.equal(other('a').responsibility, 0)
  const percentages = bonusPercentages({ article: true, openLesson: true, social: true, ...current('a') })
  assert.equal(percentages.lms, 0)
  const { calculateSalary, POSITIONS } = require('../utils/salary')
  const result = calculateSalary(POSITIONS.intern, 0.5, percentages)
  assert.equal(result.bonus, 1500000)
  assert.equal(result.total, 6500000)
})

const responsibilityRoute = router.stack.find(layer => layer.route?.path === '/teacher-salaries/:id/responsibility').route
function saveResponsibility(req) { return new Promise((resolve, reject) => {
  const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }
  responsibilityRoute.stack.at(-1).handle(req, res, reject)
}) }
const teacherId = '507f1f77bcf86cd799439011'
test('responsibility can only be set by the scientific department', () => {
  const authorize = responsibilityRoute.stack[0].handle
  for (const role of ['teacher', 'admin', 'student', 'department_head']) {
    let status; let next = false
    authorize({ user: { role } }, { status(value) { status = value; return this }, json() {} }, () => { next = true })
    assert.equal(status, 403); assert.equal(next, false)
  }
  let allowed = false
  authorize({ user: { role: 'scientific_department' } }, {}, () => { allowed = true })
  assert.equal(allowed, true)
})
test('rejects invalid percentages, teacher ids and months before accessing the database', async () => {
  for (const body of [{ month: '2026-12', percent: 7 }, { month: '2026-12', percent: '5' }, { month: '2026-13', percent: 5 }, { month: ['2026-12'], percent: 5 }, {}]) {
    assert.equal((await saveResponsibility({ params: { id: teacherId }, body })).status, 400)
  }
  assert.equal((await saveResponsibility({ params: { id: 'invalid' }, body: { month: '2026-12', percent: 5 } })).status, 400)
})
test('persists 0, 5 and 10 by teacher and month, tracks the reviewer, and emits an update', async t => {
  const User = require('../models/User')
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => ({ _id: teacherId }) }) }))
  const writes = []; const events = []
  t.mock.method(Monthly, 'findOneAndUpdate', async (filter, update, options) => { writes.push({ filter, update, options }); return { month: filter.month, responsibility: update.$set.responsibility } })
  for (const percent of [5, 10, 0]) {
    const result = await saveResponsibility({ params: { id: teacherId }, user: { _id: 'reviewer' }, body: { month: '2026-12', percent }, app: { locals: { io: { to: rooms => ({ emit: (name, event) => events.push({ rooms, name, event }) }) } } } })
    assert.equal(result.data.percent, percent)
  }
  assert.deepEqual(writes[0].filter, { teacher: teacherId, month: '2026-12' })
  assert.deepEqual(writes[0].update.$set, { responsibility: 5, reviewedBy: 'reviewer' })
  assert.equal(writes[0].options.upsert, true)
  assert.equal(events[0].event.type, 'salary:changed')
  assert.ok(events[0].rooms.includes(`user:${teacherId}`))
})
test('does not save responsibility for an unknown teacher', async t => {
  const User = require('../models/User')
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => null }) }))
  const result = await saveResponsibility({ params: { id: teacherId }, body: { month: '2026-12', percent: 5 } })
  assert.equal(result.status, 404)
})
test('monthly bonus schema enforces separate months and valid responsibility percentages', () => {
  assert.deepEqual(Monthly.schema.indexes()[0], [{ teacher: 1, month: 1 }, { unique: true, background: true }])
  assert.ok(new Monthly({ teacher: teacherId, month: '2026-12', responsibility: 9, reviewedBy: teacherId }).validateSync())
  assert.equal(new Monthly({ teacher: teacherId, month: '2026-12', responsibility: 10, reviewedBy: teacherId }).validateSync(), undefined)
})

test('teacher and scientific views use the same supplemental percentages and scaled calculation', async t => {
  const User = require('../models/User')
  const teacher = { _id: teacherId, name: 'A', role: 'teacher', academicPosition: 'intern', employmentShare: 0.75, directions: [] }
  const chain = { select() { return this }, populate() { return this }, sort() { return this }, async lean() { return [teacher] } }
  t.mock.method(User, 'find', () => chain)
  t.mock.method(Article, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [] }), lean: async () => [] }) }))
  t.mock.method(OpenLesson, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Session, 'find', () => ({ select: () => ({ lean: async () => [{ teacher: teacherId }] }) }))
  t.mock.method(Monthly, 'find', () => ({ lean: async () => [{ teacher: teacherId, responsibility: 10 }] }))
  const own = await call({ user: teacher, query: { month: '2026-12' } })
  const dashboard = router.stack.find(layer => layer.route?.path === '/teacher-salaries').route.stack.at(-1).handle
  const scientific = await new Promise((resolve, reject) => dashboard({ salaryCapture: true, query: { month: '2026-12' } }, { json: resolve }, reject))
  assert.deepEqual(scientific.items[0].calculation, own.data.calculation)
  assert.equal(own.data.calculation.total, 8625000)
  assert.equal(scientific.items[0].totalPercent, 15)
})
