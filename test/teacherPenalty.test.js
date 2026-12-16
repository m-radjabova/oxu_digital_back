const test = require('node:test')
const assert = require('node:assert/strict')
const Penalty = require('../models/TeacherPenalty')
const Notification = require('../models/Notification')
const User = require('../models/User')
const router = require('../routes/researchRoutes')
const { calculateSalary } = require('../utils/salary')
const { currentSalaryMonth } = require('../services/salaryHistory')
const id = '507f1f77bcf86cd799439011'
const teacher = '507f1f77bcf86cd799439012'
const reviewer = '507f1f77bcf86cd799439013'
function route(path, method) { return router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route }
function call(handler, req) { return new Promise((resolve, reject) => handler(req, { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }, reject)) }
test('each penalty deducts one percent of scaled base while bonuses remain separate', () => {
  const result = calculateSalary({ salary: 10000000, hours: 800 }, 0.5, { article: 5, social: 5 }, 3)
  assert.equal(result.base, 5000000); assert.equal(result.bonus, 500000)
  assert.deepEqual(result.penalty, { count: 3, percent: 3, amount: 150000 })
  assert.equal(result.total, 5350000)
})
test('only scientific department can create or cancel penalties', () => {
  for (const [path, method] of [['/teacher-salaries/:id/penalties', 'post'], ['/teacher-salaries/:id/penalties/:penaltyId/void', 'patch']]) {
    const auth = route(path, method).stack[0].handle
    for (const role of ['teacher', 'department_head', 'admin', 'student']) {
      let code; auth({ user: { role } }, { status(value) { code = value; return this }, json() {} }, () => assert.fail('unexpected access'))
      assert.equal(code, 403)
    }
    let allowed = false; auth({ user: { role: 'scientific_department' } }, {}, () => { allowed = true }); assert.equal(allowed, true)
  }
})
test('create validates current month, teacher and reason, and stores reviewer', async t => {
  let notification
  t.mock.method(Notification, 'create', async data => { notification = data; return {} })
  const handler = route('/teacher-salaries/:id/penalties', 'post').stack.at(-1).handle
  const base = { params: { id: teacher }, user: { _id: reviewer }, body: { month: currentSalaryMonth(), percent: 5, reason: '  Sabab  ', note: ' Izoh ' }, app: { locals: {} } }
  assert.equal((await call(handler, { ...base, body: { ...base.body, reason: ' ' } })).status, 400)
  assert.equal((await call(handler, { ...base, body: { ...base.body, note: '   ' } })).status, 400)
  assert.equal((await call(handler, { ...base, body: { ...base.body, note: undefined } })).status, 400)
  assert.equal((await call(handler, { ...base, body: { ...base.body, month: '2020-01' } })).status, 409)
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => ({ _id: teacher }) }) }))
  let saved; t.mock.method(Penalty, 'create', async data => { saved = data; return { _id: id } })
  assert.equal((await call(handler, base)).status, 201)
  assert.deepEqual(saved, { teacher, month: currentSalaryMonth(), percent: 5, reason: 'Sabab', note: 'Izoh', createdBy: reviewer })
  assert.equal(notification.recipient, teacher)
  assert.match(notification.message, /Izoh/)
  assert.equal(notification.link, '/teacher/penalties')
})
test('cancellation is scoped to teacher and month, retains audit reason and is idempotent', async t => {
  const handler = route('/teacher-salaries/:id/penalties/:penaltyId/void', 'patch').stack.at(-1).handle
  let filter; let update
  t.mock.method(Penalty, 'findOneAndUpdate', async (f, u) => { filter = f; update = u; return { teacher } })
  const req = { params: { id: teacher, penaltyId: id }, user: { _id: reviewer }, body: { month: currentSalaryMonth(), reason: 'Xato kiritilgan' }, app: { locals: {} } }
  assert.equal((await call(handler, { ...req, body: { ...req.body, reason: '' } })).status, 400)
  assert.equal((await call(handler, req)).status, 200)
  assert.deepEqual(filter, { _id: id, teacher, month: currentSalaryMonth(), voidedAt: null })
  assert.equal(update.$set.voidedBy, reviewer); assert.equal(update.$set.voidReason, 'Xato kiritilgan')
})
test('teacher and scientific salary endpoints calculate the same deductions for the selected month', async t => {
  const Article = require('../models/Article')
  const OpenLesson = require('../models/OpenLesson')
  const Social = require('../models/SocialSubmission')
  const Session = require('../models/MentorshipSession')
  const Monthly = require('../models/TeacherMonthlyBonus')
  const Catalog = require('../models/AcademicPositionCatalog')
  const person = { _id: teacher, name: 'Ustoz', role: 'teacher', academicPosition: 'intern', employmentShare: 0.5, directions: [] }
  const users = { select() { return this }, populate() { return this }, sort() { return this }, async lean() { return [person] } }
  t.mock.method(User, 'find', () => users)
  t.mock.method(Catalog, 'findById', () => ({ lean: async () => null }))
  t.mock.method(Article, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [] }), lean: async () => [] }) }))
  t.mock.method(OpenLesson, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Social, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Session, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Monthly, 'find', () => ({ lean: async () => [] }))
  const filters = []
  t.mock.method(Penalty, 'find', filter => { filters.push(filter); return { select: () => ({ sort: () => ({ lean: async () => [{ _id: id, teacher, percent: 5, reason: 'Sabab', createdAt: new Date() }, { _id: reviewer, teacher, percent: 10, reason: 'Ikkinchi', createdAt: new Date() }] }) }) } })
  const month = currentSalaryMonth()
  const own = await call(route('/my-article-bonus', 'get').stack.at(-1).handle, { user: person, query: { month } })
  const scientific = await call(route('/teacher-salaries', 'get').stack.at(-1).handle, { query: { month } })
  assert.deepEqual(scientific.data.items[0].calculation, own.data.calculation)
  assert.equal(own.data.calculation.penalty.amount, 750000)
  assert.equal(own.data.calculation.total, 4250000)
  assert.equal(own.data.penalties.length, 2)
  assert.ok(filters.every(filter => filter.month === month && filter.voidedAt === null))
})

