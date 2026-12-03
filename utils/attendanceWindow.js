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
function attendanceWindowMessage(date, period, now = new Date()) {
  const window = attendanceWindow(date, period, now)
  if (!window) return 'Dars vaqti aniqlanmadi. Administratorga murojaat qiling.'
  const [start, end] = PERIOD_TIMES[period].split(' — ')
  const formattedDate = date.split('-').reverse().join('.')
  if (now < window.startsAt) return `Davomat hali ochilmagan. Dars ${formattedDate} kuni ${start}–${end} oralig‘ida (Toshkent vaqti).`
  if (now >= window.endsAt) return `Davomat olish vaqti tugagan. Dars ${formattedDate} kuni ${start}–${end} oralig‘ida bo‘lgan (Toshkent vaqti).`
  return ''
}
module.exports = { attendanceWindow, attendanceWindowMessage }
