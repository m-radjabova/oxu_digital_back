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
const OpenLesson = require('../models/OpenLesson')
const SocialSubmission = require('../models/SocialSubmission')
const SavedView = require('../models/SavedView')
const ChangeHistory = require('../models/ChangeHistory')
const { addDays, getWeekStart, getTodayDateKey, parseDateKey } = require('../utils/week')
const { isPastAvailability } = require('../utils/availabilityTime')
const { lockCatalog } = require('../services/academicPositions')
const { emitRealtime } = require('../utils/realtimeEvents')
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
  res.json([...rows, ...events.map((e) => ({ id: String(e._id), title: e.title, date: e.date, type: e.type, description: e.description, period: e.period ?? null }))])
}))
router.post('/calendar', asyncHandler(async (req, res) => {
  const { title, date, type, description = '', period = null } = req.body
  if (typeof title !== 'string' || !title.trim() || title.length > 160 || !parseDateKey(date) || !['conference', 'deadline'].includes(type) || typeof description !== 'string' || description.length > 1000) return res.status(400).json({ message: 'Tadbir ma’lumotlarini tekshiring.' })
  if (date <= getTodayDateKey()) return res.status(400).json({ message: 'Tadbirni faqat ertangi yoki undan keyingi kunga qo‘shish mumkin.' })
  if (['teacher', 'department_head'].includes(req.user.role) && type === 'conference' && period === null) return res.status(400).json({ message: 'Konferensiya jadvalda ko‘rinishi uchun parani tanlang.' })
  if (period !== null && (!['teacher', 'department_head'].includes(req.user.role) || !Number.isInteger(period) || period < 1 || period > 8 || parseDateKey(date).getUTCDay() === 0 || isPastAvailability(date, period))) return res.status(400).json({ message: 'Kelgusi dushanba–shanba kunidagi 1–8-paralardan birini tanlang.' })
  let event
  if (period === null) event = await CalendarEvent.create({ owner: req.user._id, title: title.trim(), date, type, description: description.trim() })
  else {
    const weekStart = getWeekStart(date), dayOfWeek = (parseDateKey(date).getUTCDay() + 6) % 7 + 1
    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        await lockCatalog(session)
        if (await Lesson.exists({ teacher: req.user._id, weekStart, dayOfWeek, period, status: { $ne: 'cancelled' } }).session(session) || await CalendarEvent.exists({ owner: req.user._id, date, period }).session(session)) { const error = new Error('Bu parada dars yoki boshqa tadbir mavjud.'); error.code = 'EVENT_CONFLICT'; throw error }
        ;[event] = await CalendarEvent.create([{ owner: req.user._id, title: title.trim(), date, type, description: description.trim(), period }], { session })
      })
    } catch (error) { if (error.code === 'EVENT_CONFLICT') return res.status(409).json({ message: error.message }); throw error } finally { await session.endSession() }
    emitRealtime(req, ['role:admin', `user:${req.user._id}`], { type: 'teacher-availability:changed', teacherId: String(req.user._id), weekStart })
  }
  res.status(201).json(event)
}))
router.delete('/calendar/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Identifikator noto‘g‘ri.' })
  const event = await CalendarEvent.findOneAndDelete({ _id: req.params.id, owner: req.user._id })
  if (!event) return res.status(404).json({ message: 'Tadbir topilmadi.' })
  if (event.period) emitRealtime(req, ['role:admin', `user:${req.user._id}`], { type: 'teacher-availability:changed', teacherId: String(req.user._id), weekStart: getWeekStart(event.date) })
  res.status(204).end()
}))
router.get('/today-tasks', asyncHandler(async (req, res) => {
  const today = getTodayDateKey()
  const tasks = []
  if (['teacher', 'department_head'].includes(req.user.role)) {
    const lessons = await Lesson.find({ teacher: req.user._id, status: 'planned', weekStart: { $lte: today } }).select('_id subject weekStart dayOfWeek period').populate('subject', 'name').lean()
    const todayLessons = lessons.filter((lesson) => addDays(lesson.weekStart, lesson.dayOfWeek - 1) === today)
    const attendance = await Attendance.find({ lesson: { $in: todayLessons.map((lesson) => lesson._id) } }).select('lesson').lean()
    const recorded = new Set(attendance.map((item) => String(item.lesson)))
    const pending = todayLessons.filter((lesson) => !recorded.has(String(lesson._id))).slice(0, 5)
    for (const lesson of pending) tasks.push({
      id: `attendance:${lesson._id}`,
      title: `${lesson.period}-para: davomati kiritilmagan`,
      detail: lesson.subject?.name || 'Bugungi dars',
      link: attendanceNotificationLink(lesson._id, today),
      tone: 'warning',
    })
  }
  if (req.user.role === 'admin') {
    const [groups, planned] = await Promise.all([
      Group.find({ isActive: true }).select('_id name').lean(),
      Lesson.find({ status: { $ne: 'cancelled' } }).select('groups').lean(),
    ])
    const scheduled = new Set(planned.flatMap((lesson) => lesson.groups.map(String)))
    const missing = groups.filter((group) => !scheduled.has(String(group._id))).slice(0, 5)
    for (const group of missing) tasks.push({
      id: `group:${group._id}`,
      title: 'Jadvalga guruh kiritilmagan',
      detail: group.name,
      link: '/admin/groups',
      tone: 'warning',
    })
  }
  if (req.user.role === 'scientific_department') {
    const [openLessons, submissions] = await Promise.all([
      OpenLesson.countDocuments({ status: { $in: ['pending', 'report_review'] } }),
      SocialSubmission.countDocuments({ status: 'pending' }),
    ])
    if (openLessons) tasks.push({ id: 'open-lessons', title: `${openLessons} ta ochiq dars tekshiruv kutmoqda`, detail: 'Ilmiy hisobotlar', link: '/scientific_department/open-lessons', tone: 'warning' })
    if (submissions) tasks.push({ id: 'social-submissions', title: `${submissions} ta ijtimoiy faoliyat kutmoqda`, detail: 'Ijtimoiy hisobotlar', link: '/scientific_department/social-submissions', tone: 'info' })
  }
  res.json({ date: today, tasks })
}))
router.get('/saved-views', asyncHandler(async (req, res) => {
  const scopeName = typeof req.query.scope === 'string' ? req.query.scope.trim().slice(0, 50) : ''
  if (!scopeName) return res.status(400).json({ message: 'Ko‘rinish sohasi kerak.' })
  const items = await SavedView.find({ owner: req.user._id, scope: scopeName }).sort({ updatedAt: -1 }).lean()
  res.json({ items: items.map((item) => ({ id: String(item._id), name: item.name, filters: item.filters })) })
}))
router.post('/saved-views', asyncHandler(async (req, res) => {
  const { scope: scopeName, name, filters } = req.body || {}
  if (typeof scopeName !== 'string' || !scopeName.trim() || scopeName.length > 50 ||
      typeof name !== 'string' || !name.trim() || name.length > 100 ||
      !filters || typeof filters !== 'object' || Array.isArray(filters)) {
    return res.status(400).json({ message: 'Ko‘rinish nomi va filtrlarini tekshiring.' })
  }
  try {
    const item = await SavedView.create({ owner: req.user._id, scope: scopeName.trim(), name: name.trim(), filters })
    res.status(201).json({ id: String(item._id), name: item.name, filters: item.filters })
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Bu nomdagi saqlangan ko‘rinish mavjud.' })
    throw error
  }
}))
router.delete('/saved-views/:id', asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Identifikator noto‘g‘ri.' })
  const item = await SavedView.findOneAndDelete({ _id: req.params.id, owner: req.user._id })
  if (!item) return res.status(404).json({ message: 'Saqlangan ko‘rinish topilmadi.' })
  res.status(204).end()
}))
router.get('/history', asyncHandler(async (req, res) => {
  const { entityType, entityId } = req.query
  if (!['lesson', 'penalty', 'bonus', 'salary', 'calendar'].includes(entityType) || !mongoose.isValidObjectId(entityId)) {
    return res.status(400).json({ message: 'Tarix obyekti noto‘g‘ri.' })
  }
  const items = await ChangeHistory.find({ entityType, entityId }).populate('actor', 'name role').sort({ createdAt: -1 }).limit(100).lean()
  res.json({ items: items.map((item) => ({ id: String(item._id), actor: item.actor ? { id: String(item.actor._id), name: item.actor.name } : null, action: item.action, changes: item.changes, note: item.note, createdAt: item.createdAt })) })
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
