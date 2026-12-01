const test = require('node:test')
const assert = require('node:assert/strict')
const { errorHandler } = require('../middleware/errorHandler')
test('database connection errors return a retryable 503 response', () => {
  let status, body
  const response = { status(value) { status = value; return this }, json(value) { body = value; return this } }
  const error = new Error('getaddrinfo ENOTFOUND database.example')
  error.name = 'MongoServerSelectionError'
  errorHandler(error, {}, response, () => {})
  assert.equal(status, 503)
  assert.match(body.message, /aloqa vaqtincha uzildi/)
  assert.doesNotMatch(body.message, /database\.example/)
})
