const SalarySnapshot = require('../models/SalarySnapshot')
const Article = require('../models/Article')
const OpenLesson = require('../models/OpenLesson')
const SocialSubmission = require('../models/SocialSubmission')
const MentorshipSession = require('../models/MentorshipSession')
const MonthlyBonus = require('../models/TeacherMonthlyBonus')
const { articleBonusPeriod, monthPeriod } = require('../utils/salary')
function currentSalaryMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit' }).formatToParts(now)
  return `${parts.find(part => part.type === 'year').value}-${parts.find(part => part.type === 'month').value}`
}
function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = { status(code) { this.code = code; return this }, json(data) { if (this.code >= 400) reject(new Error(data.message || 'Maosh hisoblanmadi')); else resolve(data) } }
    handler(req, res, reject)
  })
}
async function captureCurrentSalary() {
  const capturedAt = new Date()
  const month = currentSalaryMonth(capturedAt)
  const router = require('../routes/researchRoutes')
  const handler = path => router.stack.find(layer => layer.route?.path === path && layer.route.methods.get).route.stack.at(-1).handle
  const dashboard = await invoke(handler('/teacher-salaries'), { query: { month }, salaryCapture: true })
  const articlePeriod = articleBonusPeriod(month)
  const period = monthPeriod(month)
  const [articles, lessons, socialPosts, mentorshipSessions, responsibility] = await Promise.all([
    Article.find({ kind: 'article', status: 'approved', reviewedAt: { $gte: articlePeriod.start, $lt: articlePeriod.end } }).select('teacher documentName reviewedAt').sort({ reviewedAt: -1 }).lean(),
    OpenLesson.find({ status: 'approved', reportReviewedAt: { $gte: period.start, $lt: period.end } }).select('teacher subject kind reportReviewedAt').lean(),
    SocialSubmission.find({ status: 'approved', reviewedAt: { $gte: period.start, $lt: period.end } }).select('teacher platform url description reviewedAt reviewedBy').lean(),
    MentorshipSession.find({ status: 'approved', reportReviewedAt: { $gte: period.start, $lt: period.end } }).select('teacher groupName topic date reportReviewedAt reviewedBy').lean(),
    MonthlyBonus.find({ month }).select('teacher responsibility reviewedBy updatedAt').lean(),
  ])
  const groupByTeacher = rows => {
    const groups = new Map()
    for (const row of rows) { const id = String(row.teacher); if (!groups.has(id)) groups.set(id, []); groups.get(id).push(row) }
    return groups
  }
  const articlesByTeacher = groupByTeacher(articles)
  const lessonsByTeacher = groupByTeacher(lessons)
  const socialByTeacher = groupByTeacher(socialPosts)
  const mentorshipByTeacher = groupByTeacher(mentorshipSessions)
  const responsibilityByTeacher = groupByTeacher(responsibility)
  for (const item of dashboard.items) {
    const teacherArticles = articlesByTeacher.get(item.id) || []
    const teacherLessons = lessonsByTeacher.get(item.id) || []
    const teacherView = {
      month, penalties: item.penalties || [], calculation: item.calculation, position: item.position, employmentShare: item.employmentShare,
      percent: item.percentages.article, openLessonPercent: item.percentages.openLesson, socialPercent: item.percentages.social,
      articles: teacherArticles.map(row => ({ id: String(row._id), documentName: row.documentName, reviewedAt: row.reviewedAt })),
      lessons: teacherLessons.map(row => ({ id: String(row._id), subject: row.subject, kind: row.kind, reviewedAt: row.reportReviewedAt, hasSocial: false })),
    }
    // Never write a month after it has ended. Another server may be taking a newer capture.
    if (currentSalaryMonth() !== month) return
    try {
      await SalarySnapshot.updateOne({ teacher: item.id, month, $or: [{ capturedAt: { $lt: capturedAt } }, { capturedAt: { $exists: false } }] }, { $set: { capturedAt, teacherView, scientificView: item, sources: { social: socialByTeacher.get(item.id) || [], mentorship: mentorshipByTeacher.get(item.id) || [], responsibility: responsibilityByTeacher.get(item.id) || [] } }, $setOnInsert: { teacher: item.id, month } }, { upsert: true, timestamps: false })
    } catch (error) { if (error.code !== 11000) throw error }
  }
}
function startSalaryHistory() {
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try { await captureCurrentSalary() } catch (error) { console.error('[Salary history]', error.message) } finally { running = false }
  }
  void run()
  const timer = setInterval(() => void run(), 60000)
  timer.unref()
  return () => clearInterval(timer)
}
module.exports = { currentSalaryMonth, captureCurrentSalary, startSalaryHistory }
