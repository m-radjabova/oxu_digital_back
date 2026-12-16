const Lesson = require('../models/Lesson')
const User = require('../models/User')
const { academicPeriod, currentAcademicYear } = require('../utils/teacherWorkload')
const { addDays } = require('../utils/week')
const { calculateSalary } = require('../utils/salary')
function quotaSummary(position, share, planned, completed = 0) {
  const expected = calculateSalary(position, share, {})?.hours ?? null
  return { expected, planned, completed, remaining: expected === null ? null : Math.max(0, expected - planned),
    excess: expected === null ? null : Math.max(0, planned - expected),
    toComplete: expected === null ? null : Math.max(0, expected - completed),
    status: expected === null ? 'unconfigured' : planned > expected ? 'over' : planned < expected ? 'under' : 'exact' }
}
function quotaError(message) { const error = new Error(message); error.code = 'TEACHER_QUOTA'; return error }
async function validateTeacherQuota({ teacher, items, session, newLesson, excludeId }) {
  const position = items.find(item => item.value === teacher.academicPosition)
  const expected = calculateSalary(position, teacher.employmentShare, {})?.hours
  const lessons = await Lesson.find({ teacher: teacher._id, status: { $ne: 'cancelled' }, ...(excludeId ? { _id: { $ne: excludeId } } : {}) }).select('weekStart dayOfWeek academicHours').session(session).lean()
  const totals = new Map()
  for (const lesson of [...lessons, ...(newLesson ? [newLesson] : [])]) {
    const year = academicPeriod(addDays(lesson.weekStart, lesson.dayOfWeek - 1)).year
    totals.set(year, (totals.get(year) || 0) + (lesson.academicHours ?? 2))
  }
  const targetYear = newLesson ? academicPeriod(addDays(newLesson.weekStart, newLesson.dayOfWeek - 1)).year : null
  for (const [year, total] of totals) {
    if (targetYear === null ? year < currentAcademicYear() : year !== targetYear) continue
    if (expected === undefined) throw quotaError(`${teacher.name || 'O‘qituvchi'} uchun lavozim va ish hissasini belgilang.`)
    if (total > expected) throw quotaError(`${teacher.name || 'O‘qituvchi'}: ${year}–${year + 1} yillik me’yor ${expected} soat, rejalashtirilgan yuklama ${total} soat. Me’yordan oshirish mumkin emas.`)
  }
}
async function validateLessonQuota({ lesson, excludeId, items, session }) {
  const teacher = await User.findById(lesson.teacher).session(session)
  if (!teacher || !['teacher', 'department_head'].includes(teacher.role) || teacher.isActive === false) throw quotaError('Faol o‘qituvchi topilmadi.')
  await validateTeacherQuota({ teacher, items, session, newLesson: lesson, excludeId })
}
module.exports = { quotaSummary, validateTeacherQuota, validateLessonQuota }
