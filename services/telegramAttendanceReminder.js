const { randomUUID } = require('node:crypto')
const { Markup } = require('telegraf')
const Lesson = require('../models/Lesson')
const Attendance = require('../models/Attendance')
const { getTelegramBot, sendToTeacher, PERIOD_TIMES } = require('./telegramNotification')
const { webAppButton } = require('./telegramWebApp')
const { attendanceWindow } = require('../utils/attendanceWindow')
const { getTodayDateKey, getWeekStart, parseDateKey } = require('../utils/week')

const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const DELAY_MS = 10 * 60_000
const LEASE_MS = 120_000
function createAttendanceReminderRunner({ LessonModel = Lesson, AttendanceModel = Attendance, send = sendToTeacher, isBotReady = () => Boolean(getTelegramBot()), clock = () => new Date(), logger = console } = {}) {
  let running = false
  return async function run(signal) {
    if (running || signal?.aborted || !isBotReady()) return 0
    running = true
    let count = 0
    try {
      const now = clock()
      const date = getTodayDateKey(now)
      const dayOfWeek = parseDateKey(date).getUTCDay() || 7
      if (dayOfWeek > 6) return 0
      const periods = Object.keys(PERIOD_TIMES).map(Number).filter((period) => {
        const window = attendanceWindow(date, period, now)
        return window?.open && now - window.startsAt >= DELAY_MS
      })
      if (!periods.length) return 0
      const filter = { weekStart: getWeekStart(date), dayOfWeek, period: { $in: periods }, status: { $ne: 'cancelled' }, attendanceReminderSentAt: null }
      const candidates = await LessonModel.find(filter).select('_id').lean()
      for (const candidate of candidates) {
        if (signal?.aborted) break
        const token = randomUUID()
        const claimedAt = clock()
        const lesson = await LessonModel.findOneAndUpdate({ ...filter, _id: candidate._id, $or: [{ attendanceReminderClaimedAt: null }, { attendanceReminderClaimedAt: { $lte: new Date(claimedAt - LEASE_MS) } }] }, { $set: { attendanceReminderClaimedAt: claimedAt, attendanceReminderClaimToken: token } }, { new: true, timestamps: false })
          .populate({ path: 'teacher', select: 'name telegramId role isActive', match: { role: { $in: ['teacher', 'department_head'] }, isActive: true, telegramId: { $exists: true, $nin: [null, ''] } } })
          .populate('subject', 'name').populate('groups', 'name')
        if (!lesson) continue
        let delivered = false
        try {
          if (lesson.teacher && !signal?.aborted && attendanceWindow(date, lesson.period, clock())?.open && !(await AttendanceModel.exists({ lesson: lesson._id, date }))) {
            const subject = escapeHtml(lesson.subject?.name || 'Dars')
            const groups = escapeHtml(lesson.groups.map((group) => group.name).join(', '))
            const message = `⏰ <b>Davomat eslatmasi</b>\n\n📚 Fan: <b>${subject}</b>\n👥 Guruh: ${groups}\n🕒 ${lesson.period}-para: ${PERIOD_TIMES[lesson.period]}\n\nDavomat hali olinmagan. Iltimos, dars tugashidan oldin Web App orqali davomatni oling.`
            const button = webAppButton('✅ Davomat olish', `/teacher/attendance/${lesson._id}?date=${date}`) || Markup.button.callback('✅ Davomat olish', `attendance:lesson:${lesson._id}:${date}`)
            const keyboard = Markup.inlineKeyboard([[button]])
            const timeout = AbortSignal.timeout(30_000)
            delivered = await send(lesson.teacher, message, keyboard, signal ? AbortSignal.any([signal, timeout]) : timeout)
          }
        } catch (error) { logger.error('[AttendanceReminder] Delivery failed:', error.message) }
        await LessonModel.updateOne({ _id: lesson._id, attendanceReminderClaimToken: token }, { ...(delivered ? { $set: { attendanceReminderSentAt: clock() } } : {}), $unset: { attendanceReminderClaimedAt: 1, attendanceReminderClaimToken: 1 } }, { timestamps: false })
        if (delivered) count++
      }
    } catch (error) { logger.error('[AttendanceReminder] Check failed:', error.message) } finally { running = false }
    return count
  }
}
function startAttendanceReminders(options = {}) {
  const run = createAttendanceReminderRunner(options)
  const controller = new AbortController()
  let inFlight = null
  const tick = () => { if (!inFlight) inFlight = run(controller.signal).finally(() => { inFlight = null }) }
  const timer = setInterval(tick, 15_000)
  timer.unref()
  tick()
  return async () => { clearInterval(timer); controller.abort(); await inFlight }
}
module.exports = { createAttendanceReminderRunner, startAttendanceReminders }
