const { readAuthCookie } = require('../utils/authCookie')
const jwt = require('jsonwebtoken')
const mongoose = require('mongoose')
const User = require('../models/User')

function authMiddleware(optional = false) {
  return async function authenticate(req, res, next) {
  try {
    const [scheme, bearer] = (req.headers.authorization || '').split(' ')
    const token = readAuthCookie(req.headers.cookie) || (scheme === 'Bearer' ? bearer : null)
    if (!token) {
      if (optional) return next()
      return res.status(401).json({ message: 'Tizimga kirish talab qilinadi.' })
    }

    const payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] })
    if (typeof payload.sub !== 'string' || !mongoose.isValidObjectId(payload.sub)) {
      if (optional) return next()
      return res.status(401).json({ message: 'Sessiya yaroqsiz yoki muddati tugagan.' })
    }
    const user = await User.findById(payload.sub).populate('group', 'name year educationForm admissionYear')
    if (!user || !user.isActive || (payload.ver || 0) !== (user.tokenVersion || 0)) {
      if (optional) return next()
      return res.status(401).json({ message: 'Hisob faol emas yoki topilmadi.' })
    }

    req.user = user
    next()
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      if (optional) return next()
      return res.status(401).json({ message: 'Sessiya yaroqsiz yoki muddati tugagan.' })
    }
    next(error)
  }
  }
}

const requireAuth = authMiddleware()
const optionalAuth = authMiddleware(true)

function allowRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Bu amal uchun ruxsat yo‘q.' })
    }
    next()
  }
}

module.exports = { requireAuth, optionalAuth, allowRoles }
