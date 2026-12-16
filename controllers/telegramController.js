const { createTelegramLinkCode } = require('../services/telegramLink')
const User = require('../models/User')
const { LESSON_REMINDER_MINUTES } = require('../services/telegramNotification')
const { REMINDER_TIME_ZONE } = require('../services/telegramLessonReminder')

function getBotUsername(req) {
  return req.app.locals.telegramBotUsername || ''
}

function getTelegramStatus(req, res) {
  const username = getBotUsername(req)
  res.json({
    linked: Boolean(req.user.telegramId),
    botUrl: username ? `https://t.me/${username}` : null,
    lessonReminder: {
      enabled: Boolean(req.user.telegramId && ['teacher', 'department_head'].includes(req.user.role) && req.app.locals.telegramLessonRemindersRunning),
      minutesBefore: LESSON_REMINDER_MINUTES,
      timeZone: REMINDER_TIME_ZONE,
    },
    preferences: {
      lessonImmediate: req.user.telegramPreferences?.lessonImmediate !== false,
      salaryDaily: req.user.telegramPreferences?.salaryDaily !== false,
      researchDaily: req.user.telegramPreferences?.researchDaily !== false,
    },
  })
}

async function updateTelegramPreferences(req, res) {
  const preferences = req.body?.preferences || req.body || {}
  for (const key of ['lessonImmediate', 'salaryDaily', 'researchDaily']) {
    if (preferences[key] !== undefined && typeof preferences[key] !== 'boolean') {
      return res.status(400).json({ message: 'Xabarnoma sozlamalari noto‘g‘ri.' })
    }
  }
  const update = {}
  for (const key of ['lessonImmediate', 'salaryDaily', 'researchDaily']) {
    if (typeof preferences[key] === 'boolean') update[`telegramPreferences.${key}`] = preferences[key]
  }
  if (Object.keys(update).length) await User.updateOne({ _id: req.user._id }, { $set: update })
  const user = await User.findById(req.user._id).select('telegramPreferences').lean()
  res.json({
    preferences: {
      lessonImmediate: user?.telegramPreferences?.lessonImmediate !== false,
      salaryDaily: user?.telegramPreferences?.salaryDaily !== false,
      researchDaily: user?.telegramPreferences?.researchDaily !== false,
    },
  })
}

async function createLinkCode(req, res) {
  if (req.user.telegramId) {
    return res.status(409).json({ message: 'Telegram akkaunti allaqachon ulangan.' })
  }

  const username = getBotUsername(req)
  if (!username) {
    return res.status(503).json({ message: 'Telegram bot hozircha ishga tushmagan.' })
  }

  const { token, expiresAt } = await createTelegramLinkCode(req.user._id)
  res.status(201).json({
    url: `https://t.me/${username}?start=${token}`,
    expiresAt,
  })
}

async function unlinkTelegram(req, res) {
  await User.updateOne({ _id: req.user._id }, { $unset: { telegramId: 1 } })
  res.status(204).end()
}

module.exports = { createLinkCode, getTelegramStatus, unlinkTelegram, updateTelegramPreferences }
