const test = require('node:test')
const assert = require('node:assert/strict')
const { isPastAvailability } = require('../utils/availabilityTime')

test('Toshkent vaqti bo‘yicha para boshlanishidan band qilish to‘xtaydi', () => {
  assert.equal(isPastAvailability('2026-12-03', 1, new Date('2026-12-03T03:29:59Z')), false)
  assert.equal(isPastAvailability('2026-12-03', 1, new Date('2026-12-03T03:30:00Z')), true)
  assert.equal(isPastAvailability('2026-12-04', 1, new Date('2026-12-03T18:00:00Z')), false)
})
