const test = require('node:test')
const assert = require('node:assert/strict')
const User = require('../models/User')
const { updateUser } = require('../controllers/userController')

function response() { return { code: 200, status(code) { this.code = code; return this }, json(data) { this.body = data; return this } } }
test('admin can update a teacher’s employment share and invalid values are rejected', async t => {
  t.mock.method(require('mongoose'), 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }))
  t.mock.method(require('../models/AcademicPositionCatalog'), 'findOneAndUpdate', async () => ({ items: [] }))
  t.mock.method(require('../models/Lesson'), 'find', () => ({ select() { return this }, session() { return this }, lean: async () => [] }))
  const user = { _id: '507f1f77bcf86cd799439011', role: 'teacher', name: 'Teacher', email: 't@example.com', directions: ['direction'], subjects: [], isActive: true, async save() {}, async populate() {} }
  t.mock.method(User, 'findById', async () => user)
  t.mock.method(User, 'exists', async () => false)
  const req = { params: { id: user._id }, body: { name: user.name, email: user.email, role: 'teacher', employmentShare: 0.5 } }
  const res = response()
  await updateUser(req, res)
  assert.equal(user.employmentShare, 0.5)
  assert.equal(res.body.employmentShare, 0.5)
  req.body.employmentShare = -1
  const invalid = response()
  await updateUser(req, invalid)
  assert.equal(invalid.code, 400)
  assert.equal(user.employmentShare, 0.5)
})
