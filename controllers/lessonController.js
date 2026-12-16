const { notifyLessonChange } = require('../services/workspaceNotification')
const mongoose = require('mongoose')
const { lockCatalog } = require('../services/academicPositions')
const { validateLessonQuota } = require('../services/teacherQuota')
const Room = require('../models/Room')
const Attendance = require('../models/Attendance')
const Group = require('../models/Group')
const Lesson = require('../models/Lesson')
const Subject = require('../models/Subject')
const TeacherAvailability = require('../models/TeacherAvailability')
const CalendarEvent = require('../models/CalendarEvent')
const User = require('../models/User')
const { notifyTeacherLesson } = require('../services/telegramNotification')
const { canTeachSubject } = require('../utils/teacherSubjects')
const { formatRoomName, normalizeRoomKey, roomMatchPattern } = require('../utils/room')
const { getWeekStart, addDays, getTodayDateKey } = require('../utils/week')
const { resolveDirectionScope } = require('../utils/academicStructure')
const { emitRealtime, lessonChangedEvent, roomsForLessons } = require('../utils/realtimeEvents')
const { ACADEMIC_HOURS_PER_PAIR, PAIR_DURATION_MINUTES, reserveHours, releaseHours } = require('../utils/academicLoad')
const { validateGroupSchedule } = require('../utils/groupSchedule')
const ChangeHistory = require('../models/ChangeHistory')

async function populateLesson(query) {
  const result = await query
    .populate('groups', 'name year educationForm admissionYear')
    .populate('subject', 'name color')
    .populate('teacher', 'name email telegramId')
    .populate('substitution.originalTeacher', 'name email')
    .populate({ path: 'roomId', select: 'number building kind', populate: { path: 'building', select: 'name' } })
  const lessons = Array.isArray(result) ? result : [result]
  for (const lesson of lessons) {
    if (lesson?.roomId?.building?.name) {
      lesson.room = formatRoomName(lesson.roomId.building.name, lesson.roomId.number)
    }
  }
  return result
}

const LESSON_TYPES = ['lecture', 'practice', 'lab']
const MAX_LECTURE_GROUPS = 6

function normalizeGroupIds(body) {
  const raw = Array.isArray(body?.groupIds)
    ? body.groupIds
    : body?.groupId
      ? [body.groupId]
      : []
  return [...new Set(raw.map((groupId) => String(groupId)))]
}

async function listLessons(req, res) {
  const filter = {}
  const directionScope = await resolveDirectionScope(req.query)
  if (directionScope?.error) return res.status(400).json({ message: directionScope.error })
  if (directionScope && req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Ta’lim tuzilmasi filtrlari faqat administrator uchun.' })
  }
  if (directionScope && !directionScope.directionIds.length) return res.json([])

  if (['teacher', 'department_head'].includes(req.user.role)) {
    filter.teacher = req.user._id
  } else if (req.user.role === 'student') {
    if (!req.user.group) return res.json([])
    filter.groups = req.user.group._id
  } else {
    if (req.query.teacherId) filter.teacher = req.query.teacherId
    if (req.query.teacherIds !== undefined) {
      const teacherIds = typeof req.query.teacherIds === 'string'
        ? req.query.teacherIds.split(',').filter(Boolean)
        : []
      if (
        !teacherIds.length ||
        teacherIds.length > 15 ||
        teacherIds.some((teacherId) => !mongoose.isValidObjectId(teacherId))
      ) {
        return res.status(400).json({ message: 'Eng ko‘pi bilan 15 ta to‘g‘ri o‘qituvchi identifikatorini yuboring.' })
      }
      filter.teacher = { $in: teacherIds }
    }
  }

  const groupFilters = []
  if (req.user.role === 'admin' && req.query.groupId) {
    groupFilters.push({ groups: req.query.groupId })
  }
  if (directionScope) {
    const groups = await Group.find({ direction: { $in: directionScope.directionIds } }).select('_id').lean()
    if (!groups.length) return res.json([])
    groupFilters.push({ groups: { $in: groups.map(({ _id }) => _id) } })
  }
  if (groupFilters.length === 1) filter.groups = groupFilters[0].groups
  if (groupFilters.length > 1) filter.$and = groupFilters

  if (req.query.dayOfWeek) filter.dayOfWeek = Number(req.query.dayOfWeek)

  if (req.query.weekStart !== undefined) {
    const weekStart = typeof req.query.weekStart === 'string' && req.query.weekStart
      ? getWeekStart(req.query.weekStart)
      : null
    if (!weekStart) {
      return res.status(400).json({ message: 'Hafta sanasi YYYY-MM-DD formatida bo‘lishi kerak.' })
    }
    filter.weekStart = weekStart
  }

  res.json(await populateLesson(Lesson.find(filter).sort({ dayOfWeek: 1, period: 1 })))
}

