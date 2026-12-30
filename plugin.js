const { Notice, Plugin, PluginSettingTab, Setting, requestUrl } = require("obsidian");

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
