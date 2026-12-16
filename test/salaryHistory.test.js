const test = require('node:test')
const assert = require('node:assert/strict')
const Snapshot = require('../models/SalarySnapshot')
const router = require('../routes/researchRoutes')
const { currentSalaryMonth } = require('../services/salaryHistory')
const handler = path => router.stack.find(layer => layer.route?.path === path && layer.route.methods.get).route.stack.at(-1).handle
function call(fn, req) { return new Promise((resolve, reject) => fn(req, { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ code: this.code, data }) } }, reject)) }
test('month boundary follows Tashkent', () => {
  assert.equal(currentSalaryMonth(new Date('2026-12-31T18:59:59Z')), '2026-12')
  assert.equal(currentSalaryMonth(new Date('2026-12-31T19:00:00Z')), '2027-01')
})
test('past salary is read from the teacher-specific archived record', async t => {
  let filter
  t.mock.method(Snapshot, 'findOne', query => { filter = query; return { lean: async () => ({ capturedAt: new Date('2020-01-20'), teacherView: { month: '2020-01', calculation: { total: 12345 }, position: { salary: 10000 } } }) } })
  const result = await call(handler('/my-article-bonus'), { query: { month: '2020-01' }, user: { _id: '507f1f77bcf86cd799439011', employmentShare: 99 } })
  assert.deepEqual(filter, { teacher: '507f1f77bcf86cd799439011', month: '2020-01' })
  assert.equal(result.data.calculation.total, 12345)
  assert.equal(result.data.history, true)
})
test('missing past history is not recreated using current salary data', async t => {
  t.mock.method(Snapshot, 'findOne', () => ({ lean: async () => null }))
  const result = await call(handler('/my-article-bonus'), { query: { month: '2020-01' }, user: { _id: '507f1f77bcf86cd799439011' } })
  assert.equal(result.code, 404)
})
test('scientific historical view reads captured teacher records', async t => {
  t.mock.method(Snapshot, 'find', () => ({ sort: () => ({ lean: async () => [{ scientificView: { id: 'teacher', calculation: { total: 987 } }, capturedAt: new Date('2020-01-25') }] }) }))
  const result = await call(handler('/teacher-salaries'), { query: { month: '2020-01' } })
  assert.equal(result.data.history, true)
  assert.equal(result.data.items[0].calculation.total, 987)
})
test('capture stores teacher and scientific views from the same calculation', async t => {
  const { captureCurrentSalary } = require('../services/salaryHistory')
  const Article = require('../models/Article')
  const OpenLesson = require('../models/OpenLesson')
  const layer = router.stack.find(entry => entry.route?.path === '/teacher-salaries' && entry.route.methods.get).route.stack.at(-1)
  t.mock.method(layer, 'handle', async (_req, res) => res.json({ items: [{ id: '507f1f77bcf86cd799439011', name: 'A', position: { salary: 100 }, employmentShare: 1, percentages: { article: 5, openLesson: 0, social: 0 }, calculation: { total: 105 } }] }))
  t.mock.method(Article, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [] }) }) }))
  t.mock.method(OpenLesson, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  for (const Model of [require('../models/SocialSubmission'), require('../models/MentorshipSession'), require('../models/TeacherMonthlyBonus')]) t.mock.method(Model, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  let saved
  t.mock.method(Snapshot, 'updateOne', async (filter, update) => { saved = { filter, update } })
  await captureCurrentSalary()
  assert.equal(saved.filter.month, currentSalaryMonth())
  assert.equal(saved.update.$set.teacherView.calculation.total, 105)
  assert.deepEqual(saved.update.$set.teacherView.calculation, saved.update.$set.scientificView.calculation)
})
