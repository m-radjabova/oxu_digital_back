function validateSocialLinks(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const result = {}
  for (const [key, domains] of Object.entries({ instagram: ['instagram.com'], youtube: ['youtube.com', 'youtu.be'] })) {
    const value = input[key] ?? ''
    if (typeof value !== 'string' || value.length > 2000) return null
    const trimmed = value.trim()
    if (!trimmed) { result[key] = ''; continue }
    try {
      const url = new URL(trimmed)
      if (url.protocol !== 'https:' || url.username || url.password || !domains.some(domain => url.hostname === domain || url.hostname === `www.${domain}` || (domain === 'youtube.com' && url.hostname === 'm.youtube.com'))) return null
      if (url.pathname === '/' && !url.search) return null
      result[key] = url.href
    } catch { return null }
  }
  return result.instagram || result.youtube ? result : null
}
module.exports = { validateSocialLinks }
