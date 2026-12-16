const mongoose = require('mongoose')
const schema = new mongoose.Schema({ owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true }, title: { type: String, required: true, trim: true, maxlength: 160 }, date: { type: String, required: true }, type: { type: String, enum: ['conference', 'deadline'], required: true }, period: { type: Number, min: 1, max: 8, default: null }, description: { type: String, trim: true, maxlength: 1000, default: '' } }, { timestamps: true })
schema.index({ owner: 1, date: 1 })
module.exports = mongoose.model('CalendarEvent', schema)
