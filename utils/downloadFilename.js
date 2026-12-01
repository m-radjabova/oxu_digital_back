function downloadFilename(parts, extension) {
  const clean = parts.filter(Boolean).map(value => String(value)
    .replace(/\.(pdf|xlsx|csv)$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60).trim()).filter(Boolean)
  return `${clean.join(' — ').slice(0, 200).trim() || 'Hujjat'}.${extension}`
}
module.exports = { downloadFilename }