async function validateLessonFields(input, currentLessonId = null) {
  const body = input && typeof input === 'object' ? input : {}
  const { subjectId, teacherId, roomId, dayOfWeek, period, weekStart: rawWeekStart, type: rawType } = body
  const type = rawType === undefined ? 'lecture' : String(rawType)
  const groupIds = normalizeGroupIds(body)
  const day = Number(dayOfWeek)
  const lessonPeriod = Number(period)
  const weekStart = typeof rawWeekStart === 'string' && rawWeekStart ? getWeekStart(rawWeekStart) : null
  if (
    !groupIds.length ||
    groupIds.length > MAX_LECTURE_GROUPS ||
    groupIds.some((groupId) => !mongoose.isValidObjectId(groupId)) ||
    !LESSON_TYPES.includes(type) ||
    (type !== 'lecture' && groupIds.length !== 1) ||
    !mongoose.isValidObjectId(subjectId) ||
    !mongoose.isValidObjectId(teacherId) ||
    !Number.isInteger(day) || day < 1 || day > 6 ||
    !Number.isInteger(lessonPeriod) || lessonPeriod < 1 || lessonPeriod > 8 ||
    !weekStart ||
    !mongoose.isValidObjectId(roomId)
  ) {
    return {
      error: 'Guruh, fan, o‘qituvchi, xona, dars turi, hafta, hafta kuni va para ma’lumotlarini tekshiring. Ma’ruzaga 6 tagacha guruh, amaliyot va laboratoriyaga bitta guruh tanlanadi.',
    }
  }

  const lessonDate = addDays(weekStart, day - 1)
  const todayDate = getTodayDateKey()
  if (!lessonDate || lessonDate <= todayDate) {
    return {
      error: 'Dars faqat kamida 1 kun oldin (ertangi va kelgusi kunlarga) rejalashtirilishi mumkin. Bugungi va o‘tgan kunlarga dars qo‘yib bo‘lmaydi.',
    }
  }

  const [groups, subject, teacher, roomRecord, currentLesson, studentCount] = await Promise.all([
    Group.find({ _id: { $in: groupIds } }).select('isActive').lean(),
    Subject.findById(subjectId).select('name groups hours'),
    User.findById(teacherId).select('role isActive subjects'),
    Room.findById(roomId).populate('building', 'name isActive'),
    currentLessonId ? Lesson.findById(currentLessonId).select('groups').lean() : null,
    User.countDocuments({ role: 'student', isActive: true, group: { $in: groupIds } }),
  ])
  if (groups.length !== groupIds.length) {
    return { error: 'Tanlangan guruhlardan biri topilmadi.' }
  }
  if (!subject || !teacher || !['teacher', 'department_head'].includes(teacher.role) || teacher.isActive === false) {
    return { error: 'Tanlangan fan yoki faol o‘qituvchi topilmadi.' }
  }
  const assignedGroups = new Set((subject.groups || []).map((groupId) => groupId.toString()))
  if (groupIds.some((groupId) => !assignedGroups.has(groupId))) {
    return { error: 'Tanlangan guruhlardan biri ushbu fanga biriktirilmagan.' }
  }
  if (!roomRecord || !roomRecord.building || roomRecord.isActive === false || roomRecord.building.isActive === false) {
    return { error: 'Faol binodagi faol xonani tanlang.' }
  }
  const roomSupportsLesson = roomRecord.kind === 'multi'
    || (type === 'lab'
      ? roomRecord.kind === 'laboratory'
      : roomRecord.kind !== 'laboratory')
  if (!roomSupportsLesson) {
    return { error: 'Tanlangan dars turi uchun bu xona mos emas.' }
  }
  if (studentCount > roomRecord.capacity) {
    return { error: `Tanlangan guruhlarda ${studentCount} talaba bor, xona sig‘imi esa ${roomRecord.capacity} o‘rin.` }
  }

  // Yangi dars faqat faol guruhlarga qo‘shiladi; tahrirlashda mavjud nofaol guruh qoldirilishi mumkin.
  const currentGroupIds = new Set((currentLesson?.groups || []).map((groupId) => groupId.toString()))
  if (groups.some((group) => group.isActive === false && !currentGroupIds.has(group._id.toString()))) {
    return { error: 'Nofaol guruhni tanlab bo‘lmaydi. Avval guruhni faollashtiring.' }
  }

  // Jadvaldagi eski darslar ruxsat bermaydi; faqat hisobda biriktirilgan fan tanlanadi.
  if (!canTeachSubject(teacher.subjects || [], subjectId)) {
    return { error: 'Bu fan o‘qituvchiga biriktirilmagan. Hisoblar bo‘limida o‘qituvchiga fanni qo‘shing.' }
  }

  // Bir parada bir o‘qituvchi va bir guruh faqat bitta darsda bo‘lishi mumkin.
  const slotFilter = { weekStart, dayOfWeek: day, period: lessonPeriod }
  if (currentLessonId) slotFilter._id = { $ne: currentLessonId }

  const [teacherClash, groupClash, teacherAvailability] = await Promise.all([
    Lesson.exists({ ...slotFilter, teacher: teacherId }),
    Lesson.exists({ ...slotFilter, groups: { $in: groupIds } }),
    TeacherAvailability.exists({ teacher: teacherId, weekStart, dayOfWeek: day, period: lessonPeriod }),
  ])
  if (teacherClash) {
    return { conflict: 'O‘qituvchining bu parada boshqa darsi bor. Boshqa para yoki o‘qituvchini tanlang.' }
  }
  if (groupClash) {
    return { conflict: 'Tanlangan guruhlardan biri bu parada boshqa darsga biriktirilgan. Bir guruhga bir parada faqat bitta dars qo‘yiladi.' }
  }
  if (teacherAvailability) {
    return { conflict: 'O‘qituvchi bu vaqtni band qilib qo‘ygan.' }
  }

  const normalizedRoom = formatRoomName(roomRecord.building.name, roomRecord.number)
  const roomKey = normalizeRoomKey(normalizedRoom)
  const [roomIdClash, roomNameClash] = await Promise.all([
    Lesson.exists({ ...slotFilter, roomId }),
    Lesson.exists({
      ...slotFilter,
      $or: [
        { roomKey },
        { room: roomMatchPattern(roomKey) },
      ],
    }),
  ])
  if (roomIdClash || roomNameClash) {
    return { conflict: `“${normalizedRoom}” xona bu hafta, shu kun va ${lessonPeriod}-parada band. Boshqa xona yoki para tanlang.` }
  }

  return {
    value: {
      groups: groupIds,
      type,
      subject: subjectId,
      teacher: teacherId,
      roomId: roomRecord._id,
      dayOfWeek: day,
      period: lessonPeriod,
      weekStart,
      room: normalizedRoom,
      roomKey,
      durationMinutes: PAIR_DURATION_MINUTES,
      academicHours: ACADEMIC_HOURS_PER_PAIR,
      status: 'planned',
    },
    subject,
  }
}

