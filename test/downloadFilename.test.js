const test = require('node:test')
const assert = require('node:assert/strict')
const { downloadFilename } = require('../utils/downloadFilename')
test('download names preserve teacher, groups and Uzbek document titles', () => {
  assert.equal(downloadFilename(['Bayonnoma.pdf', 'Ali O‘qituvchi', 'DEMO-G01, DEMO-G02', 'Matematika', '2026-11-30'], 'pdf'), 'Bayonnoma — Ali O‘qituvchi — DEMO-G01, DEMO-G02 — Matematika — 2026-11-30.pdf')
})
test('download names strip path separators, controls and bound the filename length', () => {
  const filename = downloadFilename(['Dars/yuklamalari', 'Ism\r\nFamiliya', 'G01', 'x'.repeat(500)], 'xlsx')
  assert.ok(!/[\/\\\r\n]/.test(filename))
  assert.ok(filename.includes('Ism Familiya — G01'))
  assert.ok(filename.endsWith('.xlsx'))
  assert.ok(filename.length <= 205)
  assert.equal(downloadFilename([], 'pdf'), 'Hujjat.pdf')
})
