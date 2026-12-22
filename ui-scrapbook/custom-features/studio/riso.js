/*
 * Riso Splitter (divyaduraisamy.org/studio/riso/): one picture becomes two or three ink layers for a
 * risograph, with a preview of the inks printed on top of each other.
 * Plain JavaScript, no libraries; builds on studio-core.js. The picture never leaves the browser.
 *
 *   StudioRiso         the tool: controls, preview and downloads (started with StudioRiso.init("t-riso"))
 *   StudioRisoInks     common risograph inks with approximate screen colors, and color conversions
 *   StudioRisoSplit    how much of each ink every color needs: a lookup table over RGB (32 levels a
 *                      channel), the picture's own paper color, and the ink amounts of every pixel
 *   StudioRisoScreen   turns ink amounts into what the printer prints (grain, dots, solid or smooth)
 *                      and shows the inks on paper for the preview
 *   StudioRisoPNG      writes grey PNG files that carry their print resolution (300 dpi)
 *
 * How the colors are matched: printed inks act like filters. With ink amounts a1..aK (0 to 1), the
 * light that comes back from the paper is paper × (1 − a1·(1 − ink1)) × … per channel, in linear light
 * (that is also what dots of different inks average to). "Match colors" finds the amounts whose
 * result looks closest to each color (in the OKLab color space, with lightness counted double),
 * once per cell of a 32 × 32 × 32 table, and every pixel then reads its amounts from the table.
 *
 * Hooks: #t-riso and the t-riso-* ids in riso.html; [data-layer="n"] marks each ink's controls.
 */

