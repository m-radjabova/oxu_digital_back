const test = require('node:test')
const assert = require('node:assert/strict')
const { attendanceWindow } = require('../utils/attendanceWindow')

test('attendance opens exactly at lesson start and closes at its end in Tashkent', () => {
  const state = (time) => attendanceWindow('2026-11-23', 2, new Date(time)).open
  assert.equal(state('2026-11-23T04:59:59.999Z'), false)
  assert.equal(state('2026-11-23T05:00:00.000Z'), true)
  assert.equal(state('2026-11-23T06:19:59.999Z'), true)
  assert.equal(state('2026-11-23T06:20:00.000Z'), false)
  assert.equal(attendanceWindow('2026-02-30', 2), null)
})