function isDuplicateSlotError(error) {
  return Boolean(error && error.code === 11000)
}

function isDuplicateRoomError(error) {
  return Boolean(error?.keyPattern?.roomKey || error?.keyPattern?.roomId)
}

function duplicateSlotMessage() {
  return 'Bu haftada tanlangan o‘qituvchi yoki guruh uchun bu para allaqachon band.'
}

function duplicateRoomMessage(room) {
  return `“${room}” xona bu hafta, shu kun va para band. Boshqa xona yoki para tanlang.`
}

function subjectHoursMessage(error) {
  return error?.code === 'SUBJECT_HOURS_EXCEEDED' || /fan yuklamasida soat ajratilmagan/.test(error?.message || '')
}

async function createLesson(req, res) {
  const result = await validateLessonFields(req.body)
  if (result.error) return res.status(400).json({ message: result.error })
  if (result.conflict) return res.status(409).json({ message: result.conflict })

  try {
    const session = await mongoose.startSession()
    let lesson
    try {
      await session.withTransaction(async () => {
        const catalog = await lockCatalog(session)
        await validateCalendarConflict(result.value, session)
        await validateLessonQuota({ lesson: result.value, items: catalog.items, session })
        await validateGroupSchedule({ newLesson: result.value, session })
        await reserveHours({ subject: result.subject, groupIds: result.value.groups, type: result.value.type, session })
        lesson = await Lesson.create([result.value], { session }).then(([item]) => item)
      })
    } finally {
      await session.endSession()
    }
    const populated = await populateLesson(Lesson.findById(lesson._id))
    emitRealtime(
      req,
      roomsForLessons([populated]),
      lessonChangedEvent(populated._id, [populated], 'created'),
    )

    void notifyLessonChange([populated], 'created').catch((error) => console.error('[Notification]', error.message))
    // O'qituvchiga Telegram xabar yuborish
    notifyTeacherLesson({ lesson: populated, action: 'created' }).catch((notifyError) => {
      console.error('[LessonController] Telegram notification failed:', notifyError.message)
    })
    void ChangeHistory.create({
      entityType: 'lesson',
      entityId: lesson._id,
      actor: req.user._id,
      action: 'created',
      changes: [{ field: 'slot', from: null, to: `${populated.dayOfWeek}-kun, ${populated.period}-para` }, { field: 'room', from: null, to: populated.room || '' }],
    }).catch((error) => console.error('[ChangeHistory]', error.message))

    res.status(201).json(populated)
  } catch (error) {
    if (error?.code === 'EVENT_CONFLICT' || error?.code === 'TEACHER_QUOTA' || error?.code === 'GROUP_SCHEDULE_GAP' || subjectHoursMessage(error)) return res.status(409).json({ message: error.message })
    if (isDuplicateRoomError(error)) return res.status(409).json({ message: duplicateRoomMessage(result.value.room) })
    if (isDuplicateSlotError(error)) return res.status(409).json({ message: duplicateSlotMessage() })
    throw error
  }
}

