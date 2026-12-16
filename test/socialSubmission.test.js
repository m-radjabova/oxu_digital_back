const test = require('node:test')
const assert = require('node:assert/strict')
const Submission = require('../models/SocialSubmission')
const router = require('../routes/socialSubmissionRoutes')
const route = (path, method) => router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route
const invoke = (handler, req) => new Promise((resolve, reject) => handler(req, { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ code: this.code, data }) } }, reject))
test('teacher submits a platform-specific link without an open lesson', async t => {
  const create = t.mock.method(Submission, 'create', async data => ({ ...data, id: 'new' }))
  const handler = route('/', 'post').stack.at(-1).handle
  const req = { user: { _id: 'teacher' }, body: { platform: 'youtube', url: 'https://youtu.be/example' }, app: { locals: {} } }
  assert.equal((await invoke(handler, req)).code, 201)
  assert.equal(create.mock.calls[0].arguments[0].teacher, 'teacher')
  assert.equal((await invoke(handler, { ...req, body: { platform: 'instagram', url: 'https://youtu.be/example' } })).code, 400)
})
test('only scientific department may review and rejection requires a reason', async () => {
  const review = route('/:id/review', 'patch')
  let status
  review.stack[0].handle({ user: { role: 'teacher' } }, { status(n) { status = n; return this }, json() {} }, () => {})
  assert.equal(status, 403)
  const result = await invoke(review.stack.at(-1).handle, { params: { id: '507f1f77bcf86cd799439011' }, body: { status: 'rejected' } })
  assert.equal(result.code, 400)
})
test('list validates pagination before querying the database', async () => {
  const handler = route('/', 'get').stack.at(-1).handle
  for (const query of [{ limit: '1000' }, { page: '0' }, { page: '1.5' }, { status: 'invalid' }, { search: {} }]) {
    assert.equal((await invoke(handler, { user: { role: 'scientific_department' }, query })).code, 400)
  }
})
test('list limits results, uses stable ordering and scopes teacher data', async t => {
  let filter; let skipped; let limited; let sort
  const chain = { select() { return this }, populate() { return this }, sort(value) { sort = value; return this }, skip(value) { skipped = value; return this }, limit(value) { limited = value; return this }, async lean() { return [{ _id: 'row', status: 'pending' }] } }
  t.mock.method(Submission, 'find', value => { filter = value; return chain })
  t.mock.method(Submission, 'countDocuments', async () => 25)
  t.mock.method(Submission, 'aggregate', async () => [{ _id: 'pending', count: 25 }])
  const handler = route('/', 'get').stack.at(-1).handle
  const result = await invoke(handler, { user: { role: 'teacher', _id: '507f1f77bcf86cd799439011' }, query: { page: '2', limit: '10', status: 'pending' } })
  assert.equal(filter.teacher, '507f1f77bcf86cd799439011')
  assert.equal(filter.status, 'pending')
  assert.equal(skipped, 10); assert.equal(limited, 10)
  assert.deepEqual(sort, { createdAt: -1, _id: -1 })
  assert.equal(result.data.pages, 3); assert.equal(result.data.counts.all, 25)
  const last = await invoke(handler, { user: { role: 'scientific_department' }, query: { page: '99', limit: '20' } })
  assert.equal(last.data.page, 2); assert.equal(skipped, 20)
})
