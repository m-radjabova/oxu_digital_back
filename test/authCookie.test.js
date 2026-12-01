const test = require('node:test')
const assert = require('node:assert/strict')
const { cookieOptions, readAuthCookie } = require('../utils/authCookie')
const { logout } = require('../controllers/authController')

test('session cookie is HttpOnly and remember controls persistence', () => {
  assert.equal(cookieOptions().httpOnly, true)
  assert.equal(cookieOptions().maxAge, 12 * 60 * 60 * 1000)
  assert.equal(cookieOptions(false).maxAge, undefined)
  assert.equal(readAuthCookie('other=x; oxu_session=abc.def; foo=y'), 'abc.def')
  assert.equal(readAuthCookie('oxu_session=%invalid'), null)
})

test('logout clears the authentication cookie using matching scope', () => {
  let cleared
  const res = { clearCookie(name, options) { cleared = { name, options } }, status(code) { assert.equal(code, 204); return this }, end() {} }
  logout({}, res)
  assert.equal(cleared.name, 'oxu_session')
  assert.equal(cleared.options.path, '/')
  assert.equal(cleared.options.sameSite, cookieOptions().sameSite)
})
