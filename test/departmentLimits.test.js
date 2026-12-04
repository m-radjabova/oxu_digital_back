const test = require('node:test')
const assert = require('node:assert/strict')
const Department = require('../models/Department')
const Direction = require('../models/Direction')
const User = require('../models/User')
const Article = require('../models/Article')
const router = require('../routes/departmentHeadRoutes')
const handler = router.stack.find(layer => layer.route?.path === '/limits').route.stack.at(-1).handle
function call(user) {
  return new Promise((resolve, reject) => {
    const response = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }
    handler({ user }, response, reject)
  })
}
test('limits include teacher and monthly detail without counting articles as department targets', async t => {
  let filter
  t.mock.method(Department, 'findOne', () => ({ select: async () => ({ _id: 'department', name: 'Kafedra' }) }))
  t.mock.method(Direction, 'find', () => ({ select: async () => [{ _id: 'direction' }] }))
  t.mock.method(User, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [{ _id: 'teacher', name: 'Teacher' }] }) }) }))
  const date = new Date().toISOString()
  const docs = [
    { _id: 'dgu', teacher: 'teacher', kind: 'dgu', certificateType: 'dgu', createdAt: date },
    { _id: 'patent', teacher: 'teacher', kind: 'dgu', certificateType: 'invention', createdAt: date },
    { _id: 'article', teacher: 'teacher', kind: 'article', createdAt: date },
    { _id: 'contract', teacher: 'teacher', kind: 'contract', contractAmount: 6500000, createdAt: date },
  ]
  t.mock.method(Article, 'find', query => { filter = query; return { select: () => ({ sort: () => ({ lean: async () => docs }) }) } })
  const { status, data } = await call({ managedDepartment: 'department' })
  assert.equal(status, 200)
  assert.equal(filter.department, 'department')
  assert.equal(filter.status, 'approved')
  assert.ok(filter.createdAt.$lt > filter.createdAt.$gte)
  assert.equal(data.limits.length, 5)
  assert.equal(data.limits.find(l => l.key === 'dgu').completed, 1)
  assert.equal(data.limits.find(l => l.key === 'contract').completed, 6500000)
  assert.equal(data.documents.length, 3)
  assert.equal(data.documents[0].teacherId, 'teacher')
  assert.equal(data.documents[0].createdAt, date)
  assert.deepEqual(data.teachers, [{ id: 'teacher', name: 'Teacher' }])
})
test('limits reject an inactive or missing managed department before reading documents', async t => {
  t.mock.method(Department, 'findOne', () => ({ select: async () => null }))
  const query = t.mock.method(Article, 'find', () => { throw new Error('Unexpected document query') })
  assert.equal((await call({ managedDepartment: 'missing' })).status, 403)
  assert.equal(query.mock.calls.length, 0)
})

test('limits reads teachers without waiting for document results', async t => {
  let releaseDocuments
  const docs = new Promise(resolve => { releaseDocuments = resolve })
  t.mock.method(Department, 'findOne', () => ({ select: async () => ({ _id: 'department', name: 'Kafedra' }) }))
  t.mock.method(Article, 'find', () => ({ select: () => ({ sort: () => ({ lean: () => docs }) }) }))
  t.mock.method(Direction, 'find', () => ({ select: async () => [] }))
  const teachers = t.mock.method(User, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [] }) }) }))
  const pending = call({ managedDepartment: 'department' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(teachers.mock.calls.length, 1)
  releaseDocuments([])
  assert.equal((await pending).status, 200)
})
