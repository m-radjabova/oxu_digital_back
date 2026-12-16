const mongoose = require('mongoose')
const position = new mongoose.Schema({
  value: { type: String, required: true }, label: { type: String, required: true },
  salary: { type: Number, required: true, min: 0 }, hours: { type: Number, required: true, min: 0 },
  tariffShare: { type: Number, default: 1, min: 0.01 },
}, { _id: false })
module.exports = mongoose.model('AcademicPositionCatalog', new mongoose.Schema({
  _id: { type: String, default: 'positions' }, items: [position], revision: { type: Number, default: 0 },
}, { timestamps: true }))
