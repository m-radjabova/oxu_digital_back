const POINTS = Object.freeze({ article: 1, manual: 4, monograph: 5, book: 6, thesis: 1, dgu: 2, contract: 0 })
const TYPES = Object.keys(POINTS)
function documentScore(document) {
  const base = document.kind === 'thesis'
    ? (document.thesisType === 'national' ? 0.5 : document.thesisType === 'international' ? 1 : 0)
    : (POINTS[document.kind || 'article'] || 0)
  if (document.kind === 'dgu') return document.certificateType === 'dgu' ? 2 : 0
  const count = Number(document.authorCount)
  const authors = Number.isInteger(count) && count >= 1 ? count : 1
  return Math.round(base / authors * 100) / 100
}
function academicYear(value) {
  const date = new Date(new Date(value).getTime() + 5 * 60 * 60 * 1000)
  return date.getUTCFullYear() - (date.getUTCMonth() < 8 ? 1 : 0)
}
function documentScores(documents, approvedDocuments = documents) {
  const winners = new Map()
  const ordered = approvedDocuments.filter((doc) => doc.status === 'approved')
    .slice().sort((a, b) => new Date(a.reviewedAt || a.createdAt) - new Date(b.reviewedAt || b.createdAt) || String(a._id).localeCompare(String(b._id)))
  const key = (doc) => `${String(doc.teacher?._id || doc.teacher)}:${doc.kind || 'article'}:${doc.kind === 'thesis' ? doc.thesisType : ''}:${academicYear(doc.createdAt)}`
  const limit = (doc) => doc.kind === 'thesis' && doc.thesisType === 'international' ? 2 : 1
  for (const doc of ordered) {
    if (doc.kind === 'dgu' && doc.certificateType !== 'dgu') continue
    const group = winners.get(key(doc)) || []
    if (group.length < limit(doc)) group.push(String(doc._id))
    winners.set(key(doc), group)
  }
  return documents.map((doc) => {
    if (doc.status === 'rejected') return 0
    const group = winners.get(key(doc)) || []
    return group.includes(String(doc._id)) || (doc.status !== 'approved' && group.length < limit(doc)) ? documentScore(doc) : 0
  })
}
function calculateRankings(teachers, documents, departmentId = null) {
  const scores = new Map(teachers.map((teacher) => [String(teacher._id), { total: 0, counts: Object.fromEntries(TYPES.map((type) => [type, 0])), scores: Object.fromEntries(TYPES.map((type) => [type, 0])) }]))
  const pointsByDocument = documentScores(documents)
  for (const [index, document] of documents.entries()) {
    if (document.status !== 'approved' || (departmentId && String(document.department) !== String(departmentId))) continue
    const score = scores.get(String(document.teacher))
    const type = document.kind || 'article'
    if (!score || !Object.hasOwn(POINTS, type)) continue
    score.counts[type]++
    const points = pointsByDocument[index]
    score.scores[type] = Math.round((score.scores[type] + points) * 100) / 100
    score.total = Math.round((score.total + points) * 100) / 100
  }
  const result = teachers.map((teacher) => ({ teacher, ...scores.get(String(teacher._id)) })).sort((a, b) => b.total - a.total || String(a.teacher.name).localeCompare(String(b.teacher.name)))
  return result.map((row, index) => ({ ...row, rank: index > 0 && result[index - 1].total === row.total ? null : index + 1 })).map((row, index, all) => ({ ...row, rank: row.rank || all.slice(0, index).find((previous) => previous.total === row.total).rank }))
}
module.exports = { POINTS, TYPES, documentScore, documentScores, calculateRankings }
