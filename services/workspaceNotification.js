const User = require('../models/User')
const Notification = require('../models/Notification')
const { addDays } = require('../utils/week')
async function notifyLessonChange(lessons, action) {
  const ids = new Set()
  const groupIds = new Set()
  for (const lesson of lessons.filter(Boolean)) {
    if (lesson.teacher) ids.add(String(lesson.teacher._id || lesson.teacher))
    for (const group of lesson.groups || []) groupIds.add(String(group._id || group))
  }
  const students = await User.find({ role: 'student', isActive: true, group: { $in: [...groupIds] } }).select('_id').lean()
  const studentIds = new Set(students.map((student) => String(student._id)))
  for (const id of studentIds) ids.add(id)
  const lesson = lessons.at(-1)
  const title = { created: 'Yangi dars qo‘shildi', updated: 'Dars jadvali o‘zgardi', deleted: 'Dars bekor qilindi' }[action]
  const details = (l) => `${l.subject?.name || 'Dars'} · ${addDays(l.weekStart, l.dayOfWeek - 1)} · ${l.period}-para · ${l.room || ''}`
  const message = action === 'updated' ? `Avval: ${details(lessons[0])}. Yangi: ${details(lesson)}` : details(lesson)
  if (ids.size) await Notification.insertMany([...ids].map((recipient) => ({ recipient, title, message, link: studentIds.has(recipient) ? '/student/schedule' : '/teacher/schedule' })))
}
module.exports = { notifyLessonChange }
