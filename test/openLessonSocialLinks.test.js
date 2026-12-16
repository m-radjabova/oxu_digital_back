const test = require('node:test')
const assert = require('node:assert/strict')
const OpenLesson = require('../models/OpenLesson')
const { validateSocialLinks } = require('../utils/socialLinks')
const router = require('../routes/openLessonRoutes')
const handler = router.stack.find(layer => layer.route?.path === '/:id/report').route.stack.at(-1).handle
function call(req) { return new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }; handler(req, res, reject) }) }

test('social links accept Instagram and YouTube HTTPS links and reject misleading domains', () => {
  assert.deepEqual(validateSocialLinks({ instagram: ' https://www.instagram.com/p/123/ ', youtube: 'https://youtu.be/abc' }), { instagram: 'https://www.instagram.com/p/123/', youtube: 'https://youtu.be/abc' })
  for (const input of [{}, { instagram: 'https://instagram.com.evil.test/p/123' }, { youtube: 'http://youtube.com/watch?v=123' }, { youtube: 'https://youtube.com@evil.test/watch?v=123' }]) assert.equal(validateSocialLinks(input), null)
})

test('report rejects invalid social links before database updates', async t => {
  const update = t.mock.method(OpenLesson, 'findOneAndUpdate', async () => null)
  const result = await call({ params: { id: '507f1f77bcf86cd799439011' }, user: { _id: 'teacher' }, body: { socialLinks: { youtube: 'https://example.com/video' } } })
  assert.equal(result.status, 400)
  assert.equal(update.mock.calls.length, 0)
})