const StudioRiso = {
  PREVIEW_MIN: 700,   // the preview works on a copy of the picture this many pixels across (at least)
  PREVIEW_MAX: 1400,  // and at most; downloads use the full 300 dpi size
  PAPERS: { white: "#ffffff", cream: "#f5eedb" },
  root: null,
  els: null,
  s: null,

  init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced === "true") return;
    root.dataset.enhanced = "true";
    this.root = root;
    const $ = (sel) => root.querySelector(sel);
    this.els = {
      drop: $("#t-riso-drop"),
      info: $("#t-riso-info"),
      background: $("#t-riso-background"),
      paperField: $("#t-riso-paper-field"),
      paperColor: $("#t-riso-paper-color"),
      modeHint: $("#t-riso-mode-hint"),
      size: $("#t-riso-size"),
      marks: $("#t-riso-marks"),
      zip: $("#t-riso-zip"),
      pdf: $("#t-riso-pdf"),
      png: $("#t-riso-png"),
      bar: $("#t-riso-bar"),
      shown: $("#t-riso-shown"),
      empty: $("#t-riso-empty"),
      print: $("#t-riso-print"),
      canvas: $("#t-riso-canvas"),
      status: $("#t-riso-status"),
    };
    this.s = {
      pic: null,          // the picture as loaded
      src: null,          // the preview copy (canvas) and its pixels
      srcData: null,
      bgWhite: [1, 1, 1], // the picture's background color (linear light), used as "paper"
      tables: new Map(),  // lookup tables already worked out, by tableKey
      amounts: null,      // preview ink amounts (one Uint8Array per ink) and the table they came from
      amountsKey: "",
      covers: [],         // preview layers after texture (0-255 coverage), and what made them
      coverKeys: [],
      image: null,        // reused ImageData for the preview
      running: false,
      again: false,
      told: "",
    };
    this.fillInks();
    StudioPaper.fillSelect(this.els.size, ["letter", "a4", "tabloid", "a3"]);
    this.bindEvents();
    this.sync(this.read());
  },

  bindEvents() {
    StudioFiles.dropZone(this.els.drop, { onFiles: (files) => this.open(files[0]), multiple: false });
    StudioSamples.attach(this.els.drop, { onFiles: (files) => this.open(files[0]) });
    const later = StudioUI.debounce(() => this.schedule(), 120);
    const changed = (e) => {
      if (e.target.type === "file") return;
      this.sync(this.read());
      // Dragging around a color picker sends many changes: wait until it settles.
      if (e.target.type === "color" && e.type === "input") later(); else this.schedule();
    };
    this.root.addEventListener("input", changed);
    this.root.addEventListener("change", changed);
    this.root.querySelectorAll('input[type="range"]').forEach((input) => {
      const out = this.root.querySelector(`output[for="${input.id}"]`);
      const percent = /bright|contrast/.test(input.id);
      StudioUI.range(input, out, (v) => (percent ? `${100 + v}%` : String(v)));
    });
    this.els.zip.addEventListener("click", () => this.downloadLayers());
    this.els.pdf.addEventListener("click", () => this.downloadPdf());
    this.els.png.addEventListener("click", () => this.downloadPreview());
  },

  fillInks() {
    const options = StudioRisoInks.list.map((ink) => `<option value="${ink.id}">${StudioUI.escape(ink.name)}</option>`).join("")
      + `<option value="${StudioRisoInks.CUSTOM}">Custom color</option>`;
    [1, 2, 3].forEach((n) => {
      const select = this.root.querySelector(`#t-riso-ink-${n}`);
      select.innerHTML = options;
      select.value = StudioRisoInks.defaults[n - 1];
    });
  },

  /* ---------- Reading the controls ---------- */

  inkAt(n) {
    const id = this.root.querySelector(`#t-riso-ink-${n}`).value;
    if (id === StudioRisoInks.CUSTOM) {
      return { id, name: "Custom color", hex: this.root.querySelector(`#t-riso-custom-${n}`).value };
    }
    return StudioRisoInks.find(id);
  },

  read() {
    const r = this.root;
    const pick = (name, fallback) => {
      const el = r.querySelector(`input[name="${name}"]:checked`);
      return el ? el.value : fallback;
    };
    const count = pick("t-riso-count", "2") === "3" ? 3 : 2;
    const inks = [];
    const layers = [];
    for (let n = 1; n <= count; n++) {
      inks.push(this.inkAt(n));
      layers.push({
        texture: r.querySelector(`#t-riso-texture-${n}`).value,
        dot: Number(r.querySelector(`#t-riso-dot-${n}`).value),
        grain: Number(r.querySelector(`#t-riso-grain-${n}`).value),
        bright: Number(r.querySelector(`#t-riso-bright-${n}`).value),
        contrast: Number(r.querySelector(`#t-riso-contrast-${n}`).value),
        show: r.querySelector(`#t-riso-show-${n}`).checked,
      });
    }
    const paperChoice = pick("t-riso-paper", "white");
    return {
      count,
      inks,
      layers,
      paperChoice,
      paper: this.PAPERS[paperChoice] || this.els.paperColor.value,
      mode: pick("t-riso-mode", "match"),
      view: pick("t-riso-view", "all"),
      size: this.els.size.value,
      marks: this.els.marks.checked,
      background: this.els.background.checked,
    };
  },

  /* Show and hide controls, and keep ink names and swatches up to date. */
  sync(s) {
    const r = this.root;
    r.querySelectorAll("[data-layer]").forEach((el) => { el.hidden = Number(el.dataset.layer) > s.count; });
    if (/^[0-9]$/.test(s.view) && Number(s.view) > s.count) {
      r.querySelector('input[name="t-riso-view"][value="all"]').checked = true;
      s.view = "all";
    }
    [1, 2, 3].forEach((n) => {
      const ink = this.inkAt(n);
      r.querySelectorAll(`[data-layer="${n}"] [data-swatch]`).forEach((sw) => { sw.style.background = ink.hex; });
      r.querySelectorAll(`[data-layer="${n}"] [data-name]`).forEach((el) => {
        el.textContent = el.closest(".t-riso__layer") ? `Layer ${n}: ${ink.name}` : ink.name;
      });
      r.querySelector(`#t-riso-custom-${n}`).closest(".t-riso__custom").hidden = ink.id !== StudioRisoInks.CUSTOM;
      const texture = r.querySelector(`#t-riso-texture-${n}`).value;
      r.querySelectorAll(`.t-riso__layer[data-layer="${n}"] [data-for]`).forEach((el) => { el.hidden = el.dataset.for !== texture; });
    });
    this.els.paperField.hidden = s.paperChoice !== "custom";
    this.els.shown.hidden = s.view !== "all";
    this.els.modeHint.textContent = s.mode === "tones"
      ? (s.count === 3
        ? "Ink 1 prints the darks, ink 2 the middle tones and ink 3 the light tones. Choose your darkest ink as ink 1."
        : "Ink 1 prints the darks and ink 2 the middle tones. Choose your darkest ink as ink 1.")
      : "Works out how much of each ink, printed on top of each other, comes closest to every color in your picture.";
    const ready = !!this.s.pic;
    [this.els.zip, this.els.pdf, this.els.png].forEach((b) => { if (!b.hasAttribute("aria-busy")) b.disabled = !ready; });
  },

  white(s) {
    return s.background ? this.s.bgWhite : [1, 1, 1];
  },

  /* What the lookup table depends on. */
  tableKey(s) {
    const w = this.white(s).map((v) => v.toFixed(4)).join(",");
    return s.mode === "tones" ? `tones|${s.count}|${w}` : `match|${s.inks.map((i) => i.hex.toLowerCase()).join(",")}|${w}`;
  },

  tableOptions(s) {
    return { mode: s.mode, inks: s.inks.map((i) => StudioRisoInks.linear(i.hex)), white: this.white(s) };
  },

  async tableFor(s) {
    const key = this.tableKey(s);
    let table = this.s.tables.get(key);
    if (!table) {
      table = await StudioRisoSplit.table(this.tableOptions(s));
      this.remember(key, table);
    }
    return table;
  },

  remember(key, table) {
    this.s.tables.set(key, table);
    if (this.s.tables.size > 8) this.s.tables.delete(this.s.tables.keys().next().value);
  },

  /* ---------- The picture ---------- */

  async open(file) {
    if (!file) return;
    this.say("Opening the picture…");
    try {
      this.usePicture(await StudioFiles.loadImage(file), file.name);
    } catch (e) {
      this.say(e && e.message ? e.message : "Couldn't open that picture.", "error");
    }
  },

  usePicture(pic, label) {
    const frame = this.els.print.parentElement;
    const want = Math.round((frame.clientWidth || 800) * Math.min(2, window.devicePixelRatio || 1));
    const target = Math.max(this.PREVIEW_MIN, Math.min(this.PREVIEW_MAX, want));
    const scale = target / Math.max(pic.width, pic.height);
    const src = StudioCanvas.make(pic.width * scale, pic.height * scale);
    const ctx = StudioCanvas.context(src, true);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(pic.image || pic, 0, 0, src.width, src.height);
    Object.assign(this.s, {
      pic,
      src,
      srcData: StudioCanvas.pixels(src),
      amountsKey: "",
      covers: [],
      coverKeys: [],
      image: null,
      told: "",
    });
    this.s.bgWhite = StudioRisoSplit.background(this.s.srcData);
    this.els.empty.hidden = true;
    this.els.print.hidden = false;
    this.els.bar.hidden = false;
    this.els.info.hidden = false;
    this.root.querySelector("#t-riso-jump").hidden = false;
    this.els.info.textContent = `${label}: ${pic.width} × ${pic.height} pixels`;
    this.sync(this.read());
    this.schedule();
  },

  /* ---------- The preview ---------- */

  /* Redraw soon; changes that arrive while a redraw is running start another one after it. */
  schedule() {
    if (this.s.running) {
      this.s.again = true;
      return;
    }
    this.s.running = true;
    requestAnimationFrame(async () => {
      try {
        do {
          this.s.again = false;
          await this.update();
        } while (this.s.again);
      } catch (e) {
        console.error(e);
        this.say("Something went wrong with the preview. Please try again.", "error");
      } finally {
        this.s.running = false;
      }
    });
  },

  async update() {
    if (!this.s.pic) return;
    const s = this.read();
    const key = this.tableKey(s);
    let table = this.s.tables.get(key);
    if (!table) {
      this.say("Mixing the inks…");
      table = await StudioRisoSplit.table(this.tableOptions(s), () => this.tableKey(this.read()) !== key);
      if (!table) return; // the inks changed meanwhile: the next round starts over
      this.remember(key, table);
    }
    const { width: w, height: h } = this.s.src;
    if (this.s.amountsKey !== key) {
      this.s.amounts = StudioRisoSplit.amounts(this.s.srcData, table, s.count);
      this.s.amountsKey = key;
      this.s.coverKeys = [];
    }
    const dpi = this.previewDpi(s);
    s.layers.forEach((layer, k) => {
      const size = layer.texture === "dots" ? layer.dot : layer.texture === "grain" ? layer.grain : "";
      const ck = [key, k, layer.texture, size, layer.bright, layer.contrast, dpi.toFixed(1)].join("|");
      if (this.s.coverKeys[k] !== ck) {
        this.s.covers[k] = StudioRisoScreen.render(this.s.amounts[k], w, h, { ...layer, angle: StudioRisoScreen.ANGLES[k], dpi });
        this.s.coverKeys[k] = ck;
      }
    });
    this.draw(s);
    if (this.s.told !== key) {
      this.s.told = key;
      this.say(`Split into ${this.list(s.inks.map((i) => i.name))}${s.mode === "tones" ? ", by light and dark" : ""}.`);
    }
  },

  /* The preview copy's pixels per inch of the printed picture (so dots and grain keep their print size). */
  previewDpi(s) {
    return this.s.src.width / (this.layout(s).art.w / 72);
  },

  draw(s) {
    const { canvas, print } = this.els;
    const { width: w, height: h } = this.s.src;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    print.style.setProperty("--t-riso-paper", s.paper);
    const paperName = s.paperChoice === "custom" ? "your paper color" : `${s.paperChoice} paper`;
    if (s.view === "original") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.s.src, 0, 0);
      canvas.setAttribute("aria-label", "The original picture.");
      return;
    }
    const show = s.layers.map((layer, k) => (s.view === "all" ? layer.show : s.view === String(k + 1)));
    const covers = this.s.covers.slice(0, s.count).filter((c, k) => show[k]);
    const inks = s.inks.filter((ink, k) => show[k]);
    if (!this.s.image || this.s.image.width !== w || this.s.image.height !== h) this.s.image = ctx.createImageData(w, h);
    this.simulateInto(this.s.image, covers, inks, s.paper);
    ctx.putImageData(this.s.image, 0, 0);
    canvas.setAttribute("aria-label", inks.length
      ? `Preview of the print: ${this.list(inks.map((i) => i.name))} on ${paperName}.`
      : `Preview of the print with every ink hidden: just ${paperName}.`);
  },

  simulateInto(image, covers, inks, paper) {
    StudioRisoScreen.simulate(covers, inks.map((i) => StudioRisoInks.linear(i.hex)), StudioRisoInks.linear(paper), image.data);
  },

  /* ---------- Printing size ---------- */

  /*
   * Where the picture goes on the page (points), and the print size in pixels. The page turns
   * sideways when that makes the picture bigger. Registration marks need a wider margin.
   */
  layout(s) {
    const pic = this.s.pic;
    const margin = s.marks ? 54 : 36;
    const options = [false, true].map((landscape) => {
      const page = StudioPaper.size(s.size, landscape);
      const scale = Math.min((page.w - 2 * margin) / pic.width, (page.h - 2 * margin) / pic.height);
      return { landscape, page, scale };
    });
    const pick = options[1].scale > options[0].scale * 1.001 ? options[1] : options[0];
    const { page, scale } = pick;
    const w = pic.width * scale;
    const h = pic.height * scale;
    const art = { x: (page.w - w) / 2, y: (page.h - h) / 2, w, h };
    // 300 dpi, unless the picture would be too big for this browser to hold.
    const dpi = 300 * StudioCanvas.limit((w / 72) * 300, (h / 72) * 300, 16384);
    return {
      page,
      art,
      dpi,
      landscape: pick.landscape,
      artW: Math.max(1, Math.round((w / 72) * dpi)),
      artH: Math.max(1, Math.round((h / 72) * dpi)),
      pageW: Math.round((page.w / 72) * dpi),
      pageH: Math.round((page.h / 72) * dpi),
    };
  },

  /* Registration mark centres (points): just outside the middle of each side of the picture. */
  markSpots(L) {
    const { art } = L;
    const gap = 22;
    return [
      [art.x + art.w / 2, art.y - gap],
      [art.x + art.w / 2, art.y + art.h + gap],
      [art.x - gap, art.y + art.h / 2],
      [art.x + art.w + gap, art.y + art.h / 2],
    ];
  },

  label(s, k) {
    return `Layer ${k + 1}: ${s.inks[k].name}`;
  },

  /*
   * Make each layer at print size, one at a time (so big pages fit in memory), and hand it to each(k, cover).
   * opts.w, opts.h and opts.dpi make a smaller copy instead (the preview download).
   */
  async printLayers(s, L, table, each, { w = L.artW, h = L.artH, dpi = L.dpi } = {}) {
    const c = StudioCanvas.make(w, h);
    const ctx = StudioCanvas.context(c, true);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(this.s.pic.image || this.s.pic, 0, 0, w, h);
    let img = ctx.getImageData(0, 0, w, h);
    c.width = 1;
    c.height = 1;
    const amounts = StudioRisoSplit.amounts(img, table, s.count);
    img = null;
    for (let k = 0; k < s.count; k++) {
      await StudioUI.nextFrame();
      const cover = StudioRisoScreen.render(amounts[k], w, h, { ...s.layers[k], angle: StudioRisoScreen.ANGLES[k], dpi });
      amounts[k] = null;
      await each(k, cover);
    }
  },

  /* A whole page in grey (white paper, black = full ink), with marks and a label when asked. */
  pageGray(L, cover, label) {
    const { pageW, pageH, artW, artH } = L;
    const page = new Uint8Array(pageW * pageH).fill(255);
    const ox = Math.min(pageW - artW, Math.max(0, Math.round((L.art.x / 72) * L.dpi)));
    const oy = Math.min(pageH - artH, Math.max(0, Math.round((L.art.y / 72) * L.dpi)));
    for (let y = 0; y < artH; y++) {
      const row = (oy + y) * pageW + ox;
      const from = y * artW;
      for (let x = 0; x < artW; x++) page[row + x] = 255 - cover[from + x];
    }
    if (label) this.stampMarks(page, L, label);
    return page;
  },

  /* Registration marks and the label, drawn small on a canvas and pressed onto the grey page. */
  stampMarks(page, L, label) {
    const k = L.dpi / 72;
    const r = 9 * k;
    const lw = Math.max(1, 0.5 * k);
    const size = Math.ceil(2 * r + 2 * lw + 2);
    const c = StudioCanvas.make(size, size);
    const ctx = StudioCanvas.context(c, true);
    const mid = size / 2;
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(mid, mid, r * 0.6, 0, Math.PI * 2);
    ctx.moveTo(mid - r, mid);
    ctx.lineTo(mid + r, mid);
    ctx.moveTo(mid, mid - r);
    ctx.lineTo(mid, mid + r);
    ctx.stroke();
    const mark = ctx.getImageData(0, 0, size, size).data;
    this.markSpots(L).forEach(([x, y]) => this.stamp(page, L.pageW, L.pageH, Math.round(x * k - mid), Math.round(y * k - mid), mark, size, size));
    const px = 8 * k;
    const t = StudioCanvas.make(10, 10);
    let tctx = StudioCanvas.context(t, true);
    const font = `${px}px Helvetica, Arial, sans-serif`;
    tctx.font = font;
    t.width = Math.ceil(tctx.measureText(label).width + 4);
    t.height = Math.ceil(px * 1.4);
    tctx = StudioCanvas.context(t, true);
    tctx.font = font;
    tctx.fillStyle = "#000000";
    tctx.fillText(label, 2, Math.round(px * 1.05));
    const text = tctx.getImageData(0, 0, t.width, t.height).data;
    this.stamp(page, L.pageW, L.pageH, Math.round(21.6 * k - 2), Math.round(21.6 * k - px * 1.05), text, t.width, t.height);
  },

  stamp(page, W, H, x0, y0, rgba, w, h) {
    for (let y = 0; y < h; y++) {
      const py = y0 + y;
      if (py < 0 || py >= H) continue;
      for (let x = 0; x < w; x++) {
        const a = rgba[(y * w + x) * 4 + 3];
        const px = x0 + x;
        if (!a || px < 0 || px >= W) continue;
        const i = py * W + px;
        if (255 - a < page[i]) page[i] = 255 - a;
      }
    }
  },

  /* ---------- Downloads ---------- */

  async downloadLayers() {
    if (!this.s.pic) return;
    await StudioUI.busy(this.els.zip, this.els.status, async () => {
      const s = this.read();
      const table = await this.tableFor(s);
      const L = this.layout(s);
      const base = this.s.pic.name || "picture";
      const zip = StudioZip.create();
      await this.printLayers(s, L, table, async (k, cover) => {
        const page = this.pageGray(L, cover, s.marks ? this.label(s, k) : "");
        const png = await StudioRisoPNG.gray(page, L.pageW, L.pageH, L.dpi);
        zip.add(`${base}-layer-${k + 1}-${StudioFiles.baseName(s.inks[k].name)}.png`, png);
      });
      StudioDownload.save(await zip.blob(), `${base}-riso-layers.zip`);
      this.say(`Downloaded ${s.count} layers in a ZIP file: one black and white PNG for each ink, ${Math.round(L.dpi)} dpi. Print them at 100%.`, "done");
    }, "Making the layers…");
  },

  async downloadPdf() {
    if (!this.s.pic) return;
    await StudioUI.busy(this.els.pdf, this.els.status, async () => {
      const s = this.read();
      const table = await this.tableFor(s);
      const L = this.layout(s);
      const base = this.s.pic.name || "picture";
      const pdf = StudioPDF.create({ title: `${base} riso layers` });
      const canvas = StudioCanvas.make(L.artW, L.artH);
      const ctx = StudioCanvas.context(canvas, true);
      const image = ctx.createImageData(L.artW, L.artH);
      const d = image.data;
      await this.printLayers(s, L, table, async (k, cover) => {
        for (let p = 0, i = 0; p < cover.length; p++, i += 4) {
          const v = 255 - cover[p];
          d[i] = v;
          d[i + 1] = v;
          d[i + 2] = v;
          d[i + 3] = 255;
        }
        ctx.putImageData(image, 0, 0);
        let marks = null;
        if (s.marks) {
          marks = StudioPDF.marks(L.page.h);
          this.markSpots(L).forEach(([x, y]) => marks.target(x, y, 9));
          marks.text(21.6, 21.6, 8, this.label(s, k));
        }
        await pdf.addPage({
          width: L.page.w,
          height: L.page.h,
          images: [{ canvas, x: L.art.x, y: L.art.y, w: L.art.w, h: L.art.h, format: "lossless", gray: true }],
          marks,
        });
      });
      StudioDownload.save(await pdf.blob(), `${base}-riso-layers.pdf`);
      this.say(`Downloaded the PDF: ${s.count} pages, one black and white page for each ink. Print it at 100%.`, "done");
    }, "Making the PDF…");
  },

  async downloadPreview() {
    if (!this.s.pic) return;
    await StudioUI.busy(this.els.png, this.els.status, async () => {
      const s = this.read();
      const table = await this.tableFor(s);
      const L = this.layout(s);
      const scale = Math.min(1, 2400 / Math.max(L.artW, L.artH));
      const w = Math.max(1, Math.round(L.artW * scale));
      const h = Math.max(1, Math.round(L.artH * scale));
      const covers = [];
      await this.printLayers(s, L, table, (k, cover) => { covers[k] = cover; }, { w, h, dpi: L.dpi * scale });
      const show = s.layers.map((layer) => layer.show);
      const margin = Math.round(Math.max(w, h) * 0.04);
      const out = StudioCanvas.make(w + 2 * margin, h + 2 * margin);
      const ctx = StudioCanvas.context(out);
      ctx.fillStyle = s.paper;
      ctx.fillRect(0, 0, out.width, out.height);
      const image = ctx.createImageData(w, h);
      this.simulateInto(image, covers.filter((c, k) => show[k]), s.inks.filter((ink, k) => show[k]), s.paper);
      ctx.putImageData(image, margin, margin);
      StudioDownload.save(await StudioCanvas.toBlob(out, "image/png"), `${this.s.pic.name || "picture"}-riso-preview.png`);
      this.say("Downloaded the preview as a PNG.", "done");
    }, "Making the preview…");
  },

  /* ---------- Small helpers ---------- */

  say(text, kind = "") {
    StudioUI.say(this.els.status, text, kind);
  },

  /* "A", "A and B", "A, B and C" */
  list(names) {
    return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  },
};

