const POSITIONS = Object.freeze({
  intern: { label: 'Stajyor-o‘qituvchi', salary: 10000000, hours: 850 },
  assistant: { label: 'Assistent', salary: 12000000, hours: 800 },
  senior_teacher: { label: 'Katta o‘qituvchi', salary: 15000000, hours: 700 },
  phd_docent: { label: 'PhD, dotsent', salary: 20000000, hours: 600 },
  dsc: { label: 'DSc', salary: 27000000, hours: 500 },
  professor: { label: 'Professor', salary: 35000000, hours: 450 },
})

function articleBonusPeriod(month) {
  if (typeof month !== 'string' || !/^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(month)) return null
  const [year, number] = month.split('-').map(Number)
  // Tashkent is UTC+05:00. Include the selected and preceding calendar month.
  return { start: new Date(Date.UTC(year, number - 2, 1) - 5 * 3600000), end: new Date(Date.UTC(year, number, 1) - 5 * 3600000) }
}
function monthPeriod(month) {
  const period = articleBonusPeriod(month)
  if (!period) return null
  const [year, number] = month.split('-').map(Number)
  return { start: new Date(Date.UTC(year, number - 1, 1) - 5 * 3600000), end: period.end }
}
function calculateSalary(position, share, percentages, penalties = []) {
  if (!position || typeof share !== 'number' || !Number.isFinite(share) || share < 0) return null
  const round = n => Math.round((n + Number.EPSILON) * 100) / 100
  const tariffShare = position.tariffShare ?? 1
  if (!Number.isFinite(tariffShare) || tariffShare <= 0) return null
  const base = round(position.salary * share / tariffShare)
  const hours = round(position.hours * share / tariffShare)
  const items = Object.fromEntries(Object.entries(percentages).map(([key, percent]) => [key, { percent, amount: round(base * percent / 100) }]))
  const bonus = round(Object.values(items).reduce((sum, item) => sum + item.amount, 0))
  const count = Array.isArray(penalties) ? penalties.length : penalties
  const percent = Array.isArray(penalties) ? penalties.reduce((sum, item) => sum + (item.percent ?? 1), 0) : penalties
  const penalty = { count, percent, amount: round(base * percent / 100) }
  return { base, hours, items, bonus, penalty, total: round(base + bonus - penalty.amount) }
}
module.exports = { articleBonusPeriod, monthPeriod, POSITIONS, calculateSalary }
