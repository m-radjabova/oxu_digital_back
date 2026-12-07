const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const Subject = require('../models/Subject')
const Direction = require('../models/Direction')
const Group = require('../models/Group')
const { createSubjectVariants } = require('../controllers/subjectController')
const dir1 = '507f1f77bcf86cd799439011'
const dir2 = '507f1f77bcf86cd799439012'
const group = '507f1f77bcf86cd799439013'
const base = { name: 'Algoritmlar', code: 'AL101', course: 1, semester: 1 }
function response() { return { statusCode: 200, status(n) { this.statusCode = n; return this }, json(v) { this.body = v; return this } } }
function hours(lecture) { return { lecture, practice: 0, lab: 0, independent: 0 } }
test('variants retain separate hours and credits and are saved in one transaction', async t => {
  t.mock.method(Direction, 'exists', async () => true)
  t.mock.method(Subject, 'distinct', async () => [])
  let inserted
  t.mock.method(Subject, 'create', async (values, opts) => { assert.ok(opts.session); inserted = values; return values.map(v => ({ ...v, populate: async function () { return { populate: async () => v } } })) })
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }))
  const res = response()
  await createSubjectVariants({ body: { common: base, variants: [{ directionId: dir1, educationForm: 'full-time', hours: hours(90) }, { directionId: dir2, educationForm: 'evening', hours: hours(120) }] } }, res)
  assert.equal(res.statusCode, 201)
  assert.deepEqual(inserted.map(v => [v.direction, v.educationForm, v.hours.lecture, v.credits]), [[dir1, 'full-time', 90, 3], [dir2, 'evening', 120, 4]])
})
test('duplicate variants are rejected before insertion', async t => {
  t.mock.method(Direction, 'exists', async () => true)
  const create = t.mock.method(Subject, 'create', async () => {})
  const item = { directionId: dir1, hours: hours(90) }
  const res = response()
  await createSubjectVariants({ body: { common: base, variants: [item, item] } }, res)
  assert.equal(res.statusCode, 400)
  assert.equal(create.mock.calls.length, 0)
})
test('group education form must match the variant', async t => {
  t.mock.method(Direction, 'exists', async () => true)
  t.mock.method(Group, 'find', () => ({ select: () => ({ lean: async () => [{ _id: group, direction: dir1, year: 1, isActive: true, educationForm: 'evening' }] }) }))
  const res = response()
  await createSubjectVariants({ body: { common: base, variants: [{ directionId: dir1, educationForm: 'full-time', groupIds: [group], hours: hours(90) }] } }, res)
  assert.equal(res.statusCode, 400)
  assert.match(res.body.message, /ta’lim shakli/)
})
