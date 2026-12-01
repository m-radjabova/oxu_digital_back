const { Markup } = require('telegraf')

function webAppUrl(path = '/') {
  try {
    const base = new URL(process.env.TELEGRAM_WEB_APP_URL || '')
    if (base.protocol !== 'https:' || base.username || base.password) return null
    const target = new URL(path.replace(/^\/+/, ''), `${base.toString().replace(/\/+$/, '')}/`)
    return target.origin === base.origin ? target.toString() : null
  } catch { return null }
}

function webAppButton(label, path) {
  const url = webAppUrl(path)
  return url ? Markup.button.webApp(label, url) : null
}
module.exports = { webAppUrl, webAppButton }