/* Common risograph inks. The screen colors are approximate: real inks vary with the printer and paper. */
const StudioRisoInks = {
  CUSTOM: "custom",
  defaults: ["blue", "fluorescent-pink", "yellow"],
  list: [
    { id: "black", name: "Black", hex: "#000000" },
    { id: "blue", name: "Blue", hex: "#0078bf" },
    { id: "medium-blue", name: "Medium Blue", hex: "#3255a4" },
    { id: "federal-blue", name: "Federal Blue", hex: "#3d5588" },
    { id: "cornflower", name: "Cornflower", hex: "#62a8e5" },
    { id: "aqua", name: "Aqua", hex: "#5ec8e5" },
    { id: "teal", name: "Teal", hex: "#00838a" },
    { id: "green", name: "Green", hex: "#00a95c" },
    { id: "hunter-green", name: "Hunter Green", hex: "#407060" },
    { id: "bright-red", name: "Bright Red", hex: "#f15060" },
    { id: "fluorescent-pink", name: "Fluorescent Pink", hex: "#ff48b0" },
    { id: "fluorescent-orange", name: "Fluorescent Orange", hex: "#ff7477" },
    { id: "orange", name: "Orange", hex: "#ff6c2f" },
    { id: "sunflower", name: "Sunflower", hex: "#ffb511" },
    { id: "yellow", name: "Yellow", hex: "#ffe800" },
    { id: "purple", name: "Purple", hex: "#765ba7" },
    { id: "violet", name: "Violet", hex: "#9d7ad2" },
    { id: "burgundy", name: "Burgundy", hex: "#914e72" },
    { id: "brown", name: "Brown", hex: "#925f52" },
    { id: "flat-gold", name: "Flat Gold", hex: "#bb8b41" },
    { id: "light-gray", name: "Light Gray", hex: "#88898a" },
  ],
  toLinear: null,   // sRGB 0-255 → linear light 0-1
  fromLinear: null, // linear light in 4096 steps → sRGB 0-255

  find(id) {
    return this.list.find((ink) => ink.id === id) || this.list[0];
  },

  setup() {
    if (this.toLinear) return;
    this.toLinear = new Float32Array(256);
    for (let i = 0; i < 256; i++) this.toLinear[i] = this.linearOf(i / 255);
    this.fromLinear = new Uint8Array(4097);
    for (let i = 0; i <= 4096; i++) {
      const c = i / 4096;
      const v = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
      this.fromLinear[i] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
  },

  /* One sRGB channel (0-1) in linear light. */
  linearOf(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  },

  rgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    const n = m ? parseInt(m[1], 16) : 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  },

  /* "#0078bf" → [r, g, b] in linear light. */
  linear(hex) {
    this.setup();
    return this.rgb(hex).map((v) => this.toLinear[v]);
  },

  /* Linear light 0-1 → sRGB 0-255. */
  encode(x) {
    return this.fromLinear[Math.round(Math.min(1, Math.max(0, x)) * 4096)];
  },
};