async function validateCalendarConflict(lesson, session) {
  if (await CalendarEvent.exists({ owner: lesson.teacher, date: addDays(lesson.weekStart, lesson.dayOfWeek - 1), period: lesson.period }).session(session)) {
    const error = new Error('O‘qituvchining bu parada tadbiri bor. Boshqa vaqt yoki o‘qituvchini tanlang.')
    error.code = 'EVENT_CONFLICT'
    throw error
  }
}

async function substituteLesson(req, res) {
  const { teacherId, reason } = req.body || {}
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(teacherId) || typeof reason !== 'string' || !reason.trim() || reason.trim().length > 1000) return res.status(400).json({ message: 'O‘rinbosar va sababni kiriting.' })
  const lesson = await Lesson.findById(req.params.id).lean()
  if (!lesson) return res.status(404).json({ message: 'Dars topilmadi.' })
  if (lesson.status !== 'planned' || lesson.substitution?.originalTeacher || addDays(lesson.weekStart, lesson.dayOfWeek - 1) <= getTodayDateKey() || String(lesson.teacher) === teacherId) return res.status(409).json({ message: 'Darsni almashtirish faqat kelgusi kundagi, hali almashtirilmagan rejalashtirilgan dars uchun mumkin.' })
  const [teacher, clash, unavailable, attendance] = await Promise.all([
    User.findById(teacherId).select('role isActive subjects').lean(),
    Lesson.exists({ teacher: teacherId, weekStart: lesson.weekStart, dayOfWeek: lesson.dayOfWeek, period: lesson.period, _id: { $ne: lesson._id } }),
    TeacherAvailability.exists({ teacher: teacherId, weekStart: lesson.weekStart, dayOfWeek: lesson.dayOfWeek, period: lesson.period }),
    Attendance.exists({ lesson: lesson._id }),
  ])
  if (!teacher || !['teacher', 'department_head'].includes(teacher.role) || teacher.isActive === false || !canTeachSubject(teacher.subjects || [], lesson.subject)) return res.status(400).json({ message: 'Faol va ushbu fanga biriktirilgan o‘qituvchini tanlang.' })
  if (clash || unavailable) return res.status(409).json({ message: 'O‘rinbosar bu vaqtda band.' })
  if (attendance) return res.status(409).json({ message: 'Davomati olingan dars o‘qituvchisini almashtirib bo‘lmaydi.' })
  try {
    const session = await mongoose.startSession()
    let updated
    try { await session.withTransaction(async () => {
      await lockCatalog(session)
      await validateCalendarConflict({ ...lesson, teacher: teacherId }, session)
      updated = await Lesson.findOneAndUpdate({ _id: lesson._id, teacher: lesson.teacher, status: 'planned', 'substitution.originalTeacher': { $exists: false } }, { $set: { teacher: teacherId, substitution: { originalTeacher: lesson.teacher, reason: reason.trim(), assignedBy: req.user._id, assignedAt: new Date() } } }, { new: true, runValidators: true, session })
    }) } finally { await session.endSession() }
    if (!updated) return res.status(409).json({ message: 'Dars o‘zgargan. Jadvalni yangilang.' })
    const populated = await populateLesson(Lesson.findById(updated._id))
    emitRealtime(req, roomsForLessons([lesson, populated]), lessonChangedEvent(updated._id, [lesson, populated], 'updated'))
    void ChangeHistory.create({
      entityType: 'lesson',
      entityId: updated._id,
      actor: req.user._id,
      action: 'substituted',
      changes: [{ field: 'teacher', from: String(lesson.teacher), to: teacherId }],
      note: reason.trim(),
    }).catch((error) => console.error('[ChangeHistory]', error.message))
    res.json(populated)
  } catch (error) { if (error.code === 'EVENT_CONFLICT') return res.status(409).json({ message: error.message }); if (error.code === 11000) return res.status(409).json({ message: 'O‘rinbosarning bu vaqtda boshqa darsi bor.' }); throw error }
}

