const STARTS = ['08:30', '10:00', '11:30', '13:30', '15:00', '16:30', '18:00', '19:30']

function isPastAvailability(date, period, now = new Date()) {
  return now.getTime() >= Date.parse(`${date}T${STARTS[period - 1]}:00+05:00`)
}

module.exports = { isPastAvailability }
