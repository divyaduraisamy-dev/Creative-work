/*
 * Community Resource Finder: food pantries, free meals, farmers markets, WIC offices and stores that
 * take SNAP/EBT near a ZIP code or the visitor's location. Plain JavaScript, no libraries.
 *
 * The data comes from public datasets, cleaned by build_resources.py into assets/resources/:
 *   index.json                   sources, kinds of places, and how many places each map square has
 *   cells/<lat>_<lon>.json.gz    the places in one 1 x 1 degree square (gzip, unpacked here)
 *   zips/<first two digits>.json ZIP code centers (Census)
 * A place is [name, kind, address, city, state, zip, lat, lon, phone, website, hours, days, note, source],
 * days being [[weekday 0=Mon..6=Sun, opens (minutes), closes, nth week of the month or 0], ...].
 *
 * Nothing about the visitor leaves the browser: the ZIP code and location are only used here, to
 * measure distances. Words come from the page (#r-data, from resource_finder_content.py).
 *
 * Hooks: #r-finder (data-base = where the data is), #r-data.
 */
const ResourceFinder = {
  root: null,
  els: {},
  text: {},
  groups: [],
  index: null,
  kinds: [],
  sources: [],
  cells: new Map(),
  zips: new Map(),
  origin: null,
  places: [],
  shown: {},
  PAGE: 6,
  MORE: 10,

  async init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced) return;
    root.dataset.enhanced = "true";
    this.root = root;
    const data = document.getElementById("r-data");
    try {
      const parsed = JSON.parse(data ? data.textContent : "{}");
      this.text = parsed.text || {};
      this.groups = parsed.groups || [];
    } catch (e) { this.text = {}; }
    const $ = (sel) => root.querySelector(sel);
    this.els = {
      form: $("#r-zip-form"), zip: $("#r-zip"), locate: $("#r-locate"), miles: $("#r-miles"), kinds: $("#r-kinds"),
      name: $("#r-name"), status: $("#r-status"), results: $("#r-results"), print: $("#r-print"),
      printHead: document.getElementById("r-print-head"),
    };
    root.hidden = false;
    if (!("DecompressionStream" in window)) {
      this.say(this.text.old_browser || "This page needs a newer browser. Try the latest Chrome, Safari, Firefox or Edge.", "error");
      return;
    }
    try {
      this.index = await (await fetch(`${root.dataset.base}index.json`)).json();
    } catch (e) {
      this.say(this.text.load_error || "The list didn't load. Please refresh the page.", "error");
      return;
    }
    this.kinds = this.index.kinds;
    this.sources = this.index.sources;
    this.drawKinds();
    this.bindEvents();
  },

  bindEvents() {
    const e = this.els;
    e.form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      this.fromZip(e.zip.value);
    });
    e.locate.addEventListener("click", () => this.fromLocation());
    e.miles.addEventListener("change", () => { if (this.origin) this.search(); });
    e.kinds.addEventListener("change", () => this.render());
    e.name.addEventListener("input", this.debounce(() => this.render(), 200));
    e.results.addEventListener("click", (ev) => {
      const more = ev.target.closest("[data-more]");
      if (!more) return;
      this.shown[more.dataset.more] = (this.shown[more.dataset.more] || this.PAGE) + this.MORE;
      this.render(more.dataset.more);
    });
    e.print.addEventListener("click", () => window.print());
  },

  /* The kind checkboxes, all on (the page's own filter for what to show). */
  drawKinds() {
    this.els.kinds.insertAdjacentHTML("beforeend", this.kinds.map((k) =>
      `<label><input type="checkbox" name="r-kind" value="${k.key}" checked><span>${this.escape(k.label)}</span></label>`).join(""));
  },

  activeKinds() {
    return new Set(Array.from(this.els.kinds.querySelectorAll("input:checked")).map((i) => i.value));
  },

  /* ---------- Where to search from ---------- */

  async fromZip(value) {
    const zip = String(value || "").trim();
    if (!/^\d{5}$/.test(zip)) {
      this.say(this.text.zip_bad || "Type a 5 digit ZIP code.", "error");
      this.els.zip.focus();
      return;
    }
    this.say(this.text.loading);
    const center = await this.zipCenter(zip);
    if (!center) {
      this.say(this.text.zip_unknown, "error");
      return;
    }
    this.origin = { lat: center[0], lon: center[1], label: this.fill(this.text.near_zip || "ZIP {zip}", { zip }) };
    this.search();
  },

  async zipCenter(zip) {
    const prefix = zip.slice(0, 2);
    if (!this.zips.has(prefix)) {
      try {
        const res = await fetch(`${this.root.dataset.base}zips/${prefix}.json`);
        this.zips.set(prefix, res.ok ? await res.json() : {});
      } catch (e) {
        this.zips.set(prefix, {});
      }
    }
    return this.zips.get(prefix)[zip] || null;
  },

  fromLocation() {
    if (!navigator.geolocation) {
      this.say(this.text.locate_denied, "error");
      return;
    }
    this.say(this.text.locating);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.origin = { lat: pos.coords.latitude, lon: pos.coords.longitude, label: this.text.near_you || "your location" };
        this.els.zip.value = "";
        this.search();
      },
      () => this.say(this.text.locate_denied, "error"),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 600000 },
    );
  },

  /* ---------- Searching ---------- */

  async search() {
    const o = this.origin;
    const miles = Number(this.els.miles.value) || 10;
    this.say(this.text.loading);
    const dLat = miles / 69;
    const dLon = miles / (69 * Math.max(0.2, Math.cos((o.lat * Math.PI) / 180)));
    const step = this.index.cell || 1;
    const keys = [];
    for (let la = Math.floor((o.lat - dLat) / step) * step; la <= o.lat + dLat; la += step) {
      for (let lo = Math.floor((o.lon - dLon) / step) * step; lo <= o.lon + dLon; lo += step) {
        const key = `${Math.round(la)}_${Math.round(lo)}`;
        if (this.index.cells[key]) keys.push(key);
      }
    }
    const lists = await Promise.all(keys.map((k) => this.cell(k)));
    const near = [];
    for (const list of lists) {
      for (const p of list) {
        const d = this.miles(o.lat, o.lon, p[6], p[7]);
        if (d <= miles) near.push({ p, d });
      }
    }
    near.sort((a, b) => a.d - b.d);
    this.places = near;
    this.shown = {};
    this.render();
  },

  async cell(key) {
    if (!this.cells.has(key)) {
      this.cells.set(key, (async () => {
        try {
          const res = await fetch(`${this.root.dataset.base}cells/${key}.json.gz`);
          if (!res.ok) return [];
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
            return await new Response(stream).json();
          }
          return JSON.parse(new TextDecoder().decode(bytes)); // the server already unpacked it
        } catch (e) {
          return [];
        }
      })());
    }
    return this.cells.get(key);
  },

  miles(lat1, lon1, lat2, lon2) {
    const r = (x) => (x * Math.PI) / 180;
    const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
  },

  /* ---------- Showing results ---------- */

  render(focusGroup = null) {
    if (!this.origin) return;
    const miles = Number(this.els.miles.value) || 10;
    const kinds = this.activeKinds();
    const words = this.words(this.els.name.value);
    const list = this.places.filter(({ p }) => {
      if (!kinds.has(this.kinds[p[1]].key)) return false;
      if (!words.length) return true;
      const hay = this.words(`${p[0]} ${p[3]} ${p[2]}`);
      return words.every((w) => hay.some((h) => h.startsWith(w)));
    });
    const T = this.text;
    const total = list.length;
    this.say(total === 1 ? this.fill(T.count_one, { miles, where: this.origin.label })
      : total ? this.fill(T.count_many, { n: total.toLocaleString(), miles, where: this.origin.label })
        : this.fill(T.none, { miles, where: this.origin.label }), total ? "done" : "");
    const html = this.groups.map((g) => {
      const items = list.filter(({ p }) => g.kinds.includes(this.kinds[p[1]].key));
      if (!g.kinds.some((k) => kinds.has(k))) return "";
      const limit = this.shown[g.key] || this.PAGE;
      const cards = items.slice(0, limit).map(({ p, d }) => this.card(p, d)).join("");
      const more = items.length > limit
        ? `<p class="r-more"><button type="button" class="t-btn t-btn--small" data-more="${g.key}">${this.escape(this.fill(T.more, { n: Math.min(this.MORE, items.length - limit) }))}</button></p>` : "";
      const empty = items.length ? "" : `<p class="r-empty">${this.escape(this.fill(g.empty || T.group_none, { miles }))}</p>`;
      return `<section class="r-group" aria-labelledby="r-group-${g.key}"><h2 id="r-group-${g.key}">${this.escape(g.title)} `
        + `<span class="r-group__count">${items.length.toLocaleString()}</span></h2>${empty}<ul class="r-cards">${cards}</ul>${more}</section>`;
    }).join("");
    this.els.results.innerHTML = html;
    this.els.print.hidden = !total;
    if (this.els.printHead) {
      this.els.printHead.textContent = this.fill(T.print_head || "Places within {miles} miles of {where}, printed {date}", {
        miles, where: this.origin.label, date: new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }),
      });
    }
    if (focusGroup) {
      const group = document.getElementById(`r-group-${focusGroup}`);
      const cards = group ? group.parentElement.querySelectorAll(".r-card") : [];
      const first = cards[(this.shown[focusGroup] || this.PAGE) - this.MORE];
      if (first) first.querySelector("h3").focus({ preventScroll: false });
    }
  },

  card(p, d) {
    const T = this.text;
    const [name, kindIndex, address, city, state, zip, lat, lon, phone, website, hours, days, note, sourceIndex] = p;
    const kind = this.kinds[kindIndex];
    const source = this.sources[sourceIndex] || {};
    const where = [address, [city, [state, zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(", ");
    const today = this.today(days);
    let when = "";
    if (today) when = `<p class="r-card__when r-card__when--open">${this.escape(this.fill(T.open_today, { hours: today }))}</p>`;
    else if (days && days.length) when = `<p class="r-card__when">${this.escape(T.closed_today)}${hours ? `. ${this.escape(hours)}` : ""}</p>`;
    else if (hours) when = `<p class="r-card__when">${this.escape(hours)}</p>`;
    else if (!["grocery", "restaurant"].includes(kind.key)) when = `<p class="r-card__when">${this.escape(T.call_ahead)}</p>`;
    const stale = source.year ? `<p class="r-card__stale">${this.escape(this.fill(T.stale, { year: source.year }))}</p>` : "";
    const links = [];
    if (phone) links.push(`<a href="tel:${phone.replace(/[^\d+]/g, "")}">${this.escape(T.call)} ${this.escape(phone)}</a>`);
    links.push(`<a href="${this.directions(lat, lon, `${name}, ${where}`)}" target="_blank" rel="noopener">${this.escape(T.directions)}<span class="t-visually-hidden"> ${this.escape(T.new_tab || "(opens in a new tab)")}</span></a>`);
    if (website) links.push(`<a href="${this.escape(website)}" target="_blank" rel="noopener nofollow">${this.escape(T.website)}<span class="t-visually-hidden"> ${this.escape(T.new_tab || "(opens in a new tab)")}</span></a>`);
    const date = source.updated ? this.fill(T.source, { name: source.name, date: this.date(source.updated) })
      : this.fill(T.source_checked, { name: source.name, date: this.date(source.checked) });
    return `<li class="r-card"><h3 class="r-card__name" tabindex="-1">${this.escape(name)}</h3>`
      + `<p class="r-card__meta"><span class="r-card__kind">${this.escape(kind.one)}</span> · ${this.escape(this.fill(T.miles, { d: d < 10 ? d.toFixed(1) : Math.round(d) }))}</p>`
      + `<p class="r-card__where">${this.escape(where)}</p>${when}`
      + (note ? `<p class="r-card__note">${this.escape(note)}</p>` : "")
      + stale
      + `<p class="r-card__links">${links.join("")}</p>`
      + `<p class="r-card__source">${this.escape(date)}</p></li>`;
  },

  /* Today's opening times, like "9am to 12pm" (or "" when not open today or not known). */
  today(days) {
    if (!days || !days.length) return "";
    const now = new Date();
    const weekday = (now.getDay() + 6) % 7;
    const nth = Math.floor((now.getDate() - 1) / 7) + 1;
    return days.filter((d) => d[0] === weekday && (!d[3] || d[3] === nth))
      .map((d) => `${this.clock(d[1])} to ${this.clock(d[2])}`).join(", ");
  },

  clock(mins) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const ap = h < 12 || h === 24 ? "am" : "pm";
    return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${ap}`;
  },

  date(iso) {
    if (!iso) return "";
    const d = new Date(`${iso}T12:00:00`);
    return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  },

  /* A link that opens directions in the visitor's map app (Apple Maps on Apple devices). */
  directions(lat, lon, label) {
    const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && "ontouchend" in document;
    return apple
      ? `https://maps.apple.com/?daddr=${lat},${lon}&q=${encodeURIComponent(label)}`
      : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
  },

  /* ---------- Little helpers ---------- */

  say(text, kind = "") {
    this.els.status.textContent = text || "";
    this.els.status.dataset.kind = kind;
  },

  fill(text, values) {
    return String(text || "").replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m));
  },

  words(text) {
    return String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
  },

  escape(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  },

  debounce(fn, ms) {
    let t = 0;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  },
};
