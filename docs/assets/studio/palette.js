/*
 * Palette Pull (divyaduraisamy.org/studio/palette/): a photo's main colors, their contrast, and
 * ways to take them with you. Plain JavaScript, no libraries, on top of studio-core.js.
 * The photo never leaves the browser.
 *
 *   StudioPalette          the tool: photo, swatches, eyedropper, contrast grid, exports
 *   StudioPaletteColor     color math: sRGB, CIELAB, hex, WCAG contrast, sorting
 *   StudioPaletteCluster   k-means in CIELAB with a k-means++ start from a fixed seed
 *   StudioPaletteASE       writes Adobe swatch exchange (.ase) files
 *
 * Hooks: #t-palette and the t-palette-* ids in palette.html.
 */
const StudioPalette = {
  SAMPLE_SIDE: 200,    // the photo is read at this size to find its colors (about 30,000 pixels)
  PHOTO_SIDE: 1600,    // the copy kept for the eyedropper and the swatch card
  MAX_ADDED: 6,        // colors you can add yourself, on top of the ones found
  SEED: 20250,         // the same seed every time: the same photo gives the same palette
  REFS: [
    { id: "black", label: "Black", rgb: [0, 0, 0], hex: "#000000" },
    { id: "cream", label: "Cream", rgb: [242, 234, 211], hex: "#F2EAD3" },
    { id: "white", label: "White", rgb: [255, 255, 255], hex: "#FFFFFF" },
  ],
  CARDS: {
    cream: { bg: "#f2ead3", fg: "#000000", rgb: [242, 234, 211] },
    white: { bg: "#ffffff", fg: "#000000", rgb: [255, 255, 255] },
    black: { bg: "#000000", fg: "#f2ead3", rgb: [0, 0, 0] },
  },
  MARKS: { all: "All text", large: "Large text", low: "Too low" },

  root: null,
  el: null,
  photo: null,         // canvas, up to PHOTO_SIDE
  name: "photo",
  sample: null,        // { lab: Float32Array, n }: the photo's pixels in CIELAB
  auto: [],            // colors found in the photo
  added: [],           // colors added from the photo or the color picker
  removed: new Set(),  // ids of found colors taken out
  colors: [],          // the palette as shown: [{ id, rgb, lab, hex, added, share }]
  nextAdded: 1,
  marker: { x: 0.5, y: 0.5, show: false },
  pair: null,          // the pair in the contrast sample: { fg: color id, bg: color id }
  queued: false,

  init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced) return;
    root.dataset.enhanced = "true";
    this.root = root;
    const get = (name) => document.getElementById(`t-palette-${name}`);
    this.el = {
      drop: get("drop"), file: get("file"), count: get("count"), countOut: get("count-out"),
      addColor: get("add-color"), add: get("add"),
      copyCss: get("copy-css"), copyJson: get("copy-json"), copyHex: get("copy-hex"),
      title: get("title"), font: get("font"), downloadCard: get("download-card"), downloadAse: get("download-ase"),
      status: get("status"), frame: get("frame"), empty: get("empty"),
      photoWrap: get("photo"), canvas: get("canvas"), loupe: get("loupe"), photoHint: get("photo-hint"),
      swatchesSection: get("swatches-section"), swatches: get("swatches"),
      contrastSection: get("contrast-section"), sampleView: get("sample-view"), sampleAbout: get("sample-about"),
      table: get("table"),
    };
    // Neat Handwriting first: its numbers and letters (8, B, D, 0) read more clearly in hex codes.
    StudioFonts.fillSelect(this.el.font, { selected: "Neat Handwriting" });
    this.bindEvents();
    this.sync();
  },

  bindEvents() {
    const e = this.el;
    StudioFiles.dropZone(e.drop, { onFiles: (files) => this.loadFile(files[0]), multiple: false });
    StudioSamples.attach(e.drop, { onFiles: (files) => this.loadFile(files[0]) });
    StudioUI.range(e.count, e.countOut);
    e.count.addEventListener("input", () => this.schedule());
    this.root.querySelectorAll('input[name="t-palette-sort"]').forEach((r) => r.addEventListener("change", () => this.update()));
    e.add.addEventListener("click", () => this.addColor(StudioPaletteColor.parseHex(e.addColor.value)));
    e.copyCss.addEventListener("click", () => this.copy(this.cssText(), e.copyCss, "CSS variables copied."));
    e.copyJson.addEventListener("click", () => this.copy(this.tokensText(), e.copyJson, "Design tokens copied."));
    e.copyHex.addEventListener("click", () => this.copy(this.colors.map((c) => c.hex).join(", "), e.copyHex, "Hex list copied."));
    e.downloadCard.addEventListener("click", () => this.downloadCard());
    e.downloadAse.addEventListener("click", () => this.downloadAse());
    e.swatches.addEventListener("click", (ev) => this.swatchClick(ev));
    e.table.addEventListener("click", (ev) => {
      const cell = ev.target.closest(".t-palette-cell");
      if (cell) this.choosePair(cell, true);
    });
    e.table.addEventListener("keydown", (ev) => this.tableKeys(ev));
    // The eyedropper: pointer, touch and keyboard.
    e.canvas.addEventListener("pointermove", (ev) => this.hover(ev));
    e.canvas.addEventListener("pointerleave", () => { e.loupe.hidden = true; });
    e.canvas.addEventListener("click", (ev) => this.pickAt(ev));
    e.canvas.addEventListener("keydown", (ev) => this.markerKeys(ev));
    e.canvas.addEventListener("focus", () => {
      if (!e.canvas.matches(":focus-visible")) return;
      this.marker.show = true;
      this.drawPhoto();
      this.showLoupe(this.marker.x, this.marker.y);
    });
    e.canvas.addEventListener("blur", () => {
      this.marker.show = false;
      e.loupe.hidden = true;
      this.drawPhoto();
    });
    if ("ResizeObserver" in window) {
      let width = 0;
      new ResizeObserver(() => {
        const w = Math.round(e.frame.clientWidth);
        if (w !== width) {
          width = w;
          this.drawPhoto();
        }
      }).observe(e.frame);
    } else {
      window.addEventListener("resize", StudioUI.debounce(() => this.drawPhoto(), 150));
    }
  },

  say(text, kind = "") {
    StudioUI.say(this.el.status, text, kind);
  },

  /* Find the colors again soon (the slider sends many changes while it's dragged). */
  schedule() {
    if (this.queued) return;
    this.queued = true;
    const run = () => {
      if (!this.queued) return;
      this.queued = false;
      if (!this.sample) return;
      this.findColors();
      this.update();
    };
    requestAnimationFrame(run);
    setTimeout(run, 120);
  },

  /* Buttons and sections that need a photo or a palette. */
  sync() {
    const e = this.el;
    const has = !!this.photo;
    const any = this.colors.length > 0;
    e.empty.hidden = has;
    e.photoWrap.hidden = !has;
    e.photoHint.hidden = !has;
    e.swatchesSection.hidden = !has;
    e.contrastSection.hidden = !any;
    e.add.disabled = !has;
    [e.copyCss, e.copyJson, e.copyHex, e.downloadCard, e.downloadAse].forEach((b) => {
      if (!b.hasAttribute("aria-busy")) b.disabled = !any;
    });
  },

  /* ---------- The photo ---------- */

  async loadFile(file) {
    if (!file) return;
    this.say("Opening your photo…");
    try {
      const pic = await StudioFiles.loadImage(file);
      const photo = StudioCanvas.fromImage(pic, this.PHOTO_SIDE);
      if (pic.image && typeof pic.image.close === "function") pic.image.close();
      const sample = this.readSample(photo);
      if (!sample.n) throw new Error("That picture is completely clear, with no colors to find. Try another photo.");
      this.photo = photo;
      this.sample = sample;
      this.name = pic.name;
      this.added = [];
      this.removed = new Set();
      this.pair = null;
      this.marker = { x: 0.5, y: 0.5, show: false };
      const found = this.findColors();
      this.sync();
      this.drawPhoto();
      this.update();
      const asked = Number(this.el.count.value);
      this.say(found < asked
        ? `This photo has ${found} clearly different colors, so the palette has ${found}.`
        : `Found ${found} colors in your photo.`, "done");
    } catch (err) {
      this.say(err.message || "Couldn't open that picture.", "error");
    }
  },

  /* The photo's pixels (see-through ones skipped) in CIELAB, from a small copy. */
  readSample(canvas) {
    const small = StudioCanvas.fromImage(canvas, this.SAMPLE_SIDE);
    const { data } = StudioCanvas.pixels(small);
    const lab = new Float32Array((data.length / 4) * 3);
    const cache = new Map();
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
      let v = cache.get(key);
      if (!v) {
        v = StudioPaletteColor.toLab([data[i], data[i + 1], data[i + 2]]);
        cache.set(key, v);
      }
      lab[n * 3] = v[0];
      lab[n * 3 + 1] = v[1];
      lab[n * 3 + 2] = v[2];
      n += 1;
    }
    return { lab, n };
  },

  /* Run k-means for the chosen number of colors; returns how many clearly different ones it found. */
  findColors() {
    const k = Number(this.el.count.value);
    const found = StudioPaletteCluster.merge(StudioPaletteCluster.kmeans(this.sample.lab, this.sample.n, k, this.SEED), 2.5);
    this.auto = found.map((c, i) => this.makeColor(StudioPaletteColor.fromLab(c.lab), `a${i}`, false));
    this.removed = new Set();
    return this.auto.length;
  },

  makeColor(rgb, id, added) {
    return { id, rgb, lab: StudioPaletteColor.toLab(rgb), hex: StudioPaletteColor.hex(rgb), added, share: 0 };
  },

  /* Draw the photo to fit the preview, with the keyboard marker when it's in use. */
  drawPhoto() {
    const e = this.el;
    const p = this.photo;
    if (!p || e.photoWrap.hidden) return;
    const style = getComputedStyle(e.frame);
    const innerW = Math.max(160, e.frame.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const maxH = Math.max(220, Math.min(560, window.innerHeight * 0.6));
    const scale = Math.min(innerW / p.width, maxH / p.height, 2);
    const cssW = Math.max(1, Math.round(p.width * scale));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const c = e.canvas;
    c.width = Math.round(cssW * dpr);
    c.height = Math.max(1, Math.round(p.height * scale * dpr));
    c.style.width = `${cssW}px`;
    const ctx = StudioCanvas.context(c);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(p, 0, 0, c.width, c.height);
    if (this.marker.show) {
      const x = this.marker.x * c.width;
      const y = this.marker.y * c.height;
      ctx.save();
      ctx.lineWidth = 4 * dpr;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.95)";
      ctx.beginPath();
      ctx.arc(x, y, 11 * dpr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = "#000000";
      ctx.stroke();
      ctx.restore();
    }
  },

  /* Where a pointer is on the photo, as shares of its width and height. */
  pointAt(ev) {
    const r = this.el.canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (ev.clientX - r.left) / Math.max(1, r.width))),
      y: Math.min(1, Math.max(0, (ev.clientY - r.top) / Math.max(1, r.height))),
    };
  },

  /* The average color of a small spot of the photo (null if it's see-through). */
  colorAt(x, y) {
    const p = this.photo;
    if (!p) return null;
    const cx = Math.min(p.width - 1, Math.max(0, Math.floor(x * p.width)));
    const cy = Math.min(p.height - 1, Math.max(0, Math.floor(y * p.height)));
    const x0 = Math.max(0, cx - 1);
    const y0 = Math.max(0, cy - 1);
    const w = Math.min(p.width, cx + 2) - x0;
    const h = Math.min(p.height, cy + 2) - y0;
    const d = StudioCanvas.context(p, true).getImageData(x0, y0, w, h).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
      n += 1;
    }
    return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : null;
  },

  hover(ev) {
    if (ev.pointerType === "touch" || !this.photo) return;
    const { x, y } = this.pointAt(ev);
    this.showLoupe(x, y);
  },

  /* A small label beside the pointer (or the marker) with the color under it. */
  showLoupe(x, y) {
    const e = this.el;
    const rgb = this.colorAt(x, y);
    if (!rgb) {
      e.loupe.hidden = true;
      return;
    }
    const hex = StudioPaletteColor.hex(rgb);
    e.loupe.querySelector(".t-palette-loupe__chip").style.background = hex;
    e.loupe.querySelector(".t-palette-loupe__hex").textContent = hex;
    e.loupe.hidden = false;
    const w = e.canvas.clientWidth;
    const h = e.canvas.clientHeight;
    const lw = e.loupe.offsetWidth;
    const lh = e.loupe.offsetHeight;
    let left = x * w + 16;
    let top = y * h + 16;
    if (left + lw > w) left = x * w - lw - 16;
    if (top + lh > h) top = y * h - lh - 16;
    e.loupe.style.left = `${Math.round(Math.max(0, left))}px`;
    e.loupe.style.top = `${Math.round(Math.max(0, top))}px`;
  },

  pickAt(ev) {
    if (!this.photo) return;
    const { x, y } = this.pointAt(ev);
    this.addColor(this.colorAt(x, y));
  },

  markerKeys(ev) {
    const m = this.marker;
    const step = ev.shiftKey ? 0.05 : 0.01;
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      this.addColor(this.colorAt(m.x, m.y));
      return;
    }
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (!move) return;
    ev.preventDefault();
    m.x = Math.min(1, Math.max(0, m.x + move[0]));
    m.y = Math.min(1, Math.max(0, m.y + move[1]));
    m.show = true;
    this.drawPhoto();
    this.showLoupe(m.x, m.y);
  },

  /* ---------- The palette ---------- */

  addColor(rgb) {
    if (!this.photo) {
      this.say("Add a photo first.", "error");
      return;
    }
    if (!rgb) {
      this.say("There's no color at that spot. Try another one.", "error");
      return;
    }
    const lab = StudioPaletteColor.toLab(rgb);
    const same = this.colors.findIndex((c) => StudioPaletteColor.deltaE(c.lab, lab) < 2.3);
    if (same >= 0) {
      this.say(`That color is already in the palette: color ${same + 1}.`);
      return;
    }
    if (this.added.length >= this.MAX_ADDED) {
      this.say(`You can add up to ${this.MAX_ADDED} colors of your own. Remove one to add another.`, "error");
      return;
    }
    const color = this.makeColor(rgb, `p${this.nextAdded++}`, true);
    this.added.push(color);
    this.update();
    this.say(`Added ${color.hex} as color ${this.colors.indexOf(color) + 1}.`, "done");
  },

  /* Rebuild the palette: found colors (minus removed ones) plus added ones, shares, order. */
  update() {
    if (!this.sample) return;
    const list = this.auto.filter((c) => !this.removed.has(c.id)).concat(this.added);
    this.shares(list);
    const sort = (this.root.querySelector('input[name="t-palette-sort"]:checked') || {}).value || "share";
    this.colors = StudioPaletteColor.sort(list, sort);
    if (!this.pair || !this.byId(this.pair.fg) || !this.byId(this.pair.bg)) this.pair = this.defaultPair();
    this.renderSwatches();
    this.renderContrast();
    this.sync();
  },

  /* How much of the photo is closest to each color (adds up to 1 over the palette). */
  shares(list) {
    const { lab, n } = this.sample;
    const counts = new Float64Array(list.length);
    if (list.length) {
      for (let i = 0; i < n; i++) {
        const L = lab[3 * i];
        const A = lab[3 * i + 1];
        const B = lab[3 * i + 2];
        let best = 0;
        let bestD = Infinity;
        for (let j = 0; j < list.length; j++) {
          const c = list[j].lab;
          const d = (L - c[0]) * (L - c[0]) + (A - c[1]) * (A - c[1]) + (B - c[2]) * (B - c[2]);
          if (d < bestD) {
            bestD = d;
            best = j;
          }
        }
        counts[best] += 1;
      }
    }
    list.forEach((c, j) => { c.share = n ? counts[j] / n : 0; });
  },

  byId(id) {
    return this.REFS.find((r) => r.id === id) || this.colors.find((c) => c.id === id) || null;
  },

  /* The first color on whichever of black, cream and white reads best. */
  defaultPair() {
    const fg = this.colors[0];
    if (!fg) return null;
    let bg = this.REFS[0];
    this.REFS.forEach((r) => {
      if (StudioPaletteColor.contrast(fg.rgb, r.rgb) > StudioPaletteColor.contrast(fg.rgb, bg.rgb)) bg = r;
    });
    return { fg: fg.id, bg: bg.id };
  },

  shareText(share) {
    if (share > 0 && share < 0.005) return "under 1%";
    return `${Math.round(share * 100)}%`;
  },

  renderSwatches() {
    const esc = StudioUI.escape;
    this.el.swatches.innerHTML = this.colors.map((c, i) => {
      const num = i + 1;
      const ink = StudioPaletteColor.contrast(c.rgb, [0, 0, 0]) >= StudioPaletteColor.contrast(c.rgb, [255, 255, 255]) ? "#000000" : "#ffffff";
      const share = this.shareText(c.share);
      const label = `Copy ${c.hex}. Color ${num}, ${share} of the photo${c.added ? ", added by you" : ""}.`;
      return `<li class="t-palette-swatch">`
        + `<button type="button" class="t-palette-swatch__copy" data-copy="${esc(c.hex)}" aria-label="${esc(label)}">`
        + `<span class="t-palette-swatch__color" style="background:${esc(c.hex)};color:${ink}"><span class="t-palette-swatch__num" aria-hidden="true">${num}</span></span>`
        + `<span class="t-palette-swatch__info" aria-hidden="true"><span class="t-palette-swatch__hex">${esc(c.hex)}</span>`
        + `<span>RGB ${c.rgb.join(", ")}</span><span>${share} of the photo${c.added ? " · added" : ""}</span></span></button>`
        + `<button type="button" class="t-btn t-btn--small t-btn--quiet" data-remove="${esc(c.id)}" aria-label="Remove color ${num}, ${esc(c.hex)}">Remove</button>`
        + `</li>`;
    }).join("");
  },

  async swatchClick(ev) {
    const copyBtn = ev.target.closest("[data-copy]");
    if (copyBtn) {
      await StudioUI.copy(copyBtn.dataset.copy, null);
      copyBtn.classList.add("is-copied");
      setTimeout(() => copyBtn.classList.remove("is-copied"), 1400);
      this.say(`Copied ${copyBtn.dataset.copy}.`, "done");
      return;
    }
    const removeBtn = ev.target.closest("[data-remove]");
    if (!removeBtn) return;
    const id = removeBtn.dataset.remove;
    const index = this.colors.findIndex((c) => c.id === id);
    const gone = this.colors[index];
    if (id.startsWith("p")) this.added = this.added.filter((c) => c.id !== id);
    else this.removed.add(id);
    this.update();
    const buttons = this.el.swatches.querySelectorAll("[data-remove]");
    const next = buttons[Math.min(index, buttons.length - 1)];
    (next || this.el.count).focus();
    this.say(this.colors.length
      ? `Removed ${gone ? gone.hex : "that color"}.`
      : "Your palette is empty. Click the photo to add colors, or change the number of colors to find them again.");
  },

  /* ---------- Contrast ---------- */

  level(ratio) {
    return ratio >= 4.5 ? "all" : ratio >= 3 ? "large" : "low";
  },

  /* WCAG ratios are never rounded up: 4.49 shows as 4.49 and doesn't pass 4.5. */
  ratioText(ratio) {
    return ratio >= 10 ? (Math.floor(ratio * 10) / 10).toFixed(1) : (Math.floor(ratio * 100) / 100).toFixed(2);
  },

  colorName(c) {
    const ref = this.REFS.find((r) => r.id === c.id);
    if (ref) return ref.label.toLowerCase();
    return `color ${this.colors.indexOf(c) + 1}`;
  },

  pairName(fg, bg) {
    const name = this.colorName(fg);
    return `${name.charAt(0).toUpperCase()}${name.slice(1)} on ${this.colorName(bg)}`;
  },

  renderContrast() {
    const esc = StudioUI.escape;
    const cols = this.REFS.map((r) => ({ ...r, head: r.label })).concat(this.colors.map((c, i) => ({ ...c, head: String(i + 1) })));
    let html = '<caption class="t-visually-hidden">Contrast of each palette color as text (rows) on each background (columns)</caption>';
    html += `<thead><tr><th scope="col">Text</th>${cols.map((c) => `<th scope="col"><span class="t-swatch" style="background:${esc(c.hex)}"></span> ${esc(c.head)}</th>`).join("")}</tr></thead><tbody>`;
    let tabbable = false;
    this.colors.forEach((fg, r) => {
      html += `<tr><th scope="row"><span class="t-swatch" style="background:${esc(fg.hex)}"></span> ${r + 1}</th>`;
      cols.forEach((bg, k) => {
        if (bg.id === fg.id) {
          html += '<td><span class="t-palette-same">same</span></td>';
          return;
        }
        const ratio = StudioPaletteColor.contrast(fg.rgb, bg.rgb);
        const level = this.level(ratio);
        const chosen = !!this.pair && this.pair.fg === fg.id && this.pair.bg === bg.id;
        if (chosen) tabbable = true;
        const label = `${this.pairName(fg, bg)}: ${this.ratioText(ratio)} to 1, ${this.MARKS[level].toLowerCase()}`;
        html += `<td><button type="button" class="t-palette-cell" data-fg="${esc(fg.id)}" data-bg="${esc(bg.id)}" data-row="${r}" data-col="${k}"`
          + ` tabindex="${chosen ? 0 : -1}" aria-pressed="${chosen}" aria-label="${esc(label)}">`
          + `<span class="t-palette-chip" style="background:${esc(bg.hex)};color:${esc(fg.hex)}" aria-hidden="true">Aa</span>`
          + `<span class="t-palette-ratio" aria-hidden="true">${this.ratioText(ratio)}</span>`
          + `<span class="t-palette-mark t-palette-mark--${level}" aria-hidden="true">${this.MARKS[level]}</span></button></td>`;
      });
      html += "</tr>";
    });
    this.el.table.innerHTML = `${html}</tbody>`;
    if (!tabbable) {
      const first = this.el.table.querySelector(".t-palette-cell");
      if (first) first.tabIndex = 0;
    }
    this.showPair();
  },

  /* Pick a square: it becomes the one in the sample (and the one Tab comes back to). */
  choosePair(cell, focus) {
    this.el.table.querySelectorAll(".t-palette-cell").forEach((b) => {
      b.tabIndex = -1;
      b.setAttribute("aria-pressed", "false");
    });
    cell.tabIndex = 0;
    cell.setAttribute("aria-pressed", "true");
    if (focus) cell.focus();
    this.pair = { fg: cell.dataset.fg, bg: cell.dataset.bg };
    this.showPair();
  },

  /* Arrow keys move around the grid; Home and End go to the ends of a row. */
  tableKeys(ev) {
    const cell = ev.target.closest(".t-palette-cell");
    if (!cell) return;
    const rows = this.colors.length;
    const cols = this.REFS.length + this.colors.length;
    let r = Number(cell.dataset.row);
    let c = Number(cell.dataset.col);
    const at = (row, col) => this.el.table.querySelector(`.t-palette-cell[data-row="${row}"][data-col="${col}"]`);
    let target = null;
    const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[ev.key];
    if (move) {
      for (;;) {
        r += move[0];
        c += move[1];
        if (r < 0 || r >= rows || c < 0 || c >= cols) break;
        target = at(r, c);
        if (target) break;
      }
    } else if (ev.key === "Home" || ev.key === "End") {
      const inRow = this.el.table.querySelectorAll(`.t-palette-cell[data-row="${r}"]`);
      target = ev.key === "Home" ? inRow[0] : inRow[inRow.length - 1];
    } else {
      return;
    }
    ev.preventDefault();
    if (target) this.choosePair(target, true);
  },

  /* The chosen pair as sample text, with its ratio in words. */
  showPair() {
    const e = this.el;
    const fg = this.pair && this.byId(this.pair.fg);
    const bg = this.pair && this.byId(this.pair.bg);
    if (!fg || !bg) return;
    e.sampleView.style.background = bg.hex;
    e.sampleView.style.color = fg.hex;
    const ratio = StudioPaletteColor.contrast(fg.rgb, bg.rgb);
    const words = {
      all: "Easy to read at any size.",
      large: "Only for large text, like headings.",
      low: "Too low for text. Use this pair for shapes, not words.",
    }[this.level(ratio)];
    e.sampleAbout.textContent = `${this.pairName(fg, bg)}: ${this.ratioText(ratio)} to 1. ${words}`;
  },

  /* ---------- Copy and download ---------- */

  async copy(text, button, done) {
    if (!this.colors.length) return;
    await StudioUI.copy(text, button);
    this.say(done, "done");
  },

  cssText() {
    return `:root {\n${this.colors.map((c, i) => `  --palette-${i + 1}: ${c.hex.toLowerCase()};`).join("\n")}\n}\n`;
  },

  /* Design tokens in the W3C Design Tokens format ($type and $value). */
  tokensText() {
    const tokens = {};
    this.colors.forEach((c, i) => {
      tokens[`palette-${i + 1}`] = { $type: "color", $value: c.hex.toLowerCase(), $description: `${this.shareText(c.share)} of the photo` };
    });
    return `${JSON.stringify({ palette: tokens }, null, 2)}\n`;
  },

  async downloadAse() {
    if (!this.colors.length) return;
    const group = `${this.name.replace(/-/g, " ")} palette`;
    const blob = StudioPaletteASE.build(this.colors.map((c) => ({ name: c.hex, rgb: c.rgb })), group);
    StudioDownload.save(blob, `${this.name}-palette.ase`);
    this.say("Your Adobe swatch file is ready.", "done");
  },

  async downloadCard() {
    const e = this.el;
    if (!this.colors.length) return;
    await StudioUI.busy(e.downloadCard, e.status, async () => {
      const card = await this.cardCanvas();
      StudioDownload.save(await StudioCanvas.toBlob(card, "image/png"), `${this.name}-palette-card.png`);
      this.say("Your swatch card is ready.", "done");
    }, "Making your card…");
  },

  /* The swatch card: the photo, then a labeled swatch for each color, in the chosen font. */
  async cardCanvas() {
    const e = this.el;
    const family = e.font.value || "Rubik";
    const title = e.title.value.trim();
    await StudioFonts.ready(family, `${title} #0123456789ABCDEF RGB, % of the photo`);
    const choice = (this.root.querySelector('input[name="t-palette-card"]:checked') || {}).value || "cream";
    const theme = this.CARDS[choice] || this.CARDS.cream;
    const colors = this.colors;
    const W = 1600;
    const pad = 96;
    const inner = W - pad * 2;
    const p = this.photo;
    const scale = Math.min(inner / p.width, 1000 / p.height);
    const pw = Math.round(p.width * scale);
    const ph = Math.round(p.height * scale);
    const n = colors.length;
    const cols = n <= 5 ? n : Math.ceil(n / Math.ceil(n / 5));
    const rows = Math.ceil(n / cols);
    const gap = 32;
    const sw = (inner - gap * (cols - 1)) / cols;
    const block = Math.round(Math.min(240, sw * 0.72));
    const hexSize = Math.round(Math.min(54, sw / 5.4));
    const small = Math.round(hexSize * 0.62);
    const labelH = Math.round(hexSize * 1.45 + small * 2.7);
    const titleSize = 84;
    const titleH = title ? Math.round(titleSize * 1.55) : 0;
    const H = Math.round(pad + titleH + ph + 72 + rows * (block + labelH) + (rows - 1) * gap + pad * 0.7);
    const c = StudioCanvas.make(W, H);
    const ctx = StudioCanvas.context(c);
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    let y = pad;
    if (title) {
      let size = titleSize;
      ctx.font = StudioFonts.css(family, size);
      while (ctx.measureText(title).width > inner && size > 30) {
        size -= 4;
        ctx.font = StudioFonts.css(family, size);
      }
      ctx.fillStyle = theme.fg;
      ctx.fillText(title, pad, y + size);
      y += titleH;
    }
    ctx.save();
    this.roundRect(ctx, pad + (inner - pw) / 2, y, pw, ph, 20);
    ctx.clip();
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(p, pad + (inner - pw) / 2, y, pw, ph);
    ctx.restore();
    y += ph + 72;
    colors.forEach((col, i) => {
      const r = Math.floor(i / cols);
      const k = i % cols;
      const x = pad + k * (sw + gap);
      const top = y + r * (block + labelH + gap);
      ctx.fillStyle = col.hex;
      this.roundRect(ctx, x, top, sw, block, 18);
      ctx.fill();
      if (StudioPaletteColor.contrast(col.rgb, theme.rgb) < 1.3) {
        ctx.strokeStyle = choice === "black" ? "rgba(242, 234, 211, 0.45)" : "rgba(0, 0, 0, 0.3)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = theme.fg;
      let base = top + block + Math.round(hexSize * 1.2);
      ctx.font = StudioFonts.css(family, hexSize);
      ctx.fillText(col.hex, x + 2, base, sw - 4);
      ctx.font = StudioFonts.css(family, small);
      ctx.globalAlpha = 0.8;
      base += Math.round(small * 1.4);
      ctx.fillText(`RGB ${col.rgb.join(", ")}`, x + 2, base, sw - 4);
      base += Math.round(small * 1.3);
      ctx.fillText(`${this.shareText(col.share)} of the photo`, x + 2, base, sw - 4);
      ctx.globalAlpha = 1;
    });
    return c;
  },

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    const q = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + q, y);
    ctx.arcTo(x + w, y, x + w, y + h, q);
    ctx.arcTo(x + w, y + h, x, y + h, q);
    ctx.arcTo(x, y + h, x, y, q);
    ctx.arcTo(x, y, x + w, y, q);
    ctx.closePath();
  },
};

