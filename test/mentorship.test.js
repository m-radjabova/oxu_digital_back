const test = require('node:test')
const assert = require('node:assert/strict')
const Group = require('../models/Group')
const User = require('../models/User')
const Direction = require('../models/Direction')
const Department = require('../models/Department')
const router = require('../routes/mentorshipRoutes')
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack.at(-1).handle
function call(path, req) { return new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }; handler(path)(req, res, reject) }) }
const id = '507f1f77bcf86cd799439011'

test('teacher sees students only in their assigned active groups', async t => {
  let groupFilter; let studentFilter
  t.mock.method(Group, 'find', filter => { groupFilter = filter; return { select: () => ({ populate: () => ({ sort: () => ({ lean: async () => [{ _id: 'g1', name: 'Group', year: 1 }] }) }) }) } })
  t.mock.method(User, 'find', filter => { studentFilter = filter; return { select: () => ({ sort: () => ({ lean: async () => [{ _id: 's1', name: 'Student', email: 's@example.com', group: 'g1' }] }) }) } })
  const result = await call('/my-groups', { user: { _id: id } })
  assert.equal(groupFilter.mentor, id)
  assert.equal(groupFilter.isActive, true)
  assert.deepEqual(studentFilter.group.$in, ['g1'])
  assert.equal(studentFilter.isActive, true)
  assert.equal(result.data[0].students[0].name, 'Student')
})
test('cannot assign a teacher outside the selected department', async t => {
  const group = { save: t.mock.fn() }
  t.mock.method(Group, 'findOne', () => ({ select: async () => group }))
  t.mock.method(Department, 'findOne', () => ({ select: () => ({ lean: async () => ({ _id: id }) }) }))
  t.mock.method(Direction, 'find', () => ({ select: () => ({ lean: async () => [{ _id: 'direction' }] }) }))
  let filter
  t.mock.method(User, 'findOne', query => { filter = query; return { select: () => ({ lean: async () => null }) } })
  const result = await call('/groups/:id', { params: { id }, body: { teacherId: id, departmentId: id } })
  assert.equal(result.status, 400)
  assert.deepEqual(filter.$or[0].directions.$in, ['direction'])
  assert.equal(group.save.mock.calls.length, 0)
})
