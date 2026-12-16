const Session = require('../models/MentorshipSession')
const { monthPeriod } = require('../utils/salary')
const TeacherMonthlyBonus = require('../models/TeacherMonthlyBonus')

async function supplementalBonuses(teacherIds, month) {
  const period = monthPeriod(month)
  const [sessions, monthly] = await Promise.all([
    Session.find({ teacher: { $in: teacherIds }, status: 'approved', reportReviewedAt: { $gte: period.start, $lt: period.end } }).select('teacher').lean(),
    TeacherMonthlyBonus.find({ teacher: { $in: teacherIds }, month }).lean(),
  ])
  const mentors = new Set(sessions.map(session => String(session.teacher)))
  const responsibility = new Map(monthly.map(item => [String(item.teacher), item.responsibility]))
  return id => ({ mentorship: mentors.has(String(id)) ? 5 : 0, responsibility: responsibility.get(String(id)) ?? 0 })
}

function bonusPercentages({ article, openLesson, social, mentorship = 0, responsibility = 0 }) {
  return { article: article ? 5 : 0, openLesson: openLesson ? 5 : 0, social: social ? 5 : 0, lms: 0, mentorship, responsibility }
}
module.exports = { supplementalBonuses, bonusPercentages }
