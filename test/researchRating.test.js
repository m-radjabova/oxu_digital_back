const test = require('node:test')
const assert = require('node:assert/strict')
const { calculateRankings, documentScores } = require('../utils/researchRating')

test('article points are awarded once per teacher and academic year', () => {
  const article = (id, teacher, createdAt, status = 'approved', department = 'a') => ({ _id: id, teacher, createdAt, reviewedAt: createdAt, status, department, kind: 'article', authorCount: 4 })
  const docs = [article('1', 't1', '2025-08-31T18:59:00Z'), article('2', 't1', '2025-08-31T19:00:00Z'), article('3', 't1', '2026-01-01T00:00:00Z', 'approved', 'b'), article('4', 't1', '2026-02-01T00:00:00Z', 'pending'), article('5', 't2', '2026-01-01T00:00:00Z'), { _id: '6', teacher: 't1', department: 'a', kind: 'book', status: 'approved', createdAt: '2026-01-01T00:00:00Z' }]
  assert.deepEqual(documentScores(docs), [0.25, 0.25, 0, 0, 0.25, 6])
  const teachers = [{ _id: 't1', name: 'A' }, { _id: 't2', name: 'B' }]
  const rankings = calculateRankings(teachers, docs)
  assert.equal(rankings[0].total, 6.5)
  assert.equal(rankings[0].counts.article, 3)
  assert.equal(calculateRankings(teachers, docs, 'b').find((row) => row.teacher._id === 't1').total, 0)
})


test('each document type earns its own points once per academic year', () => {
  const docs = []
  for (const [kind, points] of [['article', 1], ['manual', 4], ['monograph', 5], ['book', 6]]) {
    for (const [index, date] of ['2025-09-01T00:00:00Z', '2026-03-01T00:00:00Z', '2026-09-01T00:00:00Z'].entries()) {
      docs.push({ _id: `${kind}${index}`, teacher: 't1', department: 'a', kind, status: 'approved', createdAt: date, reviewedAt: date })
    }
    assert.deepEqual(documentScores(docs).slice(-3), [points, 0, points])
  }
  const row = calculateRankings([{ _id: 't1', name: 'A' }], docs)[0]
  assert.equal(row.total, 32)
  assert.deepEqual(row.counts, { article: 3, manual: 3, monograph: 3, book: 3, thesis: 0, dgu: 0, contract: 0 })
})


test('thesis limits are independent per type, teacher and academic year', () => {
  const doc = (id, type, date, teacher = 't1', status = 'approved') => ({ _id: id, kind: 'thesis', thesisType: type, teacher, department: 'd', status, createdAt: date, reviewedAt: date })
  const docs = [doc('n1', 'national', '2026-09-01'), doc('n2', 'national', '2026-10-01'), doc('i1', 'international', '2026-09-01'), doc('i2', 'international', '2026-10-01'), doc('i3', 'international', '2026-11-01'), doc('p', 'international', '2026-12-01', 't1', 'pending'), doc('new', 'international', '2027-09-01'), doc('other', 'national', '2026-10-01', 't2')]
  assert.deepEqual(documentScores(docs), [0.5, 0, 1, 1, 0, 0, 1, 0.5])
  const result = calculateRankings([{ _id: 't1', name: 'A' }, { _id: 't2', name: 'B' }], docs)
  assert.equal(result[0].scores.thesis, 3.5)
  assert.equal(result[1].scores.thesis, 0.5)
})


test('all document scores are divided by total authors, including the primary author', () => {
  const { documentScore } = require('../utils/researchRating')
  assert.equal(documentScore({ kind: 'book', authorCount: 3 }), 2)
  assert.equal(documentScore({ kind: 'monograph', authorCount: 3 }), 1.67)
  assert.equal(documentScore({ kind: 'article', authorCount: 4 }), 0.25)
  assert.equal(documentScore({ kind: 'thesis', thesisType: 'national', authorCount: 2 }), 0.25)
  assert.equal(documentScore({ kind: 'book' }), 6)
  assert.equal(documentScore({ kind: 'book', authorCount: 0 }), 6)
})

test('DGU earns 2 points once per teacher and academic year', () => {
  const { documentScores } = require('../utils/researchRating')
  const docs = [
    { _id: '1', teacher: 't', kind: 'dgu', certificateType: 'dgu', status: 'approved', authorCount: 3, createdAt: '2026-10-01', reviewedAt: '2026-10-02' },
    { _id: '2', teacher: 't', kind: 'dgu', certificateType: 'dgu', status: 'approved', authorCount: 1, createdAt: '2026-11-01', reviewedAt: '2026-11-02' },
    { _id: '3', teacher: 't', kind: 'dgu', certificateType: 'dgu', status: 'approved', authorCount: 1, createdAt: '2027-10-01', reviewedAt: '2027-10-02' },
    { _id: '4', teacher: 't', kind: 'dgu', certificateType: 'invention', status: 'approved', authorCount: 1, createdAt: '2026-09-01', reviewedAt: '2026-09-02' },
  ]
  assert.deepEqual(documentScores(docs), [2, 0, 2, 0])
})
