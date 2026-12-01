const { PERIOD_TIMES } = require('../services/telegramNotification')
const { getAttendanceDateInfo } = require('./attendance')

function attendanceWindow(date, period, now = new Date()) {
  const range = PERIOD_TIMES[period]
  if (!getAttendanceDateInfo(date) || !range || !(now instanceof Date) || !Number.isFinite(now.getTime())) return null
  const [start, end] = range.split(' — ')
  const startsAt = new Date(`${date}T${start}:00+05:00`)
  const endsAt = new Date(`${date}T${end}:00+05:00`)
  return { startsAt, endsAt, open: now >= startsAt && now < endsAt }
}
module.exports = { attendanceWindow }
