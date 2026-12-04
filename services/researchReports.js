const Article = require('../models/Article')
const User = require('../models/User')
const { POINTS, academicYear, documentScores, calculateRankings } = require('../utils/researchRating')

const collator = new Intl.Collator('uz', { numeric: true })
const snapshots = new Map()
function invalidateResearchReports() {
  snapshots.clear()
}
function snapshot(key, load) {
  const entry = snapshots.get(key)
  if (entry && Date.now() < entry.expires) return entry.pending
  const pending = load().catch(error => {
    if (snapshots.get(key)?.pending === pending) snapshots.delete(key)
    throw error
  })
  snapshots.set(key, { pending, expires: Date.now() + 60000 })
  return pending
}

const labels = { article: 'Maqola', manual: 'O‘quv qo‘llanma', monograph: 'Monografiya', book: 'Kitob', thesis: 'Tezis', dgu: 'DGU / patent', contract: 'Xo‘jalik shartnomasi' }
async function loadCatalog() {
  const docs = await Article.find().select('teacher department kind documentName thesisType certificateType authorCount status createdAt reviewedAt')
    .populate('teacher', 'name email').populate('department', 'name').sort({ createdAt: -1, _id: -1 }).lean()
  const points = documentScores(docs)
  const departments = new Map()
  const periods = new Map()
  const rows = docs.map((doc, index) => {
    const year = String(academicYear(doc.createdAt))
    const status = doc.status || 'pending'
    for (const period of [year, 'all']) {
      if (!periods.has(period)) periods.set(period, { pending: 0, approved: 0, rejected: 0, all: 0, points: 0 })
      const counts = periods.get(period)
      counts[status]++
      counts.all++
      if (status === 'approved') counts.points += Math.round(points[index] * 100)
    }
    const department = String(doc.department?._id || '')
    if (department) departments.set(department, { id: department, name: doc.department.name })
    const kind = doc.kind || 'article'
    return { id: doc._id, year, status, department, kind, score: points[index], name: doc.documentName || '', teacher: doc.teacher?.name || '', email: doc.teacher?.email || '', departmentName: doc.department?.name || '—' }
  })
  return { rows, periods, years: [...periods.keys()].filter(key => key !== 'all').sort().reverse(), departments: [...departments.values()].sort((a,b) => a.name.localeCompare(b.name)) }
}

async function documentPage(query) {
  const { rows, periods, years, departments } = await snapshot('catalog', loadCatalog)
  const { year, department, status, kind, search, name, teacher, kindLabel, departmentName, min, max, sort, desc, limit } = query
  const includes = (text, term) => !term || text.toLowerCase().includes(term.toLowerCase())
  const matches = rows.filter(row =>
    (year === 'all' || year === row.year) && (status === 'all' || status === row.status) &&
    (department === 'all' || department === row.department) && (kind === 'all' || kind === row.kind) &&
    (!kindLabel || labels[row.kind] === kindLabel) && (!departmentName || row.departmentName === departmentName) &&
    includes(row.name, name) && includes(row.teacher, teacher) && row.score >= min && row.score <= max &&
    includes(row.name + ' ' + row.teacher + ' ' + row.email + ' ' + labels[row.kind], search))
  if (sort) {
    const value = row => sort === 'kind' ? labels[row.kind] : row[sort]
    matches.sort((a,b) => (desc ? -1 : 1) * (sort === 'score' ? a.score - b.score : collator.compare(value(a), value(b))))
  }
  const page = Math.min(query.page, Math.max(1, Math.ceil(matches.length / limit)))
  const selected = matches.slice((page - 1) * limit, page * limit)
  const docs = await Article.find({ _id: { $in: selected.map(row => row.id) } }).populate('teacher','name email').populate('department','name').populate('reviewedBy','name')
  const byId = new Map(docs.map(doc => [String(doc._id), doc]))
  const items = selected.flatMap(row => {
    const doc = byId.get(String(row.id))
    return doc ? [{ ...doc.toJSON(), score: row.score }] : []
  })
  const counts = periods.get(year) || { all: 0, pending: 0, approved: 0, rejected: 0, points: 0 }
  return { items, page, total: matches.length, years, departments, counts: { ...counts, points: counts.points / 100 } }
}

async function myRating(id) {
  const state = await snapshot('rankings', async () => {
    const [teachers, docs] = await Promise.all([
      User.find({ role: { $in: ['teacher','department_head'] }, isActive: true }).select('name directions').populate({ path: 'directions', select: 'department', populate: { path: 'department', select: 'name isActive' } }).lean(),
      Article.find({ status: 'approved' }).select('teacher department kind thesisType certificateType authorCount status createdAt reviewedAt').lean(),
    ])
    const university = new Map(calculateRankings(teachers, docs).map(row => [String(row.teacher._id), row]))
    return { teachers, docs, university, ranks: new Map() }
  })
  const mine = state.university.get(id)
  if (!mine) return null
  const departments = new Map(mine.teacher.directions.filter(d => d.department?.isActive).map(d => [String(d.department._id), d.department.name]))
  const ranks = Array.from(departments, ([key, name]) => {
    if (!state.ranks.has(key)) {
      const members = state.teachers.filter(t => t.directions.some(d => String(d.department?._id) === key))
      state.ranks.set(key, new Map(calculateRankings(members, state.docs, key).map(row => [String(row.teacher._id), row])))
    }
    const group = state.ranks.get(key)
    const row = group.get(id)
    return { id: key, name, rank: row.rank, total: row.total, members: group.size }
  })
  return { points: POINTS, total: mine.total, counts: mine.counts, scores: mine.scores, university: { rank: mine.rank, members: state.university.size }, departments: ranks }
}
module.exports = { documentPage, myRating, invalidateResearchReports }