async function updateLesson(req, res) {
  const existingLesson = await populateLesson(Lesson.findById(req.params.id))
  if (!existingLesson) return res.status(404).json({ message: 'Dars topilmadi.' })
  if (existingLesson.substitution?.originalTeacher) return res.status(409).json({ message: 'O‘qituvchisi almashtirilgan darsni bu shaklda o‘zgartirib bo‘lmaydi.' })

  const result = await validateLessonFields(req.body, req.params.id)
  if (result.error) return res.status(400).json({ message: result.error })
  if (result.conflict) return res.status(409).json({ message: result.conflict })

  try {
    const session = await mongoose.startSession()
    let lesson
    try {
      await session.withTransaction(async () => {
        const catalog = await lockCatalog(session)
        await validateCalendarConflict(result.value, session)
        await validateLessonQuota({ lesson: result.value, excludeId: req.params.id, items: catalog.items, session })
        const rawExisting = await Lesson.findById(req.params.id).session(session)
        if (!rawExisting) throw new Error('Dars topilmadi.')
        await validateGroupSchedule({ oldLesson: rawExisting, newLesson: result.value, session })
        const oldSubject = await Subject.findById(rawExisting.subject).select('hours').session(session)
        if (!oldSubject) throw new Error('Eski darsning fani topilmadi.')
        await releaseHours({ subjectId: rawExisting.subject, groupIds: rawExisting.groups.map(String), type: rawExisting.type, academicHours: rawExisting.academicHours || ACADEMIC_HOURS_PER_PAIR, session })
        await reserveHours({ subject: result.subject, groupIds: result.value.groups, type: result.value.type, session })
        lesson = await Lesson.findByIdAndUpdate(req.params.id, result.value, { new: true, runValidators: true, session })
      })
    } finally {
      await session.endSession()
    }
    if (!lesson) return res.status(404).json({ message: 'Dars topilmadi.' })
    const populated = await populateLesson(Lesson.findById(lesson._id))
    emitRealtime(
      req,
      roomsForLessons([existingLesson, populated]),
      lessonChangedEvent(populated._id, [existingLesson, populated], 'updated'),
    )

    void notifyLessonChange([existingLesson, populated], 'updated').catch((error) => console.error('[Notification]', error.message))
    // O'qituvchiga Telegram xabar yuborish
    notifyTeacherLesson({
      lesson: populated,
      action: 'updated',
      oldLesson: existingLesson,
    }).catch((notifyError) => {
      console.error('[LessonController] Telegram notification failed:', notifyError.message)
    })
    void ChangeHistory.create({
      entityType: 'lesson',
      entityId: lesson._id,
      actor: req.user._id,
      action: 'updated',
      changes: [
        { field: 'slot', from: `${existingLesson.dayOfWeek}-kun, ${existingLesson.period}-para`, to: `${populated.dayOfWeek}-kun, ${populated.period}-para` },
        { field: 'room', from: existingLesson.room || '', to: populated.room || '' },
      ],
    }).catch((error) => console.error('[ChangeHistory]', error.message))

    res.json(populated)
  } catch (error) {
    if (error?.code === 'EVENT_CONFLICT' || error?.code === 'TEACHER_QUOTA' || error?.code === 'GROUP_SCHEDULE_GAP' || subjectHoursMessage(error)) return res.status(409).json({ message: error.message })
    if (isDuplicateRoomError(error)) return res.status(409).json({ message: duplicateRoomMessage(result.value.room) })
    if (isDuplicateSlotError(error)) return res.status(409).json({ message: duplicateSlotMessage() })
    throw error
  }
}

