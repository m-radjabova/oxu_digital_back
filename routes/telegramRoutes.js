const express = require('express')
const asyncHandler = require('../middleware/asyncHandler')
const { requireAuth } = require('../middleware/auth')
const {
  createLinkCode,
  getTelegramStatus,
  unlinkTelegram,
  updateTelegramPreferences,
} = require('../controllers/telegramController')

const router = express.Router()
router.use(requireAuth)
router.get('/me', asyncHandler(getTelegramStatus))
router.post('/link-code', asyncHandler(createLinkCode))
router.delete('/link', asyncHandler(unlinkTelegram))
router.patch('/preferences', asyncHandler(updateTelegramPreferences))

module.exports = router
