const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const Group = require('../models/Group')
const Subject = require('../models/Subject')
const { addGroupSubjects } = require('../controllers/groupController')

const id = () => new mongoose.Types.ObjectId()
function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this }, json(body) { this.body = body; return this } }
}
function fixtures(t) {
  const group = { _id: id(), year: 1, direction: id(), educationForm: 'full-time', isActive: true }
  const otherGroupId = id()
  const subjects = [1, 2, 1].map((semester) => ({ _id: id(), course: 1, semester, direction: group.direction, educationForm: 'full-time', groups: [otherGroupId] }))
  t.mock.method(Group, 'findById', async () => group)
  t.mock.method(Subject, 'find', (query) => ({ select: async () => subjects.filter((subject) => query._id.$in.includes(String(subject._id))) }))
  const updates = t.mock.method(Subject, 'updateMany', async (query, update) => {
    assert.deepEqual(update, { $addToSet: { groups: group._id } })
    for (const subject of subjects.filter((subject) => query._id.$in.includes(String(subject._id)))) {
      if (!subject.groups.some((value) => String(value) === String(group._id))) subject.groups.push(group._id)
    }
  })
  const assign = async (subjectIds) => {
    const res = response()
    await addGroupSubjects({ params: { id: String(group._id) }, body: { subjectIds } }, res)
    return res
  }
  return { group, otherGroupId, subjects, updates, assign }
}

test('one group accepts multiple subjects from both semesters and later additions preserve existing links', async (t) => {
  const { group, otherGroupId, subjects, assign } = fixtures(t)
  const first = await assign(subjects.slice(0, 2).map((subject) => String(subject._id)))
  assert.equal(first.statusCode, 200)
  assert.equal(first.body.count, 2)
  const second = await assign([String(subjects[2]._id)])
  assert.equal(second.statusCode, 200)
  for (const subject of subjects) {
    assert.deepEqual(subject.groups.map(String), [String(otherGroupId), String(group._id)])
  }
})

test('repeated assignments do not duplicate subject-group links', async (t) => {
  const { subjects, assign } = fixtures(t)
  const subjectId = String(subjects[0]._id)
  assert.equal((await assign([subjectId, subjectId])).body.count, 1)
  assert.equal((await assign([subjectId])).statusCode, 200)
  assert.equal(subjects[0].groups.length, 2)
})

test('incompatible subjects reject the whole batch without changing assignments', async (t) => {
  const { subjects, updates, assign } = fixtures(t)
  for (const [key, value] of [['course', 2], ['direction', id()], ['educationForm', 'evening']]) {
    const previous = subjects[1][key]
    subjects[1][key] = value
    assert.equal((await assign(subjects.slice(0, 2).map((subject) => String(subject._id)))).statusCode, 400)
    subjects[1][key] = previous
  }
  assert.equal(updates.mock.calls.length, 0)
})

test('inactive groups cannot receive new subjects', async (t) => {
  const { group, subjects, updates, assign } = fixtures(t)
  group.isActive = false
  assert.equal((await assign([String(subjects[0]._id)])).statusCode, 400)
  assert.equal(updates.mock.calls.length, 0)
})