async function deleteLesson(req, res) {
  const existingLesson = await populateLesson(Lesson.findById(req.params.id))
  if (!existingLesson) return res.status(404).json({ message: 'Dars topilmadi.' })

  const session = await mongoose.startSession()
  try {
    await session.withTransaction(async () => {
      const rawExisting = await Lesson.findById(req.params.id).session(session)
      if (!rawExisting) throw new Error('Dars topilmadi.')
      await validateGroupSchedule({ oldLesson: rawExisting, session })
      await releaseHours({ subjectId: rawExisting.subject, groupIds: rawExisting.groups.map(String), type: rawExisting.type, academicHours: rawExisting.academicHours || ACADEMIC_HOURS_PER_PAIR, session })
      await Lesson.findByIdAndDelete(req.params.id, { session })
    })
  } catch (error) {
    if (error?.code === 'GROUP_SCHEDULE_GAP') return res.status(409).json({ message: error.message })
    throw error
  } finally {
    await session.endSession()
  }
  emitRealtime(
    req,
    roomsForLessons([existingLesson]),
    lessonChangedEvent(existingLesson._id, [existingLesson], 'deleted'),
  )

  void notifyLessonChange([existingLesson], 'deleted').catch((error) => console.error('[Notification]', error.message))
  // O'qituvchiga Telegram xabar yuborish
  notifyTeacherLesson({
    lesson: existingLesson,
    action: 'deleted',
  }).catch((notifyError) => {
    console.error('[LessonController] Telegram notification failed:', notifyError.message)
  })
  void ChangeHistory.create({
    entityType: 'lesson',
    entityId: existingLesson._id,
    actor: req.user._id,
    action: 'deleted',
    changes: [{ field: 'slot', from: `${existingLesson.dayOfWeek}-kun, ${existingLesson.period}-para`, to: null }],
  }).catch((error) => console.error('[ChangeHistory]', error.message))

  res.status(204).end()
}