const StudioPaletteColor = {
  /* sRGB (0-255) to linear light (0-1) and back. */
  linear(v) {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  },

  encode(v) {
    const x = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, x)) * 255);
  },

  /* [r, g, b] (0-255) → CIELAB [L, a, b] (D65 white). */
  toLab([r, g, b]) {
    const R = this.linear(r);
    const G = this.linear(g);
    const B = this.linear(b);
    const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
    const Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
    const Z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
    const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
    const fx = f(X);
    const fy = f(Y);
    const fz = f(Z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  },

  /* CIELAB → [r, g, b] (colors outside sRGB are clipped to the nearest edge). */
  fromLab([L, A, B]) {
    const k = 24389 / 27;
    const e = 216 / 24389;
    const fy = (L + 16) / 116;
    const fx = fy + A / 500;
    const fz = fy - B / 200;
    const inv = (t) => (t * t * t > e ? t * t * t : (116 * t - 16) / k);
    const X = inv(fx) * 0.95047;
    const Y = L > k * e ? fy * fy * fy : L / k;
    const Z = inv(fz) * 1.08883;
    return [
      this.encode(3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z),
      this.encode(-0.969266 * X + 1.8760108 * Y + 0.041556 * Z),
      this.encode(0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z),
    ];
  },

  hex(rgb) {
    return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  },

  parseHex(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return null;
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  },

  /* WCAG relative luminance and contrast ratio (1 to 21). */
  luminance([r, g, b]) {
    return 0.2126 * this.linear(r) + 0.7152 * this.linear(g) + 0.0722 * this.linear(b);
  },

  contrast(a, b) {
    const la = this.luminance(a);
    const lb = this.luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  },

  /* How different two CIELAB colors look (ΔE 1976: about 2.3 is just noticeable). */
  deltaE(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  },

  /* A copy of the palette in order: "share" (most first), "light" (dark to light) or "hue". */
  sort(list, how) {
    const out = list.slice();
    if (how === "light") return out.sort((p, q) => p.lab[0] - q.lab[0]);
    if (how === "hue") {
      // Grays (little color) go last, light to dark; colors run red, yellow, green, blue, purple.
      const chroma = (c) => Math.hypot(c.lab[1], c.lab[2]);
      const hue = (c) => ((Math.atan2(c.lab[2], c.lab[1]) * 180) / Math.PI - 15 + 720) % 360;
      return out.sort((p, q) => {
        const gp = chroma(p) < 10;
        const gq = chroma(q) < 10;
        if (gp !== gq) return gp ? 1 : -1;
        if (gp) return q.lab[0] - p.lab[0];
        return hue(p) - hue(q);
      });
    }
    return out.sort((p, q) => q.share - p.share);
  },
};