/* How much of each ink every color needs. */
const StudioRisoSplit = {
  LEVELS: 32,    // the lookup table has 32 steps per channel; pixels between steps blend the nearest 8
  LIGHTNESS: 2,  // when matching, lightness errors count double: with few inks, tones matter most

  /*
   * The lookup table: for each of LEVELS³ colors, K ink amounts (0-1), as one Float32Array.
   *   mode "match" (closest color) or "tones" (light and dark); inks: K colors in linear light;
   *   white: the picture's paper color in linear light (it prints as bare paper).
   *   stop(): checked between slices; when it says true the work is dropped and null comes back.
   */
  async table({ mode, inks, white }, stop = () => false) {
    StudioRisoInks.setup();
    const N = this.LEVELS;
    const K = inks.length;
    const out = new Float32Array(N * N * N * K);
    const level = new Float64Array(N);
    for (let i = 0; i < N; i++) level[i] = StudioRisoInks.linearOf(i / (N - 1));
    const solve = mode === "tones" ? this.tones(K) : this.matcher(inks);
    const target = new Float64Array(3);
    const amounts = new Float64Array(K);
    let o = 0;
    for (let r = 0; r < N; r++) {
      target[0] = Math.min(1, level[r] / white[0]);
      for (let g = 0; g < N; g++) {
        target[1] = Math.min(1, level[g] / white[1]);
        for (let b = 0; b < N; b++) {
          target[2] = Math.min(1, level[b] / white[2]);
          solve(target, amounts);
          for (let k = 0; k < K; k++) out[o++] = amounts[k];
        }
      }
      if (mode !== "tones" && r % 4 === 3 && r < N - 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (stop()) return null;
      }
    }
    return out;
  },

  /* "Light and dark": each ink takes a band of tones, from the darks (ink 1) to the light tones. */
  tones(K) {
    const ramps = K >= 3 ? [[0.55, 1], [0.25, 0.8], [0, 0.45]] : [[0.4, 1], [0, 0.62]];
    return (t, out) => {
      const y = Math.min(1, 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2]);
      const dark = 1 - StudioRisoInks.encode(y) / 255;
      for (let k = 0; k < K; k++) {
        const [lo, hi] = ramps[Math.min(k, ramps.length - 1)];
        out[k] = Math.min(1, Math.max(0, (dark - lo) / (hi - lo)));
      }
    };
  },

  /*
   * "Match colors": a solver for one color at a time. It starts from the nearest mix on a coarse grid
   * of ink amounts, then refines it (Gauss-Newton steps that keep every amount between 0 and 1).
   */
  matcher(inks) {
    const K = inks.length;
    const LW = this.LIGHTNESS;
    const take = inks.map((c) => [1 - c[0], 1 - c[1], 1 - c[2]]);
    const lab = new Float64Array(3);
    const toLab = (r, g, b) => {
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      lab[0] = LW * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
      lab[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
      lab[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    };
    const printed = (a) => {
      let r = 1;
      let g = 1;
      let b = 1;
      for (let k = 0; k < K; k++) {
        const t = take[k];
        r *= 1 - a[k] * t[0];
        g *= 1 - a[k] * t[1];
        b *= 1 - a[k] * t[2];
      }
      toLab(r, g, b);
    };
    const steps = K >= 3 ? 7 : 11;
    const count = steps ** K;
    const gridLab = new Float64Array(count * 3);
    const gridA = new Float64Array(count * K);
    const a = new Float64Array(K);
    for (let i = 0; i < count; i++) {
      let rest = i;
      for (let k = 0; k < K; k++) {
        a[k] = (rest % steps) / (steps - 1);
        rest = Math.floor(rest / steps);
        gridA[i * K + k] = a[k];
      }
      printed(a);
      gridLab[i * 3] = lab[0];
      gridLab[i * 3 + 1] = lab[1];
      gridLab[i * 3 + 2] = lab[2];
    }
    const T = new Float64Array(3);
    const res = new Float64Array(3);
    const J = new Float64Array(3 * K);
    const trial = new Float64Array(K);
    const free = new Int32Array(K);
    const M = new Float64Array(9);
    const v = new Float64Array(3);
    const d = new Float64Array(3);
    const err = (x) => {
      printed(x);
      res[0] = lab[0] - T[0];
      res[1] = lab[1] - T[1];
      res[2] = lab[2] - T[2];
      return res[0] * res[0] + res[1] * res[1] + res[2] * res[2];
    };
    return (target, out) => {
      toLab(target[0], target[1], target[2]);
      T[0] = lab[0];
      T[1] = lab[1];
      T[2] = lab[2];
      let best = 0;
      let bestD = Infinity;
      for (let i = 0, j = 0; i < count; i++, j += 3) {
        const d0 = gridLab[j] - T[0];
        const d1 = gridLab[j + 1] - T[1];
        const d2 = gridLab[j + 2] - T[2];
        const dist = d0 * d0 + d1 * d1 + d2 * d2;
        if (dist < bestD) {
          bestD = dist;
          best = i;
        }
      }
      for (let k = 0; k < K; k++) a[k] = gridA[best * K + k];
      let E = err(a);
      for (let it = 0; it < 10 && E > 1e-12; it++) {
        const r0 = res[0];
        const r1 = res[1];
        const r2 = res[2];
        for (let k = 0; k < K; k++) {
          const h = a[k] > 0.5 ? -1e-4 : 1e-4;
          for (let q = 0; q < K; q++) trial[q] = a[q];
          trial[k] += h;
          err(trial);
          J[k] = (res[0] - r0) / h;
          J[K + k] = (res[1] - r1) / h;
          J[2 * K + k] = (res[2] - r2) / h;
        }
        // An ink already at none (or full) that wants to go further stays where it is.
        let n = 0;
        for (let k = 0; k < K; k++) {
          const g = J[k] * r0 + J[K + k] * r1 + J[2 * K + k] * r2;
          if ((a[k] <= 0 && g > 0) || (a[k] >= 1 && g < 0)) continue;
          free[n++] = k;
        }
        if (!n) break;
        for (let i = 0; i < n; i++) {
          const ki = free[i];
          v[i] = -(J[ki] * r0 + J[K + ki] * r1 + J[2 * K + ki] * r2);
          for (let j = 0; j < n; j++) {
            const kj = free[j];
            M[i * 3 + j] = J[ki] * J[kj] + J[K + ki] * J[K + kj] + J[2 * K + ki] * J[2 * K + kj] + (i === j ? 1e-9 : 0);
          }
        }
        if (!this.solve(M, v, n, d)) break;
        let moved = false;
        for (let step = 1; step > 0.04; step *= 0.5) {
          for (let q = 0; q < K; q++) trial[q] = a[q];
          for (let i = 0; i < n; i++) trial[free[i]] = Math.min(1, Math.max(0, a[free[i]] + step * d[i]));
          const En = err(trial);
          if (En < E) {
            let change = 0;
            for (let q = 0; q < K; q++) {
              change = Math.max(change, Math.abs(trial[q] - a[q]));
              a[q] = trial[q];
            }
            E = En;
            moved = change > 1e-5;
            break;
          }
        }
        if (!moved) break;
      }
      for (let k = 0; k < K; k++) out[k] = a[k];
    };
  },

  /* Solve the n × n system M x = v (n ≤ 3; M has rows of 3). False when it has no single answer. */
  solve(M, v, n, x) {
    const A = this.scratch || (this.scratch = new Float64Array(12));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i * 4 + j] = M[i * 3 + j];
      A[i * 4 + 3] = v[i];
    }
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r * 4 + c]) > Math.abs(A[p * 4 + c])) p = r;
      if (Math.abs(A[p * 4 + c]) < 1e-14) return false;
      if (p !== c) {
        for (let j = 0; j < 4; j++) {
          const t = A[c * 4 + j];
          A[c * 4 + j] = A[p * 4 + j];
          A[p * 4 + j] = t;
        }
      }
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = A[r * 4 + c] / A[c * 4 + c];
        if (f) for (let j = c; j < 4; j++) A[r * 4 + j] -= f * A[c * 4 + j];
      }
    }
    for (let i = 0; i < n; i++) x[i] = A[i * 4 + 3] / A[i * 4 + i];
    return true;
  },

  /*
   * Ink amounts (0-255) for every pixel of an ImageData: one Uint8Array per ink. Each pixel blends
   * the table's 8 nearest colors. See-through pixels count as paper.
   */
  amounts(img, table, K) {
    const N = this.LEVELS;
    const { data, width, height } = img;
    const n = width * height;
    const outs = Array.from({ length: K }, () => new Uint8Array(n));
    const idx = new Int32Array(256);
    const frac = new Float32Array(256);
    for (let v = 0; v < 256; v++) {
      const f = (v * (N - 1)) / 255;
      const i = Math.min(N - 2, Math.floor(f));
      idx[v] = i;
      frac[v] = f - i;
    }
    const sR = N * N * K;
    const sG = N * K;
    const sB = K;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];
      const alpha = data[i + 3];
      if (alpha < 255) {
        const t = alpha / 255;
        r = Math.round(r * t + 255 * (1 - t));
        g = Math.round(g * t + 255 * (1 - t));
        b = Math.round(b * t + 255 * (1 - t));
      }
      const fr = frac[r];
      const fg = frac[g];
      const fb = frac[b];
      const base = idx[r] * sR + idx[g] * sG + idx[b] * sB;
      for (let k = 0; k < K; k++) {
        const o = base + k;
        const c00 = table[o] + (table[o + sB] - table[o]) * fb;
        const c01 = table[o + sG] + (table[o + sG + sB] - table[o + sG]) * fb;
        const c10 = table[o + sR] + (table[o + sR + sB] - table[o + sR]) * fb;
        const c11 = table[o + sR + sG] + (table[o + sR + sG + sB] - table[o + sR + sG]) * fb;
        const c0 = c00 + (c01 - c00) * fg;
        const c1 = c10 + (c11 - c10) * fg;
        const value = c0 + (c1 - c0) * fr;
        outs[k][p] = value <= 0 ? 0 : value >= 1 ? 255 : (value * 255 + 0.5) | 0;
      }
    }
    return outs;
  },

  /*
   * The picture's paper. When the picture's edges are mostly one pale, nearly grey color (the paper
   * of a scan or photo of a drawing, a cream background), that color in linear light, a little
   * darker so all of it counts as paper. Otherwise white [1, 1, 1], so photos and skies keep their colors.
   */
  background(img) {
    StudioRisoInks.setup();
    const { data, width: w, height: h } = img;
    const m = Math.max(2, Math.round(0.03 * Math.min(w, h)));
    const edge = [];
    const hist = new Float64Array(256);
    const at = (x, y) => {
      const i = (y * w + x) * 4;
      const t = data[i + 3] / 255;
      const r = Math.round(data[i] * t + 255 * (1 - t));
      const g = Math.round(data[i + 1] * t + 255 * (1 - t));
      const b = Math.round(data[i + 2] * t + 255 * (1 - t));
      const v = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
      edge.push(r, g, b, v);
      hist[v] += 1;
    };
    for (let y = 0; y < h; y++) {
      if (y < m || y >= h - m) for (let x = 0; x < w; x++) at(x, y);
      else for (let x = 0; x < w; x++) if (x < m || x >= w - m) at(x, y);
    }
    const n = edge.length / 4;
    let peak = -1;
    let peakCount = 0;
    for (let v = 150; v < 256; v++) {
      let c = 0;
      for (let dv = -2; dv <= 2; dv++) c += hist[Math.min(255, Math.max(0, v + dv))];
      if (c > peakCount) {
        peakCount = c;
        peak = v;
      }
    }
    if (peak < 0 || peak >= 252) return [1, 1, 1];
    const lo = Math.max(0, peak - 8);
    const hi = Math.min(255, peak + 8);
    const sum = [0, 0, 0];
    let count = 0;
    for (let i = 0; i < edge.length; i += 4) {
      if (edge[i + 3] < lo || edge[i + 3] > hi) continue;
      sum[0] += edge[i];
      sum[1] += edge[i + 1];
      sum[2] += edge[i + 2];
      count += 1;
    }
    if (count / n < 0.6) return [1, 1, 1];
    const mean = sum.map((v) => v / count);
    if (Math.max(...mean) - Math.min(...mean) > 45) return [1, 1, 1]; // a colored background, not paper
    const lift = StudioRisoInks.toLinear[lo] / StudioRisoInks.toLinear[peak];
    return mean.map((v) => Math.min(1, Math.max(0.2, StudioRisoInks.linearOf(v / 255) * lift)));
  },
};

