function notFound(req, res) {
  res.status(404).json({ message: `${req.method} ${req.originalUrl} topilmadi.` })
}

function errorHandler(error, _req, res, _next) {
  if (['MongoServerSelectionError', 'MongoNetworkError', 'MongooseServerSelectionError'].includes(error.name)) {
    console.warn('[MongoDB] Database temporarily unavailable:', error.message)
    return res.status(503).json({ message: 'Ma’lumotlar bazasi bilan aloqa vaqtincha uzildi. Birozdan so‘ng qayta urinib ko‘ring.' })
  }
  if (error.type === 'entity.too.large') return res.status(413).json({ message: 'Fayl hajmi juda katta.' })
  if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'So‘rov formati noto‘g‘ri.' })
  if (error.code === 11000) {
    return res.status(409).json({ message: 'Bu ma’lumot avval kiritilgan yoki jadvaldagi vaqt band.' })
  }

  if (error.name === 'ValidationError' || error.name === 'CastError') {
    return res.status(400).json({ message: error.message })
  }

  if (error.message?.includes('CORS policy')) {
    return res.status(403).json({ message: error.message })
  }

  console.error(error)
  res.status(500).json({ message: 'Serverda kutilmagan xatolik yuz berdi.' })
}

module.exports = { notFound, errorHandler }
