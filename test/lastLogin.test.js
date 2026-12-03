const test = require('node:test')
const assert = require('node:assert/strict')
const bcrypt = require('bcryptjs')
const User = require('../models/User')
const { login } = require('../controllers/authController')

test('only successful login records the last login timestamp', async t => {
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-secret-for-login'
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret })
  const password = await bcrypt.hash('correct-password', 4)
  const user = { _id: '507f1f77bcf86cd799439011', name: 'Teacher', email: 'teacher@example.com', role: 'teacher', isActive: true, password }
  t.mock.method(User, 'findOne', () => ({ select: () => ({ populate: async () => user }) }))
  const update = t.mock.method(User, 'updateOne', async () => ({}))
  const response = { code: 200, status(code) { this.code = code; return this }, cookie() { return this }, json(value) { this.body = value; return this } }
  await login({ body: { email: user.email, password: 'wrong' } }, response)
  assert.equal(response.code, 401)
  assert.equal(update.mock.calls.length, 0)
  response.code = 200
  await login({ body: { email: user.email, password: 'correct-password' } }, response)
  assert.equal(response.code, 200)
  assert.equal(update.mock.calls.length, 1)
  assert.ok(update.mock.calls[0].arguments[1].$max.lastLoginAt instanceof Date)
})
