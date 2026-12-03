const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const Lesson = require('../models/Lesson')
const User = require('../models/User')
const Attendance = require('../models/Attendance')
const { getLessonAttendance, takeAttendance } = require('../controllers/attendanceController')

function response() { return { code: 200, status(code) { this.code = code; return this }, json(data) { this.data = data; return this } } }
function mockLesson(t) {
  const id = new mongoose.Types.ObjectId()
  const teacher = new mongoose.Types.ObjectId()
  const lesson = { _id: id, dayOfWeek: 1, weekStart: '2020-01-06', period: 1, groups: [], subject: { _id: new mongoose.Types.ObjectId(), name: 'Fan' } }
  const find = t.mock.method(Lesson, 'findOne', (query) => ({ populate() { return this }, then(resolve) { return Promise.resolve(query.teacher === teacher ? lesson : null).then(resolve) } }))
  return { id, teacher, find }
}
test('teacher can view their lesson attendance after the lesson, but cannot submit it', async (t) => {
  const { id, teacher } = mockLesson(t)
  t.mock.method(User, 'find', () => ({ select() { return this }, populate() { return this }, sort() { return this }, lean: async () => [] }))
  t.mock.method(Lesson, 'find', () => ({ select() { return this }, lean: async () => [] }))
  t.mock.method(Attendance, 'findOne', () => ({ populate() { return this }, sort() { return this }, lean: async () => null }))
  const read = response()
  await getLessonAttendance({ params: { lessonId: id }, user: { _id: teacher }, query: { date: '2020-01-06' } }, read)
  assert.equal(read.code, 200)
  assert.equal(read.data.attendance, null)
  const write = response()
  await takeAttendance({ params: { lessonId: id }, user: { _id: teacher }, body: { date: '2020-01-06' } }, write)
  assert.equal(write.code, 403)
  assert.match(write.data.message, /vaqti tugagan/)
})
test('teacher cannot view another teacher’s lesson', async (t) => {
  const { id } = mockLesson(t)
  const res = response()
  await getLessonAttendance({ params: { lessonId: id }, user: { _id: new mongoose.Types.ObjectId() }, query: { date: '2020-01-06' } }, res)
  assert.equal(res.code, 404)
})
