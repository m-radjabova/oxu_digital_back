const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const CalendarEvent = require('../models/CalendarEvent')
const Notification = require('../models/Notification')
const router = require('../routes/workspaceRoutes')
function handler(path, method) { return router.stack.find((x) => x.route?.path === path && x.route.methods[method]).route.stack.at(-1).handle }
function call(fn, req) { return new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }); return this }, end() { resolve({ status: this.code }) } }; fn(req, res, reject) }) }
test('calendar validates event and binds it to the authenticated owner', async (t) => {
  const owner = new mongoose.Types.ObjectId(); const create = t.mock.method(CalendarEvent, 'create', async (data) => data)
  const req = { user: { _id: owner }, body: { title: '  Konferensiya  ', date: '2026-12-01', type: 'conference', description: 'Izoh', owner: new mongoose.Types.ObjectId() } }
  const result = await call(handler('/calendar', 'post'), req)
  assert.equal(result.status, 201); assert.equal(result.data.title, 'Konferensiya'); assert.equal(result.data.owner, owner)
  assert.equal((await call(handler('/calendar', 'post'), { ...req, body: { ...req.body, date: '2026-02-30' } })).status, 400)
  assert.equal(create.mock.calls.length, 1)
})
test('reading notifications is restricted to the recipient', async (t) => {
  const user = new mongoose.Types.ObjectId(), id = new mongoose.Types.ObjectId()
  const update = t.mock.method(Notification, 'findOneAndUpdate', async () => null)
  const result = await call(handler('/notifications/:id/read', 'patch'), { user: { _id: user }, params: { id: String(id) } })
  assert.equal(result.status, 404); assert.equal(update.mock.calls[0].arguments[0].recipient, user)
})
