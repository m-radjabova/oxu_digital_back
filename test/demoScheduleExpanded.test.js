const test = require('node:test')
const assert = require('node:assert/strict')
const { buildDemoAssignments } = require('../utils/demoSchedule')

test('demo schedule fills three lessons per day without duplicates and is repeatable', () => {
  const groups = [{ _id: 'g1', name: 'Demo', direction: 'd1' }]
  const teachers = [{ _id: 't1', directions: ['d1'], subjects: ['s1'] }]
  const subjects = [{ _id: 's1' }]
  const rooms = [{ _id: 'r1', kind: 'multi', number: '1', building: { name: 'Bino' } }]
  const args = { groups, teachers, subjects, rooms, weekStarts: ['2026-11-30'] }
  const lessons = buildDemoAssignments(args)
  assert.equal(lessons.length, 15)
  assert.equal(new Set(lessons.map(x => `${x.dayOfWeek}:${x.period}`)).size, 15)
  assert.deepEqual(new Set(lessons.map(x => x.type)), new Set(['lecture', 'practice', 'lab']))
  assert.equal(buildDemoAssignments({ ...args, existingLessons: lessons }).length, 0)
})

test('demo schedule respects rooms occupied by unrelated lessons', () => {
  const args = { groups: [{ _id: 'g1', name: 'Demo' }], teachers: [{ _id: 't1' }], subjects: [{ _id: 's1' }], rooms: [{ _id: 'r1', kind: 'multi', number: '1', building: { name: 'Bino' } }], weekStarts: ['2026-11-30'], existingLessons: [{ groups: ['other'], teacher: 'other', weekStart: '2026-11-30', dayOfWeek: 1, period: 1, roomId: 'r1' }] }
  assert.ok(buildDemoAssignments(args).every(x => x.dayOfWeek !== 1 || x.period !== 1))
})
