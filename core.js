/**
 * Shared by the npm package, the Google Sheets functions and the Obsidian plugin. Pure, no imports: `c` is one country in
 * the format of https://dayoffpilot.com/data/lookup/<cc>.json, dates are "YYYY-MM-DD" text, so no time zone can shift a day.
 * Rule: a date we do not cover is an error, and a school break nobody has published yet is null. Never a wrong "no".
 */
const DAY = 86400000;
export const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
export const weekdayOf = (d) => new Date(d).getUTCDay();

export function checkDate(d) {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)
    throw new TypeError(`Not a date in the form 2027-03-31: ${String(d)}`);
  return d;
}

export const nameIn = (names, lang) => names[lang] || names.en || Object.values(names)[0];
const langOf = (c, lang) => (!lang || lang === "local" ? c.langs[0] : lang);
const codeOf = (place) => String(place).trim().toUpperCase();
/** "DE-BY" and "de" both name the file "DE". */
export function countryCode(place) {
  const m = /^([A-Z]{2})(-[A-Z0-9]+)?$/.exec(codeOf(place));
  if (!m) throw new RangeError(`Not a country or region code: "${place}". Examples: PL, DE-BY.`);
  return m[1];
}

/** The region for public holidays: null for the whole country. School regions work too. */
export function holidayRegion(c, place) {
  const p = codeOf(place);
  if (p === c.code) return null;
  if (c.regions[p]) return p;
  if (c.school && c.school.regions[p]) return c.school.regions[p].holidayRegion;
  throw new RangeError(`No region ${p}. Regions of ${c.code}: ${Object.keys(c.regions).join(", ") || "none, use " + c.code}.`);
}

/** The region for school holidays. A country with one school calendar needs no region. */
export function schoolRegion(c, place) {
  const p = codeOf(place);
  if (!c.school) throw new RangeError(`No school holidays for ${c.code}. Public holidays are covered.`);
  const all = Object.keys(c.school.regions);
  if (c.school.regions[p]) return p;
  if (all.length === 1) return all[0];
  throw new RangeError(`${p === c.code ? `School holidays in ${p} differ by region` : `No school region ${p}`}. Use one of: ${all.join(", ")}.`);
}

const applies = (h, region) => !h.regions || (region !== null && h.regions.includes(region));
function checkYear(years, year, code) {
  if (!years.includes(Number(year))) throw new RangeError(`${code}: no data for ${year}. Years covered: ${years.join(", ")}.`);
  return Number(year);
}
const inYears = (c, d) => { checkYear(c.years, checkDate(d).slice(0, 4), c.code); return d; };

/** Public holidays of a place in a year. For a country with regions, only the nationwide ones. */
export function holidaysIn(c, place, year, lang) {
  const region = holidayRegion(c, place), l = langOf(c, lang);
  return c.holidays[checkYear(c.years, year, c.code)].filter((h) => applies(h, region)).map((h) => ({ date: h.date, name: nameIn(h.name, l), nationwide: !h.regions }));
}

export function holidayOn(c, place, date, lang) {
  return holidaysIn(c, place, inYears(c, date).slice(0, 4), lang).find((h) => h.date === date) || null;
}

/** School breaks touching a year, in order. status: "published", "not published yet" or "set locally" (by each town or school). */
export function schoolBreaks(c, place, year, lang) {
  const region = schoolRegion(c, place), l = langOf(c, lang), s = c.school;
  const y = checkYear(Object.keys(s.years).map(Number), year, `${c.code} school holidays`);
  const rows = (s.years[y][region] || []).flatMap((b) => {
    const row = { period: b.period, name: nameIn(s.periods[b.period], l) };
    if (b.spans && b.spans.length) return b.spans.map((x) => ({ ...row, from: x.from, to: x.to, status: "published", schoolFreeDayOnly: !!x.off }));
    if (b.local || b.spans === null) return [{ ...row, from: null, to: null, status: b.local ? "set locally" : "not published yet", schoolFreeDayOnly: false }];
    return [];
  });
  // By date; a break without dates stays right behind the one it is listed after.
  let at = "";
  const keyed = rows.map((r, i) => { if (r.from > at) at = r.from; return { r, i, k: r.from || at }; });
  return keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : !!b.r.from - !!a.r.from || a.i - b.i)).map((x) => x.r);
}

/** The break a date falls in; false on an ordinary day; null if the dates around it are not known. */
export function schoolBreakOn(c, place, date, lang) {
  checkDate(date);
  const region = schoolRegion(c, place);
  const rows = Object.keys(c.school.years).sort().flatMap((y) => schoolBreaks(c, region, y, lang));
  const hit = rows.find((b) => b.from && b.from <= date && date <= b.to);
  if (hit) return hit;
  // Known only between two published breaks with no unpublished one between them.
  let before = -1;
  rows.forEach((b, i) => { if (b.to && b.to < date && (before < 0 || b.to >= rows[before].to)) before = i; });
  const after = rows.findIndex((b) => b.from && b.from > date);
  if (before < 0 || after < 0 || rows.slice(before, after).some((b) => !b.from)) return null;
  return false;
}

const week = (c, region) => (region && c.regionWeek && c.regionWeek[region]) || c.week;
export function isWorkday(c, place, date) {
  return week(c, holidayRegion(c, place)).includes(weekdayOf(checkDate(date))) && !holidayOn(c, place, date);
}

/** Working days from one date to another, both included. */
export function countWorkdays(c, place, from, to) {
  inYears(c, from); inYears(c, to);
  if (to < from) [from, to] = [to, from];
  const region = holidayRegion(c, place), w = week(c, region), off = new Set();
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) for (const h of holidaysIn(c, place, y)) off.add(h.date);
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (w.includes(weekdayOf(d)) && !off.has(d)) n++;
  return n;
}

/** The working day `n` working days after a date (before it, if n is negative). */
export function addWorkdays(c, place, date, n) {
  if (!Number.isInteger(n)) throw new TypeError(`Not a whole number of days: ${n}`);
  inYears(c, date);
  for (let left = Math.abs(n); left > 0; ) { date = addDays(date, Math.sign(n)); if (isWorkday(c, place, date)) left--; }
  return date;
}
