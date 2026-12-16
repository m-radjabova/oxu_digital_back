const test = require('node:test')
const assert = require('node:assert/strict')
const Department = require('../models/Department')
const Direction = require('../models/Direction')
const Subject = require('../models/Subject')
const User = require('../models/User')
const Assignment = require('../models/NbAssignment')
const Topic = require('../models/NbTopic')
const topicId = '507f1f77bcf86cd799439024'
const router = require('../routes/nbRoutes')
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack.at(-1).handle
const dept = '507f1f77bcf86cd799439011'
const direction = '507f1f77bcf86cd799439012'
const subject = '507f1f77bcf86cd799439013'
const teacher = '507f1f77bcf86cd799439014'
function call(path, req) { return new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) }, end() { resolve({ status: this.code }) } }; handler(path)(req, res, reject) }) }
function mockScope(t) {
  t.mock.method(Department, 'find', () => ({ select: () => ({ lean: async () => [{ _id: dept, name: 'Kafedra' }] }) }))
  t.mock.method(Direction, 'find', () => ({ select: () => ({ lean: async () => [{ _id: direction, department: dept }] }) }))
}
test('head cannot assign a teacher outside their department', async t => {
  mockScope(t)
  t.mock.method(Subject, 'exists', async filter => { assert.deepEqual(filter.direction.$in, [direction]); return true })
  t.mock.method(User, 'exists', async filter => { assert.deepEqual(filter.directions.$in, [direction]); return null })
  const update = t.mock.method(Assignment, 'updateOne', async () => {})
  const result = await call('/assignments', { user: { role: 'department_head', managedDepartment: dept }, body: { subjectId: subject, teacherId: teacher } })
  assert.equal(result.status, 400)
  assert.equal(update.mock.calls.length, 0)
})
test('teacher cannot upload to an unassigned subject', async t => {
  mockScope(t)
  t.mock.method(Subject, 'findById', () => ({ select: () => ({ lean: async () => ({ direction }) }) }))
  t.mock.method(Assignment, 'exists', async filter => { assert.equal(filter.teacher, teacher); return null })
  const result = await call('/resources', { user: { role: 'teacher', _id: teacher, directions: [direction] }, body: { subjectId: subject, title: 'Material', topicId, pdf: 'JVBERi0=' } })
  assert.equal(result.status, 403)
})