const StudioPaletteCluster = {
  /*
   * k-means in CIELAB. lab holds n colors (L, a, b, L, a, b, ...). Starts with k-means++ from a
   * fixed seed, so the same pixels always give the same colors. Returns [{ lab, count }], biggest
   * first; fewer than k if the photo has fewer different colors.
   */
  kmeans(lab, n, k, seed = 1) {
    const rand = this.random(seed);
    k = Math.max(1, Math.min(k, n));
    const C = new Float64Array(k * 3);
    const set = (j, i) => {
      C[3 * j] = lab[3 * i];
      C[3 * j + 1] = lab[3 * i + 1];
      C[3 * j + 2] = lab[3 * i + 2];
    };
    const dist = (i, j) => {
      const a = lab[3 * i] - C[3 * j];
      const b = lab[3 * i + 1] - C[3 * j + 1];
      const c = lab[3 * i + 2] - C[3 * j + 2];
      return a * a + b * b + c * c;
    };
    // k-means++: each new center is picked with odds by its squared distance to the nearest one.
    set(0, Math.floor(rand() * n));
    const near = new Float64Array(n).fill(Infinity);
    let found = 1;
    for (let j = 1; j < k; j++) {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const d = dist(i, j - 1);
        if (d < near[i]) near[i] = d;
        sum += near[i];
      }
      if (sum <= 1e-9) break;
      let r = rand() * sum;
      let pick = n - 1;
      for (let i = 0; i < n; i++) {
        r -= near[i];
        if (r <= 0) {
          pick = i;
          break;
        }
      }
      set(j, pick);
      found = j + 1;
    }
    k = found;
    const assign = new Int32Array(n).fill(-1);
    const sums = new Float64Array(k * 3);
    const counts = new Float64Array(k);
    const nearest = (i) => {
      let best = 0;
      let bestD = Infinity;
      for (let j = 0; j < k; j++) {
        const d = dist(i, j);
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      return best;
    };
    for (let round = 0; round < 60; round++) {
      let changed = 0;
      sums.fill(0);
      counts.fill(0);
      for (let i = 0; i < n; i++) {
        const j = nearest(i);
        if (assign[i] !== j) {
          assign[i] = j;
          changed += 1;
        }
        sums[3 * j] += lab[3 * i];
        sums[3 * j + 1] += lab[3 * i + 1];
        sums[3 * j + 2] += lab[3 * i + 2];
        counts[j] += 1;
      }
      for (let j = 0; j < k; j++) {
        if (counts[j]) {
          C[3 * j] = sums[3 * j] / counts[j];
          C[3 * j + 1] = sums[3 * j + 1] / counts[j];
          C[3 * j + 2] = sums[3 * j + 2] / counts[j];
        } else {
          // An empty cluster restarts at the pixel farthest from its center.
          let far = 0;
          let farD = -1;
          for (let i = 0; i < n; i++) {
            const d = dist(i, assign[i]);
            if (d > farD) {
              farD = d;
              far = i;
            }
          }
          set(j, far);
          changed += 1;
        }
      }
      if (!changed) break;
    }
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[nearest(i)] += 1;
    const out = [];
    for (let j = 0; j < k; j++) if (counts[j]) out.push({ lab: [C[3 * j], C[3 * j + 1], C[3 * j + 2]], count: counts[j] });
    return out.sort((a, b) => b.count - a.count);
  },

  /* Colors closer than `limit` (ΔE) become one, weighted by their pixels. */
  merge(list, limit = 2.5) {
    const out = list.map((c) => ({ lab: c.lab.slice(), count: c.count }));
    let again = true;
    while (again) {
      again = false;
      for (let i = 0; i < out.length && !again; i++) {
        for (let j = i + 1; j < out.length; j++) {
          if (StudioPaletteColor.deltaE(out[i].lab, out[j].lab) >= limit) continue;
          const a = out[i];
          const b = out[j];
          const t = a.count + b.count;
          a.lab = a.lab.map((v, q) => (v * a.count + b.lab[q] * b.count) / t);
          a.count = t;
          out.splice(j, 1);
          again = true;
          break;
        }
      }
    }
    return out.sort((a, b) => b.count - a.count);
  },

  /* A seeded generator (mulberry32): numbers from 0 to 1, the same ones for the same seed. */
  random(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },
};

