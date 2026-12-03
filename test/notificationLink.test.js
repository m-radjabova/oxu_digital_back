const test = require('node:test')
const assert = require('node:assert/strict')
const { attendanceNotificationLink, normalizeNotificationLink } = require('../utils/notificationLink')

test('attendance notification link preserves the lesson and scheduled date', () => {
  const lesson = '507f1f77bcf86cd799439011'
  assert.equal(attendanceNotificationLink(lesson, '2026-11-30'), `/teacher/attendance/${lesson}?date=2026-11-30`)
  const old = { key: `attendance:${lesson}:2026-11-30`, link: `/teacher/attendance/${lesson}`, readAt: null }
  assert.deepEqual(normalizeNotificationLink(old), { ...old, link: `/teacher/attendance/${lesson}?date=2026-11-30` })
})
test('other notifications and malformed dates stay unchanged', () => {
  for (const item of [{ key: 'other', link: '/teacher/schedule' }, { key: 'attendance:507f1f77bcf86cd799439011:2026-02-30', link: '/teacher/schedule' }]) assert.equal(normalizeNotificationLink(item), item)
})
