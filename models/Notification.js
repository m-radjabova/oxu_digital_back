const mongoose = require('mongoose')
const schema = new mongoose.Schema({ recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, title: { type: String, required: true }, message: { type: String, default: '' }, link: { type: String, required: true }, key: { type: String }, readAt: { type: Date, default: null } }, { timestamps: true })
schema.index({ recipient: 1, key: 1 }, { unique: true, partialFilterExpression: { key: { $type: 'string' } } })
module.exports = mongoose.model('Notification', schema)