test('mixed five and ten percent penalties sum by percent, preserving legacy entries', () => {
  const result = calculateSalary({ salary: 10000000, hours: 800 }, 0.5, { article: 5 }, [{ percent: 5 }, { percent: 10 }])
  assert.deepEqual(result.penalty, { count: 2, percent: 15, amount: 750000 })
  assert.equal(result.total, 4500000)
  assert.equal(calculateSalary({ salary: 10000000, hours: 800 }, 1, {}, [{}]).penalty.percent, 1)
})
test('new penalties reject percentages outside whole numbers from one to fifty', async () => {
  const handler = route('/teacher-salaries/:id/penalties', 'post').stack.at(-1).handle
  for (const percent of [undefined, 0, -5, 51, 1.5, '5', null]) {
    const result = await call(handler, { params: { id: teacher }, body: { month: currentSalaryMonth(), reason: 'Sabab', percent } })
    assert.equal(result.status, 400)
  }
})

test('penalties from one to fifty are accepted and added correctly', async t => {
  t.mock.method(Notification, 'create', async () => ({}))
  const handler = route('/teacher-salaries/:id/penalties', 'post').stack.at(-1).handle
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => ({ _id: teacher }) }) }))
  const saved = []
  t.mock.method(Penalty, 'create', async data => { saved.push(data); return { _id: id } })
  for (const percent of [1, 5, 10, 34, 50]) {
    const result = await call(handler, { params: { id: teacher }, user: { _id: reviewer }, body: { month: currentSalaryMonth(), reason: 'Sabab', note: 'Sabab tafsiloti', percent }, app: { locals: {} } })
    assert.equal(result.status, 201)
  }
  const result = calculateSalary({ salary: 10000000, hours: 800 }, 1, {}, saved)
  assert.equal(result.penalty.percent, 100)
  assert.equal(result.penalty.amount, 10000000)
  assert.equal(result.total, 0)
})