const StudioPaletteASE = {
  /*
   * An Adobe Swatch Exchange file: "ASEF", version 1.0, then blocks (all numbers big endian).
   * A group start block (0xC001) with the group's name, one color block (0x0001) per color
   * (name, model "RGB ", three 32 bit floats from 0 to 1, type 2 = normal), a group end (0xC002).
   * Names are UTF-16 with a closing zero. colors: [{ name, rgb: [r, g, b] }].
   */
  build(colors, groupName = "Palette") {
    const name = (text) => {
      // One UTF-16 unit per character; the rare ones that need two (emoji) become "?".
      const units = Array.from(String(text), (ch) => (ch.codePointAt(0) > 0xffff ? 0x3f : ch.codePointAt(0)));
      units.push(0);
      const out = new Uint8Array(2 + units.length * 2);
      const v = new DataView(out.buffer);
      v.setUint16(0, units.length);
      units.forEach((u, i) => v.setUint16(2 + i * 2, u));
      return out;
    };
    const block = (type, body) => {
      const out = new Uint8Array(6 + body.length);
      const v = new DataView(out.buffer);
      v.setUint16(0, type);
      v.setUint32(2, body.length);
      out.set(body, 6);
      return out;
    };
    const blocks = [block(0xc001, name(groupName))];
    for (const c of colors) {
      const label = name(c.name);
      const body = new Uint8Array(label.length + 4 + 12 + 2);
      const v = new DataView(body.buffer);
      body.set(label, 0);
      let at = label.length;
      body.set([0x52, 0x47, 0x42, 0x20], at); // "RGB "
      at += 4;
      c.rgb.forEach((x) => {
        v.setFloat32(at, x / 255);
        at += 4;
      });
      v.setUint16(at, 2);
      blocks.push(block(0x0001, body));
    }
    blocks.push(block(0xc002, new Uint8Array(0)));
    const header = new Uint8Array(12);
    const hv = new DataView(header.buffer);
    header.set([0x41, 0x53, 0x45, 0x46], 0); // "ASEF"
    hv.setUint16(4, 1);
    hv.setUint16(6, 0);
    hv.setUint32(8, blocks.length);
    return new Blob([header, ...blocks], { type: "application/octet-stream" });
  },
};
