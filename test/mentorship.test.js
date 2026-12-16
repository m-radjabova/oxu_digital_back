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

test('admin can access mentorship assignment endpoints while teachers cannot', async () => {
  for (const [path, method] of [['/groups', 'get'], ['/teachers', 'get'], ['/groups/:id', 'put']]) {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route
    const guard = route.stack[0].handle
    let adminStatus = 200
    let adminContinued = false
    guard({ user: { role: 'admin' } }, { status(code) { adminStatus = code; return this }, json() {} }, () => { adminContinued = true })
    assert.equal(adminContinued, true, `admin should access ${method.toUpperCase()} ${path}`)
    assert.equal(adminStatus, 200)

    let teacherStatus = 200
    let teacherContinued = false
    guard({ user: { role: 'teacher' } }, { status(code) { teacherStatus = code; return this }, json() {} }, () => { teacherContinued = true })
    assert.equal(teacherContinued, false)
    assert.equal(teacherStatus, 403)
  }
})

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

const Session = require('../models/MentorshipSession')
const Notification = require('../models/Notification')
function sessionCall(path, method, req) {
  const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route
  return new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }; route.stack.at(-1).handle(req, res, reject) })
}
test('report requires a real Telegram message link and a permitted started session', async t => {
  let called = false
  t.mock.method(Session, 'findOne', () => { called = true; return { lean: async () => null } })
  const base = { params: { id }, user: { _id: id }, body: { present: 5, note: 'Dars o‘tdi', telegramUrl: 'https://evil.example/x/1' } }
  assert.equal((await sessionCall('/sessions/:id/report', 'post', base)).status, 400)
  assert.equal(called, false)
  base.body.telegramUrl = 'https://t.me/testgroup/123'
  assert.equal((await sessionCall('/sessions/:id/report', 'post', base)).status, 400)
  assert.equal(called, true)
})
test('scientific approval moves pending to permitted and report review to approved', async t => {
  let status = 'pending'; let updates = []
  t.mock.method(Session, 'findById', () => ({ lean: async () => ({ _id: id, status }) }))
  t.mock.method(Session, 'findOneAndUpdate', async (filter, update) => { updates.push({ filter, update }); status = update.$set.status; return { teacher: id, groupName: 'Guruh', topic: 'Mavzu' } })
  t.mock.method(Notification, 'create', async () => ({}))
  const req = { params: { id }, user: { _id: id }, body: { action: 'approve' } }
  assert.equal((await sessionCall('/sessions/:id/decision', 'patch', req)).status, 200)
  assert.equal(status, 'permitted')
  assert.equal(updates[0].update.$set.reportReviewedAt, undefined)
  status = 'report_review'
  assert.equal((await sessionCall('/sessions/:id/decision', 'patch', req)).status, 200)
  assert.equal(status, 'approved')
  assert.ok(updates[1].update.$set.reportReviewedAt instanceof Date)
  assert.equal((await sessionCall('/sessions/:id/decision', 'patch', req)).status, 409)
})
test('rejecting a report returns it to permitted and requires a reason', async t => {
  t.mock.method(Session, 'findById', () => ({ lean: async () => ({ _id: id, status: 'report_review' }) }))
  let update
  t.mock.method(Session, 'findOneAndUpdate', async (_filter, value) => { update = value; return { teacher: id, groupName: 'G', topic: 'T' } })
  t.mock.method(Notification, 'create', async () => ({}))
  const req = { params: { id }, user: { _id: id }, body: { action: 'reject', note: '' } }
  assert.equal((await sessionCall('/sessions/:id/decision', 'patch', req)).status, 400)
  req.body.note = 'Havolani tekshiring'
  assert.equal((await sessionCall('/sessions/:id/decision', 'patch', req)).status, 200)
  assert.equal(update.$set.status, 'permitted')
  assert.equal(update.$set.reportReviewedAt, undefined)
})
