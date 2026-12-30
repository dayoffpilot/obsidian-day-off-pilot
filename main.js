/* Day Off Pilot for Obsidian, MIT. Source: plugin.js and core.js. */
const { Notice, Plugin, PluginSettingTab, Setting, requestUrl } = require("obsidian");

/**
 * Shared by the npm package, the Google Sheets functions and the Obsidian plugin. Pure, no imports: `c` is one country in
 * the format of https://dayoffpilot.com/data/lookup/<cc>.json, dates are "YYYY-MM-DD" text, so no time zone can shift a day.
 * Rule: a date we do not cover is an error, and a school break nobody has published yet is null. Never a wrong "no".
 */
const DAY = 86400000;
const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const weekdayOf = (d) => new Date(d).getUTCDay();

function checkDate(d) {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d)) || new Date(d).toISOString().slice(0, 10) !== d)
    throw new TypeError(`Not a date in the form 2027-03-31: ${String(d)}`);
  return d;
}

const nameIn = (names, lang) => names[lang] || names.en || Object.values(names)[0];
const langOf = (c, lang) => (!lang || lang === "local" ? c.langs[0] : lang);
const codeOf = (place) => String(place).trim().toUpperCase();
/** "DE-BY" and "de" both name the file "DE". */
function countryCode(place) {
  const m = /^([A-Z]{2})(-[A-Z0-9]+)?$/.exec(codeOf(place));
  if (!m) throw new RangeError(`Not a country or region code: "${place}". Examples: PL, DE-BY.`);
  return m[1];
}

/** The region for public holidays: null for the whole country. School regions work too. */
function holidayRegion(c, place) {
  const p = codeOf(place);
  if (p === c.code) return null;
  if (c.regions[p]) return p;
  if (c.school && c.school.regions[p]) return c.school.regions[p].holidayRegion;
  throw new RangeError(`No region ${p}. Regions of ${c.code}: ${Object.keys(c.regions).join(", ") || "none, use " + c.code}.`);
}

