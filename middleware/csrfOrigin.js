const { readAuthCookie } = require('../utils/authCookie')
module.exports = (allowedOrigins) => (req, res, next) => {
  const origin = req.headers.origin
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && ((origin && !allowedOrigins.includes(origin)) || (!origin && readAuthCookie(req.headers.cookie)))) {
    return res.status(403).json({ message: 'So‘rov manbasiga ruxsat yo‘q.' })
  }
  next()
}