/* What the printer prints: each layer's coverage (0-255 per pixel, 255 = full ink). */
const StudioRisoScreen = {
  ANGLES: [45, 75, 15],                                      // each layer's dots at their own angle
  DOTS_PER_INCH: [106, 85, 70, 58, 48, 40, 33, 27, 21, 16],  // dot size 1 (small) to 10 (big)
  CLEAN: 0.03,   // less ink than this prints as none (no stray specks on the paper), more than 1 − this as full
  dotCache: null,

  /* Brightness (brighter = less ink) and contrast, as a table from ink amount (0-255) to 0-1. */
  curve(bright, contrast) {
    const out = new Float32Array(256);
    const gamma = Math.pow(2, bright / 50);
    const slope = Math.pow(2, contrast / 40);
    for (let v = 0; v < 256; v++) {
      let a = Math.pow(v / 255, gamma);
      a = Math.min(1, Math.max(0, 0.5 + (a - 0.5) * slope));
      out[v] = a < this.CLEAN ? 0 : a > 1 - this.CLEAN ? 1 : a;
    }
    return out;
  },

  /*
   * One layer: amounts (Uint8Array, w × h) → coverage (Uint8Array).
   *   texture "grain" (error diffusion), "dots" (halftone), "solid" (threshold) or "smooth" (grey);
   *   dpi: pixels per inch of this copy, so dots and grain keep their printed size at any resolution.
   */
  render(amounts, w, h, { texture = "grain", dot = 5, grain = 2, bright = 0, contrast = 0, angle = 45, dpi = 300 } = {}) {
    const curve = this.curve(bright, contrast);
    const n = w * h;
    const out = new Uint8Array(n);
    if (texture === "smooth") {
      const lut = new Uint8Array(256);
      for (let v = 0; v < 256; v++) lut[v] = Math.round(curve[v] * 255);
      for (let i = 0; i < n; i++) out[i] = lut[amounts[i]];
    } else if (texture === "solid") {
      for (let i = 0; i < n; i++) out[i] = curve[amounts[i]] >= 0.5 ? 255 : 0;
    } else if (texture === "dots") {
      const lpi = this.DOTS_PER_INCH[Math.min(9, Math.max(0, dot - 1))];
      this.dots(amounts, w, h, curve, dpi / lpi, angle, out);
    } else {
      this.grain(amounts, w, h, curve, Math.max(1, Math.round((grain * dpi) / 300)), out);
    }
    return out;
  },

  /* Round dots on a grid turned to `angle`, `cell` pixels apart; darker means bigger dots. */
  dots(amounts, w, h, curve, cell, angle, out) {
    const { cos, levels } = this.dotTables();
    const thr = new Float32Array(256);
    for (let v = 0; v < 256; v++) thr[v] = levels[Math.round(curve[v] * 1024)];
    const size = Math.max(2, cell);
    const rad = (angle * Math.PI) / 180;
    const du = Math.cos(rad) / size;
    const dv = -Math.sin(rad) / size;
    const eu = Math.sin(rad) / size;
    const ev = Math.cos(rad) / size;
    for (let y = 0; y < h; y++) {
      let u = 0.5 * du + (y + 0.5) * eu;
      let v = 0.5 * dv + (y + 0.5) * ev;
      for (let x = 0, p = y * w; x < w; x++, p++) {
        const s = cos[((u - Math.floor(u)) * 1024) | 0] + cos[((v - Math.floor(v)) * 1024) | 0];
        out[p] = s > thr[amounts[p]] ? 255 : 0;
        u += du;
        v += dv;
      }
    }
  },

  /*
   * The dot shape (cos + cos: dots in the light tones, a checkerboard at half, holes in the darks)
   * and, for each of 1025 ink amounts, the cut that inks exactly that share of a cell.
   */
  dotTables() {
    if (this.dotCache) return this.dotCache;
    const cos = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) cos[i] = Math.cos((2 * Math.PI * (i + 0.5)) / 1024);
    const S = 256;
    const samples = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) samples[y * S + x] = cos[x * 4 + 2] + cos[y * 4 + 2];
    }
    samples.sort();
    const n = samples.length;
    const levels = new Float32Array(1025);
    for (let c = 0; c <= 1024; c++) {
      const m = Math.round((c / 1024) * n);
      levels[c] = m <= 0 ? 3 : m >= n ? -3 : (samples[n - m - 1] + samples[n - m]) / 2;
    }
    this.dotCache = { cos, levels };
    return this.dotCache;
  },

  /* Error diffusion (Floyd and Steinberg, back and forth), in grains of `size` pixels. */
  grain(amounts, w, h, curve, size, out) {
    if (size <= 1) {
      const val = new Float32Array(w * h);
      for (let i = 0; i < val.length; i++) val[i] = curve[amounts[i]];
      const bits = this.diffuse(val, w, h);
      for (let i = 0; i < bits.length; i++) out[i] = bits[i] ? 255 : 0;
      return;
    }
    const gw = Math.ceil(w / size);
    const gh = Math.ceil(h / size);
    const col = new Int32Array(w);
    for (let x = 0; x < w; x++) col[x] = (x / size) | 0;
    const val = new Float32Array(gw * gh);
    const cnt = new Float32Array(gw * gh);
    for (let y = 0; y < h; y++) {
      const row = ((y / size) | 0) * gw;
      for (let x = 0, p = y * w; x < w; x++, p++) {
        val[row + col[x]] += curve[amounts[p]];
        cnt[row + col[x]] += 1;
      }
    }
    for (let i = 0; i < val.length; i++) val[i] /= cnt[i];
    const bits = this.diffuse(val, gw, gh);
    for (let y = 0; y < h; y++) {
      const row = ((y / size) | 0) * gw;
      for (let x = 0, p = y * w; x < w; x++, p++) out[p] = bits[row + col[x]] ? 255 : 0;
    }
  },

  diffuse(val, w, h) {
    const out = new Uint8Array(w * h);
    let cur = new Float32Array(w + 2);
    let next = new Float32Array(w + 2);
    for (let y = 0; y < h; y++) {
      const ltr = (y & 1) === 0;
      const dir = ltr ? 1 : -1;
      for (let i = 0; i < w; i++) {
        const x = ltr ? i : w - 1 - i;
        const p = y * w + x;
        const src = val[p];
        if (src <= 0) continue; // bare paper stays bare (its share of the error is dropped)
        if (src >= 1) {         // and full ink stays full
          out[p] = 1;
          continue;
        }
        const v = src + cur[x + 1];
        const o = v >= 0.5 ? 1 : 0;
        out[p] = o;
        const e = v - o;
        cur[x + 1 + dir] += e * 0.4375;
        next[x + 1 - dir] += e * 0.1875;
        next[x + 1] += e * 0.3125;
        next[x + 1 + dir] += e * 0.0625;
      }
      const t = cur;
      cur = next;
      next = t;
      next.fill(0);
    }
    return out;
  },

  /*
   * The inks printed on top of each other on the paper, into RGBA pixels (out).
   * covers: coverage arrays; inks and paper: colors in linear light.
   */
  simulate(covers, inks, paper, out) {
    StudioRisoInks.setup();
    const enc = StudioRisoInks.fromLinear;
    const K = covers.length;
    const T = inks.map((c) => [0, 1, 2].map((ch) => {
      const t = new Float32Array(256);
      for (let v = 0; v < 256; v++) t[v] = 1 - (v / 255) * (1 - c[ch]);
      return t;
    }));
    const n = out.length / 4;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      let r = paper[0];
      let g = paper[1];
      let b = paper[2];
      for (let k = 0; k < K; k++) {
        const v = covers[k][p];
        if (v) {
          const t = T[k];
          r *= t[0][v];
          g *= t[1][v];
          b *= t[2][v];
        }
      }
      out[i] = enc[(r * 4096 + 0.5) | 0];
      out[i + 1] = enc[(g * 4096 + 0.5) | 0];
      out[i + 2] = enc[(b * 4096 + 0.5) | 0];
      out[i + 3] = 255;
    }
  },
};