/** The region for school holidays. A country with one school calendar needs no region. */
function schoolRegion(c, place) {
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
function holidaysIn(c, place, year, lang) {
  const region = holidayRegion(c, place), l = langOf(c, lang);
  return c.holidays[checkYear(c.years, year, c.code)].filter((h) => applies(h, region)).map((h) => ({ date: h.date, name: nameIn(h.name, l), nationwide: !h.regions }));
}

function holidayOn(c, place, date, lang) {
  return holidaysIn(c, place, inYears(c, date).slice(0, 4), lang).find((h) => h.date === date) || null;
}

/** School breaks touching a year, in order. status: "published", "not published yet" or "set locally" (by each town or school). */
function schoolBreaks(c, place, year, lang) {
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
function schoolBreakOn(c, place, date, lang) {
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
function isWorkday(c, place, date) {
  return week(c, holidayRegion(c, place)).includes(weekdayOf(checkDate(date))) && !holidayOn(c, place, date);
}

/** Working days from one date to another, both included. */
function countWorkdays(c, place, from, to) {
  inYears(c, from); inYears(c, to);
  if (to < from) [from, to] = [to, from];
  const region = holidayRegion(c, place), w = week(c, region), off = new Set();
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) for (const h of holidaysIn(c, place, y)) off.add(h.date);
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (w.includes(weekdayOf(d)) && !off.has(d)) n++;
  return n;
}

/** The working day `n` working days after a date (before it, if n is negative). */
function addWorkdays(c, place, date, n) {
  if (!Number.isInteger(n)) throw new TypeError(`Not a whole number of days: ${n}`);
  inYears(c, date);
  for (let left = Math.abs(n); left > 0; ) { date = addDays(date, Math.sign(n)); if (isWorkday(c, place, date)) left--; }
  return date;
}


const DATA_URL = "https://dayoffpilot.com/data/lookup/";
const DEFAULTS = { place: "", language: "local", files: {} };

class DayOffPilot extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.addSettingTab(new DayOffPilotTab(this.app, this));
    this.registerMarkdownCodeBlockProcessor("day-off", (source, el) => this.render(source, el));
    for (const [ahead, when] of [[0, "this"], [1, "next"]])
      for (const [kind, name] of [["holidays", "public"], ["school", "school"]])
        this.addCommand({ id: `insert-${name}-holidays-${when}-year`, name: `Insert ${name} holidays of ${when} year`, editorCallback: (editor) => this.insert(editor, kind, new Date().getFullYear() + ahead) });
  }

  /** (Not called "load": that is what Obsidian calls to start a plugin.) A data file: from the vault's copy if it is younger than a week, or if there is no connection. */
  async fetchData(file) {
    const kept = this.settings.files[file];
    if (kept && Date.now() - kept.at < 7 * DAY) return kept.data;
    try {
      const r = await requestUrl({ url: `${DATA_URL}${file}.json`, throw: false });
      if (r.status === 404) throw new RangeError(`No data for ${file.toUpperCase()}. The countries covered are listed at dayoffpilot.com/data/.`);
      if (r.status !== 200) throw new Error("dayoffpilot.com did not answer. Please try again later.");
      const { pages, regionPages, feed, ...data } = r.json;
      this.settings.files[file] = { at: Date.now(), data };
      await this.saveData(this.settings);
      return data;
    } catch (e) {
      if (kept && !(e instanceof RangeError)) return kept.data;
      throw e;
    }
  }
  country(place) { return this.fetchData(countryCode(place).toLowerCase()); }

  day(iso, lang) {
    return new Intl.DateTimeFormat(lang, { timeZone: "UTC", weekday: "short", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
  }

  /** Rows [when, what] for a list; used by the code block and by the commands. */
  async rows(kind, place, year, language) {
    const c = await this.country(place), lang = language === "local" ? c.langs[0] : language;
    if (kind === "holidays") return holidaysIn(c, place, year, language).map((h) => [this.day(h.date, lang), h.name]);
    return schoolBreaks(c, place, year, language).map((b) => [!b.from ? b.status : b.from === b.to ? this.day(b.from, lang) : `${this.day(b.from, lang)} – ${this.day(b.to, lang)}`, b.name]);
  }

  async insert(editor, kind, year) {
    try {
      if (!this.settings.place) throw new Error("Choose your country or region in the plugin settings first.");
      const rows = await this.rows(kind, this.settings.place, year, this.settings.language);
      if (!rows.length) throw new Error(`No dates for ${year} yet.`);
      editor.replaceSelection(rows.map(([when, what]) => `- ${when}: ${what}`).join("\n") + "\n");
    } catch (e) {
      new Notice(e.message);
    }
  }

  async render(source, el) {
    const o = Object.fromEntries(source.split("\n").map((l) => /^\s*([a-z]+)\s*:\s*(.+?)\s*$/i.exec(l)).filter(Boolean).map((m) => [m[1].toLowerCase(), m[2]]));
    const box = el.createDiv({ cls: "day-off-pilot" });
    try {
      const place = o.place || this.settings.place, language = o.language || this.settings.language;
      if (!place) throw new Error('Add a line such as "place: DE-BY", or choose your region in the plugin settings.');
      if (o.from || o.to) {
        if (!o.from || !o.to) throw new Error('Working days need both "from:" and "to:", such as 2027-03-31.');
        const c = await this.country(place), n = countWorkdays(c, place, checkDate(o.from), checkDate(o.to));
        box.createEl("p", { text: `${n} working ${n === 1 ? "day" : "days"}` });
        return;
      }
      const kind = (o.show || "holidays").toLowerCase();
      if (kind !== "holidays" && kind !== "school") throw new Error('"show" can be "holidays" or "school".');
      const rows = await this.rows(kind, place, o.year || new Date().getFullYear(), language);
      const table = box.createEl("table"), body = table.createEl("tbody");
      for (const row of rows) { const tr = body.createEl("tr"); for (const x of row) tr.createEl("td", { text: x }); }
    } catch (e) {
      box.createEl("p", { cls: "day-off-pilot-error", text: e.message });
    }
  }
}

class DayOffPilotTab extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }

  display() { this.draw(); }

  async draw() {
    const { containerEl } = this, p = this.plugin, s = p.settings, turn = (this.turn = (this.turn || 0) + 1);
    let countries, regions = {};
    const code = s.place.slice(0, 2);
    try {
      countries = (await p.fetchData("index")).countries;
      if (code) {
        const c = await p.country(code);
        for (const [r, n] of Object.entries(c.regions)) regions[r] = nameIn(n, "en");
        for (const [r, x] of Object.entries(c.school ? c.school.regions : {})) regions[r] = nameIn(x.name, "en");
        delete regions[c.code];
      }
    } catch (e) {
      containerEl.empty();
      containerEl.createEl("p", { text: e.message });
      return;
    }
    // A newer drawing has started while this one waited for data.
    if (turn !== this.turn) return;
    containerEl.empty();
    const set = async (change, again) => { Object.assign(s, change); await p.saveData(s); if (again) this.draw(); };
    new Setting(containerEl).setName("Country").addDropdown((d) => {
      d.addOption("", "Choose a country");
      for (const c of countries) d.addOption(c.code, c.name);
      d.setValue(code).onChange((v) => set({ place: v }, true));
    });
    if (Object.keys(regions).length) new Setting(containerEl).setName("Region").setDesc("Holidays that only some regions have, and school holidays, need a region.").addDropdown((d) => {
      d.addOption(code, "Whole country");
      for (const [r, n] of Object.entries(regions)) d.addOption(r, n);
      d.setValue(s.place).onChange((v) => set({ place: v }));
    });
    new Setting(containerEl).setName("Names of holidays").addDropdown((d) =>
      d.addOption("local", "In the local language").addOption("en", "In English").setValue(s.language).onChange((v) => set({ language: v })));
  }
}

module.exports = DayOffPilot;
