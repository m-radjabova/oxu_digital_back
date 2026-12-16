const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const Catalog = require('../models/AcademicPositionCatalog')
const User = require('../models/User')
const Lesson = require('../models/Lesson')
const router = require('../routes/academicPositionRoutes')
const { currentAcademicYear } = require('../utils/teacherWorkload')
const route = method => router.stack.find(layer => layer.route?.methods[method])?.route
function call(method, body, params = {}) {
  return new Promise((resolve, reject) => route(method).stack.at(-1).handle({ body, params }, { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ code: this.code, data }) } }, reject))
}
const position = { value: 'custom', label: 'Yangi lavozim', salary: 10000000, hours: 600 }
test('only administrators may create or update catalog rows', () => {
  for (const method of ['post', 'put']) for (const role of ['teacher', 'department_head', 'student', 'scientific_department']) {
    let status
    route(method).stack[0].handle({ user: { role } }, { status(code) { status = code; return this }, json() {} }, () => assert.fail('must deny'))
    assert.equal(status, 403)
  }
})
test('malformed, negative and excessive-precision tariff values are rejected before persistence', async () => {
  for (const body of [{ ...position, salary: -1 }, { ...position, hours: 0.001 }, { ...position, value: '__proto__' }, { ...position, label: '' }, { ...position, salary: '1000' }, { ...position, tariffShare: 0 }, { ...position, tariffShare: 0.125 }]) assert.equal((await call('post', body)).code, 400)
})
test('tariff share is persisted and scales salary and annual hours', async t => {
  const catalog = { items: [], async save() {} }
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }))
  t.mock.method(Catalog, 'findOneAndUpdate', async () => catalog)
  t.mock.method(User, 'find', () => ({ session: async () => [] }))
  const result = await call('post', { ...position, tariffShare: 0.5 })
  assert.equal(result.data.tariffShare, 0.5)
  assert.equal(catalog.items[0].tariffShare, 0.5)
  const calculated = require('../utils/salary').calculateSalary(catalog.items[0], 1, {})
  assert.equal(calculated.base, 20000000)
  assert.equal(calculated.hours, 1200)
})
test('admin creates a custom type without replacing existing rows', async t => {
  const catalog = { items: [{ ...position, value: 'old' }], async save() {} }
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }))
  t.mock.method(Catalog, 'findOneAndUpdate', async () => catalog)
  t.mock.method(User, 'find', () => ({ session: async () => [] }))
  const result = await call('post', position)
  assert.equal(result.code, 201)
  assert.deepEqual(catalog.items.map(item => item.value), ['old', 'custom'])
  assert.deepEqual(result.data, position)
  assert.equal((await call('post', position)).code, 409)
})
test('catalog reduction below an assigned teacher annual schedule is refused without saving', async t => {
  let saves = 0
  const catalog = { items: [position], async save() { saves++ } }
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }))
  t.mock.method(Catalog, 'findOneAndUpdate', async () => catalog)
  t.mock.method(User, 'find', () => ({ session: async () => [{ _id: 'teacher', name: 'Teacher', academicPosition: 'custom', employmentShare: 1 }] }))
  t.mock.method(Lesson, 'find', () => ({ select() { return this }, session() { return this }, lean: async () => [{ weekStart: `${currentAcademicYear()}-09-01`, dayOfWeek: 1, academicHours: 400 }] }))
  const result = await call('put', { ...position, hours: 300 }, { value: 'custom' })
  assert.equal(result.code, 409)
  assert.match(result.data.message, /400 soat/)
  assert.equal(saves, 0)
})
