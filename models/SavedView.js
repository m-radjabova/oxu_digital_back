const mongoose = require('mongoose')

const schema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  scope: { type: String, required: true, trim: true, maxlength: 50 },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  filters: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true })

schema.index({ owner: 1, scope: 1, updatedAt: -1 })
schema.index({ owner: 1, scope: 1, name: 1 }, { unique: true })

module.exports = mongoose.model('SavedView', schema)