/*
 * Grey PNG files (one byte per pixel) that carry their print resolution, so they open at the right
 * size. Built by hand because a canvas can't write grey PNGs or the resolution, and a whole page at
 * 300 dpi is too big for a canvas on some phones. Could move to studio-core.js if another tool needs it.
 */
const StudioRisoPNG = {
  async gray(pixels, w, h, dpi = 300) {
    if (typeof CompressionStream === "undefined") return this.viaCanvas(pixels, w, h);
    const raw = new Uint8Array((w + 1) * h);
    for (let y = 0; y < h; y++) raw.set(pixels.subarray(y * w, y * w + w), y * (w + 1) + 1); // filter byte 0
    const zipped = new Uint8Array(await (await StudioPDF.deflate(raw)).arrayBuffer());
    const head = new Uint8Array(13);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, w);
    hv.setUint32(4, h);
    head[8] = 8; // bits per pixel
    head[9] = 0; // grey
    const ppm = Math.round(dpi / 0.0254);
    const phys = new Uint8Array(9);
    const pv = new DataView(phys.buffer);
    pv.setUint32(0, ppm);
    pv.setUint32(4, ppm);
    phys[8] = 1; // per metre
    return new Blob([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      ...this.chunk("IHDR", head),
      ...this.chunk("pHYs", phys),
      ...this.chunk("IDAT", zipped),
      ...this.chunk("IEND", new Uint8Array(0)),
    ], { type: "image/png" });
  },

  chunk(type, data) {
    const head = new Uint8Array(8);
    new DataView(head.buffer).setUint32(0, data.length);
    for (let i = 0; i < 4; i++) head[4 + i] = type.charCodeAt(i);
    const body = new Uint8Array(4 + data.length);
    body.set(head.subarray(4), 0);
    body.set(data, 4);
    const crc = new Uint8Array(4);
    new DataView(crc.buffer).setUint32(0, StudioZip.crc32(body));
    return [head, data, crc];
  },

  /* Older browsers: an ordinary PNG from a canvas (no resolution inside). */
  async viaCanvas(pixels, w, h) {
    if (w * h > StudioCanvas.MAX_PIXELS) throw new Error("This browser can't make files this big. Try a smaller paper size.");
    const c = StudioCanvas.make(w, h);
    const ctx = StudioCanvas.context(c);
    const img = ctx.createImageData(w, h);
    for (let p = 0, i = 0; p < pixels.length; p++, i += 4) {
      img.data[i] = pixels[p];
      img.data[i + 1] = pixels[p];
      img.data[i + 2] = pixels[p];
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return StudioCanvas.toBlob(c, "image/png");
  },
};
