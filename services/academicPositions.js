const Catalog = require('../models/AcademicPositionCatalog')
const { POSITIONS } = require('../utils/salary')
const defaults = () => Object.entries(POSITIONS).map(([value, data]) => ({ value, ...data }))
async function ensureCatalog() {
  try { await Catalog.updateOne({ _id: 'positions' }, { $setOnInsert: { items: defaults(), revision: 0 } }, { upsert: true }) }
  catch (error) { if (error.code !== 11000) throw error }
}
async function positions() {
  const catalog = await Catalog.findById('positions').lean()
  return catalog?.items || defaults()
}
// All quota-changing writes share this document inside their MongoDB transaction.
// Concurrent schedules, account edits and catalog edits must retry against fresh totals.
async function lockCatalog(session) {
  return Catalog.findOneAndUpdate({ _id: 'positions' }, { $setOnInsert: { items: defaults() }, $inc: { revision: 1 } }, { upsert: true, new: true, session })
}
module.exports = { positions, lockCatalog, ensureCatalog }
