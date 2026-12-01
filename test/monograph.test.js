const test = require('node:test')
const assert = require('node:assert/strict')
const { PDFDocument } = require('pdf-lib')
const mongoose = require('mongoose')
const Article = require('../models/Article')
const Department = require('../models/Department')
const Direction = require('../models/Direction')
const router = require('../routes/articleRoutes')

test('monograph fields are validated and passed to document creation', async (t) => {
  const pdf = await PDFDocument.create()
  pdf.addPage()
  const pdfData = Buffer.from(await pdf.save()).toString('base64')
  const department = new mongoose.Types.ObjectId()
  const teacher = new mongoose.Types.ObjectId()
  const create = t.mock.method(Article, 'create', async (data) => data)
  t.mock.method(Department, 'exists', async () => true)
  t.mock.method(Direction, 'exists', async () => true)
  const route = router.stack.find((layer) => layer.route?.path === '/' && layer.route.methods.post).route
  const handler = route.stack.at(-1).handle
  async function submit(body) {
    return new Promise((resolve, reject) => {
      const response = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }); return this } }
      handler({ body, user: { _id: teacher, directions: [] } }, response, reject)
    })
  }
  const body = { pdf: pdfData, kind: 'monograph', documentName: 'Hujjat', author: 'Muallif', coauthors: 'Hammuallif', authorCount: 2, monographTitle: 'Ilmiy asar', publisher: 'Nashriyot', publishedAt: '2026-01-01', department: String(department), url: 'https://example.org/book' }
  const saved = await submit(body)
  assert.equal(saved.status, 201)
  assert.equal(saved.data.monographTitle, body.monographTitle)
  assert.equal(saved.data.publisher, body.publisher)
  assert.equal(saved.data.authorCount, 2)
  assert.equal(saved.data.coauthors, 'Hammuallif')
  assert.equal(saved.data.url, body.url)
  assert.equal(create.mock.calls.length, 1)
  const invalid = await submit({ ...body, publisher: '   ' })
  assert.equal(invalid.status, 400)
  assert.equal(create.mock.calls.length, 1)
  const book = await submit({ ...body, kind: 'book' })
  assert.equal(book.status, 201)
  assert.equal(book.data.monographTitle, body.monographTitle)
  assert.equal(book.data.coauthors, body.coauthors)
  assert.equal((await submit({ ...body, kind: 'book', publisher: '' })).status, 400)
  assert.equal((await submit({ ...body, kind: 'manual' })).status, 400)
  assert.equal(create.mock.calls.length, 2)
})


test('thesis request preserves conference fields and rejects invalid type', async (t) => {
  const pdf = await PDFDocument.create(); pdf.addPage()
  const create = t.mock.method(Article, 'create', async (data) => data)
  t.mock.method(Department, 'exists', async () => true)
  t.mock.method(Direction, 'exists', async () => true)
  const handler = router.stack.find((layer) => layer.route?.path === '/' && layer.route.methods.post).route.stack.at(-1).handle
  const body = { pdf: Buffer.from(await pdf.save()).toString('base64'), kind: 'thesis', documentName: 'Tezis', author: 'Muallif', authorCount: 1, thesisType: 'national', topic: 'Mavzu', conferenceName: 'Konferensiya', conferenceLocation: 'Toshkent', publishedAt: '2026-01-01', department: String(new mongoose.Types.ObjectId()), withStudent: false, impactFactor: 0, url: 'https://example.org', scopus: false, pages: '14-19', pageCount: 6 }
  const submit = (input) => new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }; handler({ body: input, user: { _id: new mongoose.Types.ObjectId(), directions: [] } }, res, reject) })
  const result = await submit(body)
  assert.equal(result.status, 201)
  assert.equal(result.data.conferenceName, body.conferenceName)
  assert.equal(result.data.thesisType, 'national')
  assert.equal((await submit({ ...body, thesisType: 'unknown' })).status, 400)
  assert.equal(create.mock.calls.length, 1)
})

test('contract requires valid amount and department and binds the submitting teacher', async (t) => {
  const pdf = await PDFDocument.create(); pdf.addPage()
  const create = t.mock.method(Article, 'create', async data => data)
  t.mock.method(Department, 'exists', async () => true)
  t.mock.method(Direction, 'exists', async () => true)
  const handler = router.stack.find(layer => layer.route?.path === '/' && layer.route.methods.post).route.stack.at(-1).handle
  const body = { pdf: Buffer.from(await pdf.save()).toString('base64'), kind: 'contract', documentName: 'Shartnoma', author: 'Boshqa shaxs', contractNumber: '123', partnerOrganization: 'Hamkor', contractAmount: 4000000, publishedAt: '2026-11-01', department: String(new mongoose.Types.ObjectId()) }
  const submit = input => new Promise((resolve, reject) => { const res = { code: 200, status(code) { this.code = code; return this }, json(data) { resolve({ status: this.code, data }) } }; handler({ body: input, user: { _id: new mongoose.Types.ObjectId(), name: 'O‘qituvchi', directions: [] } }, res, reject) })
  const result = await submit(body)
  assert.equal(result.status, 201)
  assert.equal(result.data.contractAmount, 4000000)
  assert.equal(result.data.author, 'O‘qituvchi')
  for (const amount of [0, -1, 1.5, '4000000']) assert.equal((await submit({ ...body, contractAmount: amount })).status, 400)
  assert.equal((await submit({ ...body, partnerOrganization: ' ' })).status, 400)
  assert.equal(create.mock.calls.length, 1)
})
