const test = require('node:test')
const assert = require('node:assert/strict')
const { createAttendanceReminderRunner } = require('../services/telegramAttendanceReminder')

function setup({ alreadyTaken = false, now = '2026-11-23T05:10:00Z' } = {}) {
  const lesson = { _id: '123456789012345678901234', period: 2, teacher: { name: 'Teacher', telegramId: '123', role: 'teacher', isActive: true }, subject: { name: 'Math' }, groups: [{ name: 'G1' }] }
  const updates = []
  const messages = []
  const chain = { populate() { return this }, then(resolve) { return Promise.resolve(lesson).then(resolve) } }
  const LessonModel = {
    find() { return { select() { return { lean: async () => [lesson] } } } },
    findOneAndUpdate() { return chain },
    async updateOne(filter, update) { updates.push(update) },
  }
  const run = createAttendanceReminderRunner({ LessonModel, AttendanceModel: { exists: async () => alreadyTaken }, clock: () => new Date(now), isBotReady: () => true, send: async (...args) => { messages.push(args); return true } })
  return { run, updates, messages }
}

test('reminds only during the lesson after ten minutes and records successful delivery', async () => {
  const state = setup()
  assert.equal(await state.run(), 1)
  assert.match(state.messages[0][1], /davomatni oling/i)
  assert.ok(state.updates[0].$set.attendanceReminderSentAt)
  assert.equal(await setup({ now: '2026-11-23T05:09:59Z' }).run(), 0)
  assert.equal(await setup({ now: '2026-11-23T06:20:00Z' }).run(), 0)
})

test('does not send when attendance has already been recorded', async () => {
  const state = setup({ alreadyTaken: true })
  assert.equal(await state.run(), 0)
  assert.equal(state.messages.length, 0)
  assert.ok(state.updates[0].$unset.attendanceReminderClaimToken)
})

test('attendance reminder opens the relevant lesson in Web App', async (t) => {
  const previous = process.env.TELEGRAM_WEB_APP_URL
  t.after(() => { if (previous === undefined) delete process.env.TELEGRAM_WEB_APP_URL; else process.env.TELEGRAM_WEB_APP_URL = previous })
  process.env.TELEGRAM_WEB_APP_URL = 'https://example.org'
  const state = setup()
  await state.run()
  const button = state.messages[0][2].reply_markup.inline_keyboard[0][0]
  assert.equal(button.web_app.url, 'https://example.org/teacher/attendance/123456789012345678901234?date=2026-11-23')
  assert.equal(button.callback_data, undefined)
})
