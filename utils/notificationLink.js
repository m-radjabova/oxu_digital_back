const { parseDateKey } = require('./week')

function attendanceNotificationLink(lessonId, date) {
  return `/teacher/attendance/${lessonId}?date=${encodeURIComponent(date)}`
}

function normalizeNotificationLink(item) {
  const match = /^attendance:([a-f\d]{24}):(\d{4}-\d{2}-\d{2})$/i.exec(item.key || '')
  if (!match || !parseDateKey(match[2])) return item
  return { ...item, link: attendanceNotificationLink(match[1], match[2]) }
}

module.exports = { attendanceNotificationLink, normalizeNotificationLink }
