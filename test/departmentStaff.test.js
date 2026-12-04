const test = require('node:test')
const assert = require('node:assert/strict')
const Department = require('../models/Department')
const Direction = require('../models/Direction')
const User = require('../models/User')
const Lesson = require('../models/Lesson')
const router = require('../routes/departmentHeadRoutes')
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack.at(-1).handle
function call(path, req) {
  return new Promise((resolve, reject) => {
    const response = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }
    handler(path)({ user: { managedDepartment: 'department' }, query: {}, params: {}, ...req }, response, reject)
  })
}
function scope(t) {
  t.mock.method(Department, 'findOne', () => ({ select: () => ({ lean: async () => ({ _id: 'department', name: 'Kafedra' }) }) }))
  t.mock.method(Direction, 'find', () => ({ select: () => ({ lean: async () => [{ _id: 'direction' }] }) }))
}
test('staff workload includes only the selected semester and uses academic hours', async t => {
  scope(t)
  let filter
  t.mock.method(User, 'find', query => { filter = query; return { select: () => ({ sort: () => ({ lean: async () => [{ _id: 'teacher', name: 'Teacher', email: 't@example.com' }] }) }) } })
  let pipeline
  t.mock.method(Lesson, 'aggregate', query => { pipeline = query; return Promise.resolve([{ _id: 'teacher', total: 3, lecture: 3 }]) })
  const result = await call('/staff', { query: { year: '2026', semester: 'fall' } })
  assert.deepEqual(filter.directions.$in, ['direction'])
  assert.equal(pipeline[0].$match.weekStart.$lt, '2027-02-01')
  assert.equal(pipeline[2].$match.lessonDate.$lt.toISOString(), '2027-02-01T00:00:00.000Z')
  assert.equal(result.data.teachers[0].total, 3)
  assert.equal(result.data.teachers[0].lecture, 3)
})
test('schedule does not expose another department’s teacher', async t => {
  scope(t)
  let filter
  t.mock.method(User, 'findOne', query => { filter = query; return { select: () => ({ lean: async () => null }) } })
  const lessonQuery = t.mock.method(Lesson, 'find', () => { throw new Error('Unexpected schedule query') })
  const result = await call('/staff/:id/schedule', { params: { id: '507f1f77bcf86cd799439011' } })
  assert.equal(result.status, 404)
  assert.deepEqual(filter.directions.$in, ['direction'])
  assert.equal(lessonQuery.mock.calls.length, 0)
})

test('staff starts direction lookup while department validation is still pending', async t => {
  let releaseDepartment
  const department = new Promise(resolve => { releaseDepartment = resolve })
  t.mock.method(Department, 'findOne', () => ({ select: () => ({ lean: () => department }) }))
  const directions = t.mock.method(Direction, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  const teachers = t.mock.method(User, 'find', () => { throw new Error('Must validate department before reading staff') })
  const pending = call('/staff', {})
  assert.equal(directions.mock.calls.length, 1)
  assert.deepEqual(directions.mock.calls[0].arguments[0], { department: 'department' })
  releaseDepartment(null)
  assert.equal((await pending).status, 403)
  assert.equal(teachers.mock.calls.length, 0)
})
