const express = require('express')
const mongoose = require('mongoose')
const SocialSubmission = require('../models/SocialSubmission')
const Notification = require('../models/Notification')
const User = require('../models/User')
const { validateSocialLinks } = require('../utils/socialLinks')
const { requireAuth, allowRoles } = require('../middleware/auth')
const asyncHandler = require('../middleware/asyncHandler')
const { emitRealtime } = require('../utils/realtimeEvents')
const router = express.Router()
router.use(requireAuth)
router.get('/', allowRoles('teacher', 'department_head', 'scientific_department'), asyncHandler(async (req, res) => {
  const { page = '1', limit = '10', status = 'all', search = '' } = req.query
  if ([page, limit, status, search].some(value => typeof value !== 'string') ||
      !/^[1-9]\d{0,6}$/.test(page) || !['10', '20', '50'].includes(limit) ||
      !['all', 'pending', 'approved', 'rejected'].includes(status) || search.length > 200) {
    return res.status(400).json({ message: 'Sahifa, limit yoki filtr noto‘g‘ri.' })
  }
  const base = req.user.role === 'scientific_department' ? {} : { teacher: req.user._id }
  const term = search.trim()
  if (term) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const regex = new RegExp(escaped, 'i')
    const teachers = req.user.role === 'scientific_department' ? await User.find({ role: { $in: ['teacher', 'department_head'] }, name: regex }).select('_id').lean() : []
    base.$or = [{ description: regex }, { platform: regex }, { url: regex }, ...(teachers.length ? [{ teacher: { $in: teachers.map(item => item._id) } }] : [])]
  }
  const filter = status === 'all' ? base : { ...base, status }
  const [total, groups] = await Promise.all([
    SocialSubmission.countDocuments(filter),
    SocialSubmission.aggregate([{ $match: { ...base, ...(base.teacher ? { teacher: new mongoose.Types.ObjectId(String(base.teacher)) } : {}) } }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
  ])
  const pages = Math.max(1, Math.ceil(total / Number(limit)))
  const currentPage = Math.min(Number(page), pages)
  const items = await SocialSubmission.find(filter).select('teacher platform url description status reviewNote createdAt').populate('teacher', 'name').sort({ createdAt: -1, _id: -1 }).skip((currentPage - 1) * Number(limit)).limit(Number(limit)).lean()
  const counts = { all: 0, pending: 0, approved: 0, rejected: 0 }
  for (const group of groups) { if (Object.hasOwn(counts, group._id) && group._id !== 'all') { counts[group._id] = group.count; counts.all += group.count } }
  res.json({ items: items.map(({ _id, ...item }) => ({ ...item, id: String(_id) })), total, page: currentPage, pages, limit: Number(limit), counts })
}))
router.post('/', allowRoles('teacher', 'department_head'), asyncHandler(async (req, res) => {
  const { platform, url, description = '' } = req.body || {}
  if (!['instagram', 'youtube'].includes(platform) || typeof description !== 'string' || description.trim().length > 500) return res.status(400).json({ message: 'Platforma va izohni tekshiring.' })
  const links = validateSocialLinks({ [platform]: url })
  if (!links || !links[platform]) return res.status(400).json({ message: 'Tanlangan platformaning to‘liq HTTPS havolasini kiriting.' })
  const item = await SocialSubmission.create({ teacher: req.user._id, platform, url: links[platform], description: description.trim() })
  emitRealtime(req, ['role:scientific_department'], { type: 'salary:changed' })
  res.status(201).json({ id: item.id })
}))
router.patch('/:id/review', allowRoles('scientific_department'), asyncHandler(async (req, res) => {
  const { status, note = '' } = req.body || {}
  if (!mongoose.isValidObjectId(req.params.id) || !['approved', 'rejected'].includes(status) || typeof note !== 'string' || note.trim().length > 1000 || (status === 'rejected' && !note.trim())) return res.status(400).json({ message: 'Qaror va rad etish sababini tekshiring.' })
  const item = await SocialSubmission.findOneAndUpdate({ _id: req.params.id, status: 'pending' }, { status, reviewNote: note.trim(), reviewedBy: req.user._id, reviewedAt: new Date() }, { new: true, runValidators: true })
  if (!item) return res.status(409).json({ message: 'Ariza topilmadi yoki ko‘rib chiqilgan.' })
  void Notification.create({ recipient: item.teacher, title: status === 'approved' ? 'Ijtimoiy tarmoq arizasi tasdiqlandi' : 'Ijtimoiy tarmoq arizasi rad etildi', message: note.trim() || 'Arizangiz ko‘rib chiqildi.', link: '/teacher/social-submissions' }).catch(error => console.error('[Notification]', error.message))
  emitRealtime(req, ['role:scientific_department', `user:${item.teacher}`], { type: 'salary:changed' })
  res.json({ message: 'Qaror saqlandi.' })
}))
module.exports = router
