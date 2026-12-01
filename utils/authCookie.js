const COOKIE_NAME = 'oxu_session'
function cookieOptions(remember = true) {
  const production = process.env.NODE_ENV === 'production'
  return { httpOnly: true, secure: production, sameSite: production ? 'none' : 'lax', path: '/', ...(remember ? { maxAge: 12 * 60 * 60 * 1000 } : {}) }
}
function readAuthCookie(header = '') {
  const part = header.split(';').map((item) => item.trim()).find((item) => item.startsWith(`${COOKIE_NAME}=`))
  if (!part) return null
  try { return decodeURIComponent(part.slice(COOKIE_NAME.length + 1)) } catch { return null }
}
module.exports = { COOKIE_NAME, cookieOptions, readAuthCookie }
