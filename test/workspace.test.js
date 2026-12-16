const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const CalendarEvent = require('../models/CalendarEvent')
const Lesson = require('../models/Lesson')
const Catalog = require('../models/AcademicPositionCatalog')
const TeacherAvailability = require('../models/TeacherAvailability')
const { listTeacherAvailability } = require('../controllers/teacherAvailabilityController')
const Notification = require('../models/Notification')
const router = require('../routes/workspaceRoutes')
function handler(path, method) { return router.stack.find((x) => x.route?.path === path && x.route.methods[method]).route.stack.at(-1).handle }
function call(fn, req) { return new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }); return this }, end() { resolve({ status: this.code }) } }; fn(req, res, reject) }) }
test('calendar validates event and binds it to the authenticated owner', async (t) => {
  const owner = new mongoose.Types.ObjectId(); const create = t.mock.method(CalendarEvent, 'create', async (data) => data)
  const req = { user: { _id: owner }, body: { title: '  Konferensiya  ', date: '2099-12-01', type: 'conference', description: 'Izoh', owner: new mongoose.Types.ObjectId() } }
  const result = await call(handler('/calendar', 'post'), req)
  assert.equal(result.status, 201); assert.equal(result.data.title, 'Konferensiya'); assert.equal(result.data.owner, owner)
  assert.equal((await call(handler('/calendar', 'post'), { ...req, body: { ...req.body, date: '2026-02-30' } })).status, 400)
  assert.equal((await call(handler('/calendar', 'post'), { ...req, body: { ...req.body, date: '2000-01-01' } })).status, 400)
  assert.equal((await call(handler('/calendar', 'post'), { ...req, body: { ...req.body, date: require('../utils/week').getTodayDateKey() } })).status, 400)
  assert.equal(create.mock.calls.length, 1)
})
test('a scheduled event reserves its period and refuses an existing lesson', async t => {
  const owner = new mongoose.Types.ObjectId()
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }))
  t.mock.method(Catalog, 'findOneAndUpdate', async () => ({}))
  let conflict = true
  t.mock.method(Lesson, 'exists', filter => ({ session: async () => { assert.equal(filter.dayOfWeek, 1); assert.equal(filter.period, 2); return conflict } }))
  t.mock.method(CalendarEvent, 'exists', () => ({ session: async () => false }))
  const create = t.mock.method(CalendarEvent, 'create', async ([data]) => [data])
  const req = { user: { _id: owner, role: 'teacher' }, body: { title: 'Tadbir', date: '2099-12-07', type: 'conference', period: 2 } }
  assert.equal((await call(handler('/calendar', 'post'), { ...req, body: { ...req.body, period: null } })).status, 400)
  assert.equal((await call(handler('/calendar', 'post'), req)).status, 409)
  assert.equal(create.mock.calls.length, 0)
  conflict = false
  const saved = await call(handler('/calendar', 'post'), req)
  assert.equal(saved.status, 201)
  assert.equal(saved.data.period, 2)
  assert.equal(saved.data.owner, owner)
})
test('admin sees event slots without private event details', async t => {
  const owner = new mongoose.Types.ObjectId()
  t.mock.method(TeacherAvailability, 'find', () => ({ sort() { return this }, populate() { return this }, lean: async () => [] }))
  t.mock.method(CalendarEvent, 'find', () => ({ select() { return this }, populate() { return this }, lean: async () => [{ _id: new mongoose.Types.ObjectId(), owner: { _id: owner, name: 'Ustoz', email: 'u@example.test' }, date: '2099-12-07', period: 2, title: 'Maxfiy tadbir' }] }))
  const result = await call(listTeacherAvailability, { user: { role: 'admin' }, query: { weekStart: '2099-12-07' } })
  assert.equal(result.data[0].kind, 'event')
  assert.equal(result.data[0].dayOfWeek, 1)
  assert.equal(result.data[0].period, 2)
  assert.equal(result.data[0].title, undefined)
})
test('reading notifications is restricted to the recipient', async (t) => {
  const user = new mongoose.Types.ObjectId(), id = new mongoose.Types.ObjectId()
  const update = t.mock.method(Notification, 'findOneAndUpdate', async () => null)
  const result = await call(handler('/notifications/:id/read', 'patch'), { user: { _id: user }, params: { id: String(id) } })
  assert.equal(result.status, 404); assert.equal(update.mock.calls[0].arguments[0].recipient, user)
})
test('marking all notifications read is limited to the current recipient', async (t) => {
  const user = new mongoose.Types.ObjectId()
  const update = t.mock.method(Notification, 'updateMany', async () => ({ modifiedCount: 3 }))
  const result = await call(handler('/notifications/read-all', 'patch'), { user: { _id: user } })
  assert.equal(result.data.updated, 3)
  assert.deepEqual(update.mock.calls[0].arguments[0], { recipient: user, readAt: null })
  assert.ok(update.mock.calls[0].arguments[1].$set.readAt instanceof Date)
})
test('notification listing removes read items older than 24 hours', async (t) => {
  const user = new mongoose.Types.ObjectId()
  const remove = t.mock.method(Notification, 'deleteMany', async () => ({ deletedCount: 1 }))
  t.mock.method(Notification, 'find', () => ({
    sort() { return this },
    limit() { return this },
    lean: async () => [],
  }))
  t.mock.method(Notification, 'countDocuments', async () => 0)

  const result = await call(handler('/notifications', 'get'), { user: { _id: user, role: 'admin' } })
  const filter = remove.mock.calls[0].arguments[0]
  assert.equal(result.data.items.length, 0)
  assert.equal(filter.recipient, user)
  assert.equal(filter.readAt.$ne, null)
  assert.ok(filter.readAt.$lte instanceof Date)
  assert.ok(Date.now() - filter.readAt.$lte.getTime() >= 24 * 60 * 60 * 1000)
})
test('notification read timestamps have a 24-hour TTL index', () => {
  const ttlIndex = Notification.schema.indexes().find(([fields]) => fields.readAt === 1)
  assert.ok(ttlIndex)
  assert.equal(ttlIndex[1].expireAfterSeconds, 24 * 60 * 60)
})
