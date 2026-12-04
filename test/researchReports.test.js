const test = require('node:test')
const assert = require('node:assert/strict')
const Article = require('../models/Article')
const User = require('../models/User')
const { documentPage, myRating, invalidateResearchReports } = require('../services/researchReports')

test('pages bound detail reads while filtering and counting across the catalog', async t => {
  invalidateResearchReports()
  const rows = Array.from({length: 24}, (_, i) => ({
    _id: String(i), documentName: 'Document ' + i, teacher: { _id: 'teacher', name: 'Teacher' },
    createdAt: new Date('2026-10-01'), kind: 'book', status: 'pending',
  }))
  let scans = 0
  t.mock.method(Article, 'find', filter => {
    if (filter) {
      assert.ok(filter._id.$in.length <= 10)
      const docs = rows.filter(row => filter._id.$in.includes(row._id)).map(row => ({ _id: row._id, toJSON: () => row }))
      docs.populate = () => docs
      return docs
    }
    scans++
    return { select() { return this }, populate() { return this }, sort() { return this }, lean: async () => rows }
  })
  const query = { page: 2, limit: 10, min: 0, max: Infinity, year: 'all', department: 'all', kind: 'all', status: 'pending' }
  const page = await documentPage(query)
  assert.equal(page.total, 24)
  assert.equal(page.items[0]._id, '10')
  assert.equal(page.counts.pending, 24)
  const filtered = await documentPage({ ...query, search: 'Document 23' })
  assert.equal(filtered.page, 1)
  assert.equal(filtered.items[0]._id, '23')
  assert.equal(scans, 1)
})

test('concurrent rating reads share calculations and invalidation picks up new input', async t => {
  invalidateResearchReports()
  let scans = 0
  t.mock.method(User, 'find', () => ({ select() { return this }, populate() { return this }, lean: async () => [{ _id: 'teacher', name: 'Teacher', directions: [] }] }))
  t.mock.method(Article, 'find', () => ({ select() { return this }, lean: async () => { scans++; return [] } }))
  const [one, two] = await Promise.all([myRating('teacher'), myRating('teacher')])
  assert.equal(one.university.rank, 1)
  assert.deepEqual(one, two)
  assert.equal(scans, 1)
  invalidateResearchReports()
  await myRating('teacher')
  assert.equal(scans, 2)
})
