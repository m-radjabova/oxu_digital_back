const { attendanceNotificationLink, normalizeNotificationLink } = require('../utils/notificationLink')
const express = require('express')
const mongoose = require('mongoose')
const { requireAuth } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const Lesson = require('../models/Lesson')
const User = require('../models/User')
const Subject = require('../models/Subject')
const Group = require('../models/Group')
const Article = require('../models/Article')
const Attendance = require('../models/Attendance')
const CalendarEvent = require('../models/CalendarEvent')
const Notification = require('../models/Notification')
const { addDays, getTodayDateKey, parseDateKey } = require('../utils/week')
const { PERIOD_TIMES } = require('../services/telegramNotification')
const router = express.Router()
router.use(requireAuth)
const scope = (user) => user.role === 'admin' ? {} : user.role === 'student' ? { groups: user.group?._id || null } : { teacher: user._id }
const prefix = (user) => user.role === 'department_head' ? 'teacher' : user.role
router.get('/search', asyncHandler(async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : ''
  if (q.length < 2) return res.json([])
  const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  const lessons = req.user.role === 'admin' ? [] : await Lesson.find(scope(req.user)).select('subject groups').lean()
  const subjectIds = [...new Set(lessons.map((x) => String(x.subject)))]
  const groupIds = [...new Set(lessons.flatMap((x) => x.groups.map(String)))]
  const admin = req.user.role === 'admin', student = req.user.role === 'student', base = prefix(req.user)
  const [subjects, groups, students, docs] = await Promise.all([
    Subject.find({ ...(admin ? {} : { _id: { $in: subjectIds } }), $or: [{ name: pattern }, { code: pattern }] }).select('name code').limit(8).lean(),
    Group.find({ ...(admin ? {} : { _id: { $in: groupIds } }), name: pattern }).select('name').limit(8).lean(),
    student ? [] : User.find({ role: 'student', ...(admin ? {} : { group: { $in: groupIds } }), name: pattern }).select('name').limit(8).lean(),
    student ? [] : Article.find({ ...(admin ? {} : { teacher: req.user._id }), documentName: pattern }).select('documentName').limit(8).lean(),
  ])
  const schedule = admin ? '/admin/groups' : `/${base}/schedule`
  res.json([...subjects.map((x) => ({ id: String(x._id), label: x.name, detail: x.code || 'Fan', type: 'Fan', link: admin ? '/admin/subjects' : schedule })), ...groups.map((x) => ({ id: String(x._id), label: x.name, type: 'Guruh', link: schedule })), ...students.map((x) => ({ id: String(x._id), label: x.name, type: 'Talaba', link: admin ? '/admin/accounts' : '/teacher/schedule' })), ...docs.map((x) => ({ id: String(x._id), label: x.documentName, type: 'Hujjat', link: admin ? '/admin/research' : '/teacher/documents' }))])
}))
router.get('/calendar', asyncHandler(async (req, res) => {
  const { from, to } = req.query
  if (!parseDateKey(from) || !parseDateKey(to) || from > to || addDays(from, 93) < to) return res.status(400).json({ message: 'Kalendar davrini tekshiring.' })
  const [lessons, events] = await Promise.all([Lesson.find({ ...scope(req.user), status: { $ne: 'cancelled' }, weekStart: { $gte: addDays(from, -6), $lte: to } }).select('subject groups weekStart dayOfWeek period room type').populate('subject', 'name').populate('groups', 'name').lean(), CalendarEvent.find({ owner: req.user._id, date: { $gte: from, $lte: to } }).sort({ date: 1 }).lean()])
  const rows = lessons.map((l) => ({ id: String(l._id), title: l.subject?.name || 'Dars', date: addDays(l.weekStart, l.dayOfWeek - 1), type: 'lesson', description: `${l.period}-para · ${(l.groups || []).map((g) => g.name).join(', ')} · ${l.room || ''}` })).filter((x) => x.date >= from && x.date <= to)
  res.json([...rows, ...events.map((e) => ({ id: String(e._id), title: e.title, date: e.date, type: e.type, description: e.description }))])
}))
router.post('/calendar', asyncHandler(async (req, res) => {
  const { title, date, type, description = '' } = req.body
  if (typeof title !== 'string' || !title.trim() || title.length > 160 || !parseDateKey(date) || !['conference', 'deadline'].includes(type) || typeof description !== 'string' || description.length > 1000) return res.status(400).json({ message: 'Tadbir ma’lumotlarini tekshiring.' })
  const event = await CalendarEvent.create({ owner: req.user._id, title: title.trim(), date, type, description: description.trim() })
  res.status(201).json(event)
}))
router.delete('/calendar/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Identifikator noto‘g‘ri.' })
  const event = await CalendarEvent.findOneAndDelete({ _id: req.params.id, owner: req.user._id })
  if (!event) return res.status(404).json({ message: 'Tadbir topilmadi.' })
  res.status(204).end()
}))
router.get('/notifications', asyncHandler(async (req, res) => {
  if (['teacher', 'department_head'].includes(req.user.role)) {
    const today = getTodayDateKey()
    const lessons = await Lesson.find({ teacher: req.user._id, status: 'planned', weekStart: { $gte: addDays(today, -6), $lte: today } }).select('subject weekStart dayOfWeek period').populate('subject', 'name').lean()
    const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
    const current = lessons.filter((l) => addDays(l.weekStart, l.dayOfWeek - 1) === today && PERIOD_TIMES[l.period] && time >= PERIOD_TIMES[l.period].slice(0, 5))
    const attendance = await Attendance.find({ lesson: { $in: current.map((l) => l._id) }, date: today }).select('lesson').lean()
    const recorded = new Set(attendance.map((a) => String(a.lesson)))
    await Promise.all(current.filter((l) => !recorded.has(String(l._id))).map((l) => Notification.updateOne({ recipient: req.user._id, key: `attendance:${l._id}:${today}` }, { $setOnInsert: { title: 'Davomatni kiriting', message: l.subject?.name || 'Bugungi dars', link: attendanceNotificationLink(l._id, today) } }, { upsert: true })))
    await Notification.deleteMany({ recipient: req.user._id, key: { $regex: '^attendance:' }, createdAt: { $lt: new Date(Date.now() - 30 * 86400000) } })
    if (recorded.size) await Notification.deleteMany({ recipient: req.user._id, key: { $in: [...recorded].map((id) => `attendance:${id}:${today}`) } })
  }
  await Notification.deleteMany({
    recipient: req.user._id,
    readAt: { $ne: null, $lte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
  })
  const [items, unread] = await Promise.all([Notification.find({ recipient: req.user._id }).sort({ createdAt: -1 }).limit(50).lean(), Notification.countDocuments({ recipient: req.user._id, readAt: null })])
  res.json({ items: items.map(normalizeNotificationLink), unread })
}))
router.patch('/notifications/read-all', asyncHandler(async (req, res) => {
  const result = await Notification.updateMany({ recipient: req.user._id, readAt: null }, { $set: { readAt: new Date() } })
  res.json({ updated: result.modifiedCount })
}))
router.patch('/notifications/:id/read', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Identifikator noto‘g‘ri.' })
  const item = await Notification.findOneAndUpdate({ _id: req.params.id, recipient: req.user._id }, { readAt: new Date() }, { new: true })
  if (!item) return res.status(404).json({ message: 'Bildirishnoma topilmadi.' })
  res.json(item)
}))
module.exports = router