test('HTTP NB flow enforces roles and serves the uploaded PDF', async t => {
  const jwt = require('jsonwebtoken')
  const { PDFDocument } = require('pdf-lib')
  const Resource = require('../models/NbResource')
  const app = require('../app')
  const previousSecret = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'nb-test-secret'
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret })
  const admin = '507f1f77bcf86cd799439015'
  const head = '507f1f77bcf86cd799439016'
  const outsider = '507f1f77bcf86cd799439017'
  const student = '507f1f77bcf86cd799439020'
  const otherStudent = '507f1f77bcf86cd799439021'
  const group = '507f1f77bcf86cd799439022'
  const otherGroup = '507f1f77bcf86cd799439023'
  const resourceId = '507f1f77bcf86cd799439018'
  const users = {
    [student]: { _id: student, role: 'student', group: { _id: group }, isActive: true },
    [otherStudent]: { _id: otherStudent, role: 'student', group: { _id: otherGroup }, isActive: true },
    [admin]: { _id: admin, role: 'admin', isActive: true },
    [head]: { _id: head, role: 'department_head', managedDepartment: dept, isActive: true },
    [teacher]: { _id: teacher, role: 'teacher', directions: [direction], isActive: true },
    [outsider]: { _id: outsider, role: 'teacher', directions: [direction], isActive: true },
  }
  t.mock.method(User, 'findById', id => ({ populate: async () => users[id] }))
  mockScope(t)
  t.mock.method(Subject, 'exists', async filter => filter._id === subject && (!filter.groups || filter.groups === group))
  t.mock.method(require('../models/Group'), 'exists', async () => true)
  t.mock.method(User, 'exists', async filter => filter._id === teacher)
  t.mock.method(Subject, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [{ _id: subject, name: 'Fan', direction }] }) }) }))
  t.mock.method(User, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => [{ _id: teacher, name: 'Ustoz', directions: [direction] }, { _id: outsider, name: 'Boshqa ustoz', directions: [direction] }] }) }) }))
  let assigned = false
  const topicItems = []
  t.mock.method(Topic, 'find', () => ({ sort: () => ({ lean: async () => topicItems }), select: () => ({ lean: async () => topicItems }) }))
  t.mock.method(Topic, 'create', async item => { const value = { ...item, _id: topicId }; topicItems.push(value); return value })
  t.mock.method(Topic, 'findOne', filter => ({ lean: async () => topicItems.find(item => item._id === filter._id && item.subject === filter.subject && String(item.department) === String(filter.department)) || null }))
  t.mock.method(Assignment, 'find', filter => ({ lean: async () => assigned && (!filter.teacher || filter.teacher === teacher) ? [{ _id: '507f1f77bcf86cd799439019', department: dept, subject, teacher }] : [] }))
  t.mock.method(Resource, 'find', () => ({ select: () => ({ sort: () => ({ lean: async () => saved ? [{ _id: resourceId, ...saved }] : [] }) }) }))
  t.mock.method(Assignment, 'updateOne', async () => { assigned = true })
  t.mock.method(Assignment, 'exists', async filter => assigned && filter.teacher === teacher && filter.subject === subject && String(filter.department) === dept)
  t.mock.method(Subject, 'findById', () => ({ select: () => ({ lean: async () => ({ direction, code: 'AT1204', hours: { lecture: 2, practice: 4, lab: 0 } }) }) }))
  let saved
  t.mock.method(Resource, 'create', async data => { saved = data })
  t.mock.method(Resource, 'findById', () => ({ select: async () => saved && { _id: resourceId, ...saved } }))
  const server = app.listen(0, '127.0.0.1')
  try { await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) }) } catch (error) { if (error.code === 'EPERM' || error.code === 'EACCES') { t.skip('Local HTTP server is unavailable in this sandbox'); return } throw error }
  t.after(() => new Promise(resolve => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}`
  const request = (userId, path, options = {}) => fetch(base + path, { ...options, headers: { Authorization: `Bearer ${jwt.sign({ sub: userId }, process.env.JWT_SECRET)}`, 'Content-Type': 'application/json' } })
  const pdfDoc = await PDFDocument.create(); pdfDoc.addPage(); const pdf = Buffer.from(await pdfDoc.save())
  const body = JSON.stringify({ subjectId: subject, title: 'Ma’ruza', topicId, pdf: pdf.toString('base64') })
  assert.equal((await request(teacher, '/nb/resources', { method: 'POST', body })).status, 403)
  assert.equal((await request(admin, '/nb/assignments', { method: 'POST', body: JSON.stringify({ subjectId: subject, teacherId: teacher }) })).status, 403)
  assert.equal((await request(head, '/nb/assignments', { method: 'POST', body: JSON.stringify({ subjectId: subject, teacherId: teacher }) })).status, 201)
  const wrongTopic = JSON.stringify({ subjectId: subject, title: 'Xato', topicId: '507f1f77bcf86cd799439025', pdf: pdf.toString('base64') })
  assert.equal((await request(teacher, '/nb/resources', { method: 'POST', body: wrongTopic })).status, 400)
  const topicBody = JSON.stringify({ subjectId: subject, name: 'Mavzu', lessonType: 'lecture' })
  assert.equal((await request(outsider, '/nb/topics', { method: 'POST', body: topicBody })).status, 403)
  assert.equal((await request(admin, '/nb/topics', { method: 'POST', body: topicBody })).status, 403)
  const createdTopic = await request(teacher, '/nb/topics', { method: 'POST', body: topicBody })
  assert.equal(createdTopic.status, 201)
  assert.match((await createdTopic.json()).code, /^1204\d{2}$/)
  assert.equal((await request(teacher, '/nb/topics', { method: 'POST', body: topicBody })).status, 409)
  assert.equal((await request(teacher, '/nb/resources', { method: 'POST', body })).status, 201)
  const teacherView = await (await request(teacher, '/nb')).json()
  const outsiderView = await (await request(outsider, '/nb')).json()
  const headView = await (await request(head, '/nb')).json()
  assert.equal(teacherView.subjects.length, 1)
  assert.equal(teacherView.resources.length, 1)
  assert.equal(outsiderView.subjects.length, 0)
  assert.equal(outsiderView.resources.length, 0)
  assert.equal(headView.assignments.length, 1)
  assert.equal(headView.resources.length, 1)
  assert.equal((await request(outsider, `/nb/resources/${resourceId}/file`)).status, 404)
  const response = await request(teacher, `/nb/resources/${resourceId}/file`)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /^application\/pdf/)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf)
  const adminDownload = await request(admin, `/nb/resources/${resourceId}/file`)
  assert.equal(adminDownload.status, 200)
  assert.deepEqual(Buffer.from(await adminDownload.arrayBuffer()), pdf)
  assert.equal((await request(student, `/nb/resources/${resourceId}/file`)).status, 200)
  assert.equal((await request(otherStudent, `/nb/resources/${resourceId}/file`)).status, 404)
  assert.equal((await request(student, '/nb')).status, 403)
  assigned = false
  assert.equal((await request(teacher, `/nb/resources/${resourceId}/file`)).status, 404)
})

test('topic code contains the subject code and six digits', async t => {
  mockScope(t)
  t.mock.method(Subject, 'findById', () => ({ select: () => ({ lean: async () => ({ direction, code: 'AT1204', hours: { lecture: 2 } }) }) }))
  t.mock.method(Assignment, 'exists', async () => true)
  t.mock.method(Topic, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  t.mock.method(Topic, 'create', async item => ({ ...item, _id: topicId }))
  const result = await call('/topics', { user: { role: 'teacher', _id: teacher, directions: [direction] }, body: { subjectId: subject, name: 'Mavzu', lessonType: 'lecture' } })
  assert.equal(result.status, 201)
  assert.match(result.data.code, /^1204\d{2}$/)
})

test('only the assigned resource owner can delete a resource', async t => {
  const Resource = require('../models/NbResource')
  mockScope(t)
  let owner = teacher
  let assigned = true
  t.mock.method(Resource, 'findOne', filter => ({ select: () => ({ lean: async () => filter.teacher === owner ? { _id: topicId, teacher: owner, department: dept, subject } : null }) }))
  t.mock.method(Subject, 'findById', () => ({ select: () => ({ lean: async () => ({ direction }) }) }))
  t.mock.method(Assignment, 'exists', async () => assigned)
  const remove = t.mock.method(Resource, 'deleteOne', async filter => { assert.equal(filter.teacher, teacher); return { deletedCount: 1 } })
  const req = { params: { id: topicId }, user: { role: 'teacher', _id: teacher, directions: [direction] } }
  owner = '507f1f77bcf86cd799439017'
  assert.equal((await call('/resources/:id', req)).status, 404)
  owner = teacher
  assigned = false
  assert.equal((await call('/resources/:id', req)).status, 404)
  assert.equal(remove.mock.calls.length, 0)
  assigned = true
  assert.equal((await call('/resources/:id', req)).status, 204)
  assert.equal(remove.mock.calls.length, 1)
})

test('topic and PDF are written in one transaction with matching topic metadata', async t => {
  const mongoose = require('mongoose')
  const Resource = require('../models/NbResource')
  const { PDFDocument } = require('pdf-lib')
  mockScope(t)
  t.mock.method(Subject, 'findById', () => ({ select: () => ({ lean: async () => ({ direction, code: 'AT1204', hours: { lecture: 2 } }) }) }))
  t.mock.method(Assignment, 'exists', async () => true)
  t.mock.method(Topic, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  let ended = false; let topic; let resource
  const session = { withTransaction: async fn => fn(), endSession: async () => { ended = true } }
  t.mock.method(mongoose, 'startSession', async () => session)
  t.mock.method(Topic, 'create', async (items, options) => { assert.equal(options.session, session); topic = { ...items[0], _id: topicId }; return [topic] })
  t.mock.method(Resource, 'create', async (items, options) => { assert.equal(options.session, session); resource = items[0]; return [resource] })
  const pdf = await PDFDocument.create(); pdf.addPage()
  const result = await call('/topics', { user: { role: 'teacher', _id: teacher, directions: [direction] }, body: { subjectId: subject, name: 'Mavzu', lessonType: 'lecture', resource: { title: 'Dars PDF', pdf: Buffer.from(await pdf.save()).toString('base64') } } })
  assert.equal(result.status, 201); assert.equal(resource.topicRef, topicId); assert.equal(resource.topic, topic.name); assert.equal(resource.topicCode, topic.code); assert.equal(ended, true)
})
test('invalid PDF is rejected before creating a topic', async t => {
  const create = t.mock.method(Topic, 'create', async () => { throw Error('must not create') })
  const result = await call('/topics', { user: { role: 'teacher', _id: teacher, directions: [direction] }, body: { subjectId: subject, name: 'Mavzu', lessonType: 'lecture', resource: { title: 'Material', pdf: Buffer.from('not a PDF').toString('base64') } } })
  assert.equal(result.status, 400); assert.equal(create.mock.calls.length, 0)
})
test('failed resource write aborts transaction and closes session', async t => {
  const mongoose = require('mongoose')
  const Resource = require('../models/NbResource')
  const { PDFDocument } = require('pdf-lib')
  mockScope(t)
  t.mock.method(Subject, 'findById', () => ({ select: () => ({ lean: async () => ({ direction, code: 'AT1204', hours: { lecture: 2 } }) }) }))
  t.mock.method(Assignment, 'exists', async () => true)
  t.mock.method(Topic, 'find', () => ({ select: () => ({ lean: async () => [] }) }))
  let aborted = false; let ended = false
  t.mock.method(mongoose, 'startSession', async () => ({ async withTransaction(fn) { try { await fn() } catch (error) { aborted = true; throw error } }, async endSession() { ended = true } }))
  t.mock.method(Topic, 'create', async items => [{ ...items[0], _id: topicId }])
  t.mock.method(Resource, 'create', async () => { throw new Error('write failed') })
  const pdf = await PDFDocument.create(); pdf.addPage()
  await assert.rejects(call('/topics', { user: { role: 'teacher', _id: teacher, directions: [direction] }, body: { subjectId: subject, name: 'Mavzu', lessonType: 'lecture', resource: { title: 'Material', pdf: Buffer.from(await pdf.save()).toString('base64') } } }), /write failed/)
  assert.equal(aborted, true); assert.equal(ended, true)
})
