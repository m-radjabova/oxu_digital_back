const test = require('node:test')
const assert = require('node:assert/strict')
const jwt = require('jsonwebtoken')
const { requireAuth, allowRoles } = require('../middleware/auth')
const csrfOrigin = require('../middleware/csrfOrigin')
function response() { return { code: 200, status(code) { this.code = code; return this }, json(data) { this.data = data; return this } } }
test('missing, invalid and expired tokens are rejected', async () => {
  process.env.JWT_SECRET = 'test-secret'
  for (const token of ['', 'invalid', jwt.sign({ sub: '123' }, process.env.JWT_SECRET, { expiresIn: -1 })]) {
    const res = response()
    await requireAuth({ headers: { authorization: token ? `Bearer ${token}` : '' } }, res, () => assert.fail('unauthorized request passed'))
    assert.equal(res.code, 401)
  }
})
test('non-admin role cannot pass admin authorization', () => {
  const res = response()
  allowRoles('admin')({ user: { role: 'teacher' } }, res, () => assert.fail('authorization passed'))
  assert.equal(res.code, 403)
})
test('cookie mutation rejects missing or untrusted Origin', () => {
  const guard = csrfOrigin(['https://frontend.example'])
  for (const origin of [undefined, 'https://evil.example']) {
    const res = response()
    guard({ method: 'POST', headers: { cookie: 'oxu_session=invalid', origin } }, res, () => assert.fail('untrusted request passed'))
    assert.equal(res.code, 403)
  }
  let passed = false
  guard({ method: 'POST', headers: { cookie: 'oxu_session=valid', origin: 'https://frontend.example' } }, response(), () => { passed = true })
  assert.equal(passed, true)
})
test('password change increments token version and disconnects existing sockets', async (t) => {
  const bcrypt = require('bcryptjs')
  const User = require('../models/User')
  const { changePassword } = require('../controllers/authController')
  const oldHash = await bcrypt.hash('old-password', 4)
  t.mock.method(User, 'findById', () => ({ select: async () => ({ _id: 'user-id', isActive: true, password: oldHash }) }))
  const update = t.mock.method(User, 'findOneAndUpdate', async () => ({ _id: 'user-id' }))
  let disconnected = false
  const res = response()
  res.clearCookie = () => {}
  await changePassword({ body: { currentPassword: 'old-password', newPassword: 'new-password' }, user: { _id: 'user-id' }, app: { locals: { io: { in: () => ({ disconnectSockets: () => { disconnected = true } }) } } } }, res)
  assert.equal(res.code, 200)
  assert.equal(update.mock.calls[0].arguments[1].$inc.tokenVersion, 1)
  assert.equal(update.mock.calls[0].arguments[0].password, oldHash)
  assert.equal(disconnected, true)
})

test('optional session check treats missing or expired credentials as signed out', async () => {
  const { optionalAuth } = require('../middleware/auth')
  process.env.JWT_SECRET = 'test-secret'
  for (const token of ['', 'invalid', jwt.sign({ sub: '123' }, process.env.JWT_SECRET, { expiresIn: -1 })]) {
    const req = { headers: { authorization: token ? `Bearer ${token}` : '' } }
    let passed = false
    await optionalAuth(req, response(), () => { passed = true })
    assert.equal(passed, true)
    assert.equal(req.user, undefined)
  }
})

test('optional session check forwards database errors instead of hiding them', async (t) => {
  const { optionalAuth } = require('../middleware/auth')
  const User = require('../models/User')
  const failure = new Error('database unavailable')
  t.mock.method(User, 'findById', () => ({ populate: async () => { throw failure } }))
  const token = jwt.sign({ sub: '507f1f77bcf86cd799439011' }, process.env.JWT_SECRET, { expiresIn: '1m' })
  let reported
  await optionalAuth({ headers: { authorization: `Bearer ${token}` } }, response(), (error) => { reported = error })
  assert.equal(reported, failure)
})
