const test = require('node:test')
const assert = require('node:assert/strict')
const { webAppUrl, webAppButton } = require('../services/telegramWebApp')
const { formatUpdatedMessage, notifyTeacherResearchReview, setTelegramBot } = require('../services/telegramNotification')

test('Web App builds the attendance link and rejects unsafe origins', (t) => {
  const original = process.env.TELEGRAM_WEB_APP_URL
  t.after(() => { if (original === undefined) delete process.env.TELEGRAM_WEB_APP_URL; else process.env.TELEGRAM_WEB_APP_URL = original })
  process.env.TELEGRAM_WEB_APP_URL = 'https://example.org'
  const path = '/teacher/attendance/123456789012345678901234?date=2026-11-23'
  assert.equal(webAppUrl(path), `https://example.org${path}`)
  assert.equal(webAppButton('Davomat', path).web_app.url, `https://example.org${path}`)
  process.env.TELEGRAM_WEB_APP_URL = 'http://example.org'
  assert.equal(webAppUrl(path), null)
  process.env.TELEGRAM_WEB_APP_URL = 'https://user:password@example.org'
  assert.equal(webAppUrl(path), null)
})

test('schedule update message identifies old and new values safely', () => {
  const oldLesson = { subject: { name: 'Matematika' }, groups: [{ name: 'G1' }], type: 'lecture', period: 1, dayOfWeek: 1, weekStart: '2026-11-23', room: '101' }
  const lesson = { ...oldLesson, period: 2, room: '<102>' }
  const result = formatUpdatedMessage(lesson, 'Teacher', oldLesson)
  assert.match(result, /1-para.*→.*2-para/)
  assert.match(result, /101 → <b>&lt;102&gt;<\/b>/)
})

test('research review sends a descriptive notification without exposing markup', async (t) => {
  const messages = []
  setTelegramBot({ telegram: { async sendMessage(...args) { messages.push(args) } } })
  t.after(() => setTelegramBot(null))
  const sent = await notifyTeacherResearchReview({ teacher: { telegramId: '123', name: 'Teacher' }, documentName: 'Tezis <test>', status: 'rejected', reviewNote: 'Sabab & izoh' })
  assert.equal(sent, true)
  assert.match(messages[0][1], /Tezis &lt;test&gt;/)
  assert.match(messages[0][1], /Sabab &amp; izoh/)
})

test('open lesson decisions send the correct stage and escape teacher-visible details', async (t) => {
  const { notifyOpenLessonDecision } = require('../services/telegramNotification')
  const messages = []
  setTelegramBot({ telegram: { async sendMessage(...args) { messages.push(args) } } })
  t.after(() => setTelegramBot(null))
  const item = { teacher: { telegramId: '123', name: 'Teacher' }, subject: 'Fan <1>', kind: 'open', date: '2026-11-30', period: 3, groups: ['G1'], location: '101', decisionNote: 'Tuzatish & izoh' }
  await notifyOpenLessonDecision(item, { action: 'reject', reportStage: true })
  await notifyOpenLessonDecision({ ...item, decisionNote: '' }, { action: 'approve', reportStage: false })
  assert.match(messages[0][1], /bayonnomasi qaytarildi/)
  assert.match(messages[0][1], /Fan &lt;1&gt;/)
  assert.match(messages[0][1], /Tuzatish &amp; izoh/)
  assert.match(messages[1][1], /Dars o‘tkazishga ruxsat berildi/)
})