async function suggestLessonSlots(req, res) {
  const { groupIds: rawGroupIds, subjectId, teacherId, weekStart: rawWeekStart, period: rawPeriod, dayOfWeek: rawDayOfWeek, type = 'lecture', excludeLessonId } = req.query
  const groupIds = typeof rawGroupIds === 'string'
    ? [...new Set(rawGroupIds.split(',').filter(Boolean))]
    : []
  if (
    groupIds.length < 1 ||
    groupIds.length > MAX_LECTURE_GROUPS ||
    groupIds.some((groupId) => !mongoose.isValidObjectId(groupId)) ||
    !mongoose.isValidObjectId(subjectId) ||
    !mongoose.isValidObjectId(teacherId) ||
    !['lecture', 'practice', 'lab'].includes(type)
  ) {
    return res.status(400).json({ message: 'Fanni, guruhlarni, o‘qituvchini va dars turini to‘g‘ri kiriting.' })
  }
  if (type !== 'lecture' && groupIds.length !== 1) {
    return res.status(400).json({ message: 'Amaliyot va laboratoriya uchun bitta guruh tanlang.' })
  }

  const baseWeek = typeof rawWeekStart === 'string' && rawWeekStart ? getWeekStart(rawWeekStart) : getWeekStart(getTodayDateKey())
  if (!baseWeek) return res.status(400).json({ message: 'Hafta sanasi noto‘g‘ri.' })
  const preferredDay = Number(rawDayOfWeek)
  const preferredPeriod = Number(rawPeriod)

  const [subject, teacher, groups, studentCount] = await Promise.all([
    Subject.findById(subjectId).select('groups').lean(),
    User.findById(teacherId).select('role isActive subjects').lean(),
    Group.find({ _id: { $in: groupIds } }).select('isActive').lean(),
    User.countDocuments({ role: 'student', isActive: true, group: { $in: groupIds } }),
  ])
  const assignedGroups = new Set((subject?.groups || []).map((groupId) => String(groupId)))
  if (
    !subject ||
    !teacher ||
    !['teacher', 'department_head'].includes(teacher.role) ||
    teacher.isActive === false ||
    !canTeachSubject(teacher.subjects || [], subjectId) ||
    groups.length !== groupIds.length ||
    groups.some((group) => group.isActive === false) ||
    groupIds.some((groupId) => !assignedGroups.has(groupId))
  ) {
    return res.status(400).json({ message: 'Tanlangan fan, guruh yoki o‘qituvchi bir-biriga mos emas.' })
  }

  const candidateWeeks = [baseWeek]
  if (excludeLessonId) candidateWeeks.push(getWeekStart(addDays(baseWeek, 7)))
  for (let weekOffset = 1; weekOffset <= 2 && candidateWeeks.length < 3; weekOffset++) {
    candidateWeeks.push(getWeekStart(addDays(baseWeek, weekOffset * 7)))
  }

  const rooms = await Room.find({ isActive: true })
    .populate('building', 'name isActive')
    .select('number building kind capacity')
    .lean()
  const suitableRooms = rooms.filter((room) =>
    room.building?.isActive !== false &&
    room.capacity >= studentCount &&
    (room.kind === 'multi' || (type === 'lab' ? room.kind === 'laboratory' : room.kind !== 'laboratory'))
  )
  if (!suitableRooms.length) return res.json([])

  const slots = []
  for (const weekStart of candidateWeeks) {
    for (let dayOffset = 0; dayOffset < 6; dayOffset++) {
      const day = preferredDay >= 1 && preferredDay <= 6
        ? ((preferredDay - 1 + dayOffset) % 6) + 1
        : dayOffset + 1
      for (let periodOffset = 0; periodOffset < 8; periodOffset++) {
        const period = preferredPeriod >= 1 && preferredPeriod <= 8
          ? ((preferredPeriod - 1 + periodOffset) % 8) + 1
          : periodOffset + 1
        slots.push({ weekStart, dayOfWeek: day, period })
      }
    }
  }

  const todayKey = getTodayDateKey()
  const suggestions = []
  for (const slot of slots) {
    if (suggestions.length >= 3) break
    const dateKey = addDays(slot.weekStart, slot.dayOfWeek - 1)
    if (!dateKey || dateKey <= todayKey) continue
    const slotFilter = { weekStart: slot.weekStart, dayOfWeek: slot.dayOfWeek, period: slot.period }
    if (mongoose.isValidObjectId(excludeLessonId)) slotFilter._id = { $ne: excludeLessonId }
    const [teacherClash, groupClash, unavailable, eventClash] = await Promise.all([
      Lesson.exists({ ...slotFilter, teacher: teacherId }),
      Lesson.exists({ ...slotFilter, groups: { $in: groupIds } }),
      TeacherAvailability.exists({ teacher: teacherId, ...slotFilter }),
      CalendarEvent.exists({ owner: teacherId, date: dateKey, period: slot.period }),
    ])
    if (teacherClash || groupClash || unavailable || eventClash) continue

    let availableRoom = null
    for (const room of suitableRooms) {
      const roomKey = normalizeRoomKey(formatRoomName(room.building.name, room.number))
      const [roomIdClash, roomNameClash] = await Promise.all([
        Lesson.exists({ ...slotFilter, roomId: room._id }),
        Lesson.exists({ ...slotFilter, $or: [{ roomKey }, { room: roomMatchPattern(roomKey) }] }),
      ])
      if (!roomIdClash && !roomNameClash) {
        availableRoom = { id: String(room._id), name: formatRoomName(room.building.name, room.number), capacity: room.capacity }
        break
      }
    }
    if (!availableRoom) continue

    suggestions.push({
      weekStart: slot.weekStart,
      dayOfWeek: slot.dayOfWeek,
      period: slot.period,
      date: dateKey,
      room: availableRoom,
    })
  }

  res.json({ items: suggestions })
}

module.exports = { substituteLesson, listLessons, createLesson, updateLesson, deleteLesson, suggestLessonSlots }
