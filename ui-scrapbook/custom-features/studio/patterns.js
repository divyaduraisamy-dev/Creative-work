/*
 * Pattern Maker (divyaduraisamy.org/studio/patterns/): repeats drawings into a seamless tile.
 * Plain JavaScript, no libraries, on top of studio-core.js. Pictures never leave the browser.
 *
 *   StudioPatterns         the tool: drawings, settings, the preview and the downloads
 *   StudioPatternsLayout   where each drawing sits in one tile (a 1 × 1 square that wraps around)
 *   StudioPatternsMotif    gets a drawing ready: white background removed, trimmed, recolored
 *   StudioPatternsRandom   seeded random numbers (the same seed always gives the same pattern)
 *   StudioPatternsPNG      marks a PNG file with its print resolution
 *
 * The layout is worked out in tile units (0 to 1), so the preview, the tile and the printed page
 * all come from the same numbers: only the number of pixels changes. The preview uses small copies
 * of the drawings; downloads read the original files again at the size they need.
 *
 * Hooks: #t-patterns and the t-patterns-* ids in patterns.html.
 */
const StudioPatterns = {
  MAX_DRAWINGS: 8,
  WORK_SIDE: 640,   // the preview copy of each drawing: longest side in pixels
  DPI: 300,         // printed pages

  root: null,
  el: null,
  drawings: [],     // { id, file, name, work (canvas), w, h, full, hasAlpha, crop, prep, box, thumb }
  nextId: 1,
  seed: 1,
  across: 4,
  s: null,          // the settings, read from the controls
  queued: false,

  init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced) return;
    root.dataset.enhanced = "true";
    this.root = root;
    const get = (name) => document.getElementById(`t-patterns-${name}`);
    this.el = {
      drop: get("drop"), file: get("file"), list: get("drawings"),
      cleanField: get("clean-field"), clean: get("clean"),
      toleranceField: get("tolerance-field"), tolerance: get("tolerance"), toleranceOut: get("tolerance-out"),
      size: get("size"), sizeOut: get("size-out"), sizeHint: get("size-hint"),
      spacing: get("spacing"), spacingOut: get("spacing-out"),
      rotation: get("rotation"), rotationOut: get("rotation-out"),
      scatterFields: get("scatter-fields"), turn: get("turn"), turnOut: get("turn-out"),
      vary: get("vary"), varyOut: get("vary-out"),
      shuffleRow: get("shuffle-row"), shuffle: get("shuffle"), shuffleHint: get("shuffle-hint"),
      bgField: get("bg-field"), bgColor: get("bg-color"),
      inkFields: get("ink-fields"), inkColor: get("ink-color"), solid: get("solid"),
      paper: get("paper"), inches: get("inches"), inchesOut: get("inches-out"), pageHint: get("page-hint"),
      downloadTile: get("download-tile"), downloadPdf: get("download-pdf"), downloadPng: get("download-png"),
      viewbar: get("viewbar"), outline: get("outline"), frame: get("frame"), canvas: get("canvas"),
      empty: get("empty"), status: get("status"),
    };
    StudioPaper.fillSelect(this.el.paper);
    StudioPatternsCrop.init(get, (d) => this.cropped(d));
    this.bindEvents();
    this.read();
    this.sync();
    this.render();
  },

  bindEvents() {
    const e = this.el;
    StudioFiles.dropZone(e.drop, { onFiles: (files) => this.addFiles(files), multiple: true });
    StudioSamples.attach(e.drop, { multiple: true, onFiles: (files) => this.addFiles(files) });
    StudioUI.range(e.tolerance, e.toleranceOut);
    StudioUI.range(e.spacing, e.spacingOut, (v) => `${v}%`);
    StudioUI.range(e.rotation, e.rotationOut, (v) => `${v}°`);
    StudioUI.range(e.turn, e.turnOut, (v) => (v ? `up to ${v}°` : "none"));
    StudioUI.range(e.vary, e.varyOut, (v) => (v ? `up to ${v}%` : "none"));
    StudioUI.range(e.inches, e.inchesOut, (v) => this.inchesLabel(v));
    this.root.addEventListener("input", (ev) => this.onChange(ev));
    this.root.addEventListener("change", (ev) => this.onChange(ev));
    e.shuffle.addEventListener("click", () => this.shuffle());
    e.downloadTile.addEventListener("click", () => this.downloadTile());
    e.downloadPdf.addEventListener("click", () => this.downloadPage("pdf"));
    e.downloadPng.addEventListener("click", () => this.downloadPage("png"));
    if ("ResizeObserver" in window) {
      let width = 0;
      new ResizeObserver(() => {
        const w = Math.round(e.frame.clientWidth);
        if (w !== width) {
          width = w;
          this.schedule();
        }
      }).observe(e.frame);
    } else {
      window.addEventListener("resize", StudioUI.debounce(() => this.schedule(), 150));
    }
  },

  /* Any control changed: read them all, show the right fields, redraw. */
  onChange(ev) {
    const t = ev.target;
    if (!t || t.type === "file" || !t.closest || t.closest(".t-patterns-drawings")) return;
    // Radios send "input" and then "change": remap the size on whichever comes first.
    if (t.name === "t-patterns-repeat" && t.value !== this.s.repeat) this.repeatChanged(t.value);
    this.read();
    this.sync();
    this.schedule();
  },

  /* Drawings across one tile, smallest drawings first (the size slider goes from small to big). */
  counts(repeat) {
    return StudioPatternsLayout.needsEven(repeat) ? [12, 10, 8, 6, 4, 2] : [12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  },

  /* Half drop, brick and mirror need an even number across: keep the size as close as possible. */
  repeatChanged(repeat) {
    const list = this.counts(repeat);
    let best = 0;
    list.forEach((n, i) => { if (Math.abs(n - this.across) < Math.abs(list[best] - this.across)) best = i; });
    this.el.size.max = String(list.length);
    this.el.size.value = String(best + 1);
  },

  read() {
    const e = this.el;
    const radio = (name) => (this.root.querySelector(`input[name="t-patterns-${name}"]:checked`) || {}).value;
    const repeat = radio("repeat") || "grid";
    const list = this.counts(repeat);
    if (Number(e.size.max) !== list.length) e.size.max = String(list.length);
    this.across = list[Math.min(list.length, Math.max(1, Number(e.size.value) || 1)) - 1];
    this.s = {
      repeat,
      across: this.across,
      spacing: Number(e.spacing.value) / 100,
      rotation: Number(e.rotation.value),
      turn: Number(e.turn.value),
      vary: Number(e.vary.value) / 100,
      clean: e.clean.checked,
      tolerance: Number(e.tolerance.value),
      bg: radio("bg") || "color",
      bgColor: e.bgColor.value,
      ink: radio("ink") || "keep",
      inkColor: e.inkColor.value,
      solid: e.solid.checked,
      tilePx: Number(radio("tilepx")) || 1600,
      paper: e.paper.value || "letter",
      inches: Number(e.inches.value) || 2,
      view: radio("view") || "repeat",
      outline: e.outline.checked,
    };
    e.sizeOut.textContent = repeat === "scatter" ? `about ${this.across} across` : `${this.across} across`;
  },

  /* Show only the fields that matter now. */
  sync() {
    const e = this.el;
    const s = this.s;
    const count = this.drawings.length;
    const needsClean = this.drawings.some((d) => !d.hasAlpha);
    e.cleanField.hidden = !needsClean;
    e.toleranceField.hidden = !needsClean || !s.clean;
    e.scatterFields.hidden = s.repeat !== "scatter";
    e.shuffleRow.hidden = !count || (s.repeat !== "scatter" && count < 2);
    e.shuffleHint.textContent = s.repeat === "scatter" ? "Try new places for your drawings." : "Try a new mix of your drawings.";
    e.bgField.hidden = s.bg !== "color";
    e.inkFields.hidden = s.ink !== "one";
    [e.downloadTile, e.downloadPdf, e.downloadPng].forEach((b) => {
      if (!b.hasAttribute("aria-busy")) b.disabled = !count;
    });
    e.sizeHint.textContent = this.sizeHint();
    e.pageHint.textContent = this.pageHint();
  },

  sizeHint() {
    const s = this.s;
    const count = this.drawings.length;
    const half = Math.ceil(s.across / 2);
    const cells = s.repeat === "mirror" ? half * half : s.across * s.across;
    if (count > cells) {
      return `Only ${cells} of your ${count} drawings ${cells === 1 ? "fits" : "fit"} in one tile at this size. Make them smaller to fit them all.`;
    }
    return "How many drawings fit across one tile: bigger drawings, fewer across.";
  },

  pageHint() {
    const s = this.s;
    const paper = StudioPaper.size(s.paper);
    const name = (StudioPaper.sizes[s.paper] || StudioPaper.sizes.letter).label.split(" (")[0];
    const across = paper.w / StudioPaper.PT_PER_IN / s.inches;
    if (across < 1) return `One tile is wider than a ${name} page, so the page shows part of it.`;
    const n = across >= 10 ? Math.round(across) : Math.round(across * 10) / 10;
    return `About ${n} ${n === 1 ? "tile" : "tiles"} across a ${name} page.`;
  },

  inchesLabel(v) {
    return `${+v.toFixed(2)} in (${(v * 2.54).toFixed(1)} cm)`;
  },

  say(text, kind = "") {
    StudioUI.say(this.el.status, text, kind);
  },

  /* Redraw on the next frame (or soon, if the tab is hidden and frames are paused). */
  schedule() {
    if (this.queued) return;
    this.queued = true;
    const run = () => {
      if (!this.queued) return;
      this.queued = false;
      try { this.render(); } catch (err) {
        console.error(err);
        this.say("Something went wrong drawing the preview. Please try again.", "error");
      }
    };
    requestAnimationFrame(run);
    setTimeout(run, 120);
  },

  /* ---------- Drawings ---------- */

  async addFiles(files) {
    const room = this.MAX_DRAWINGS - this.drawings.length;
    if (room <= 0) {
      this.say(`You already have ${this.MAX_DRAWINGS} drawings. Remove one to add another.`, "error");
      return;
    }
    const take = files.slice(0, room);
    this.say(take.length === 1 ? "Adding your drawing…" : `Adding ${take.length} drawings…`);
    let added = 0;
    let problem = "";
    for (const file of take) {
      try {
        const pic = await StudioFiles.loadImage(file);
        const work = StudioCanvas.fromImage(pic, this.WORK_SIDE);
        if (pic.image && typeof pic.image.close === "function") pic.image.close();
        this.drawings.push({
          id: this.nextId++,
          file,
          name: pic.name,
          work,
          w: pic.width,
          h: pic.height,
          full: Math.max(pic.width, pic.height),
          hasAlpha: StudioImage.hasTransparency(StudioCanvas.pixels(work)),
          crop: null,
          prep: null,
          box: null,
          thumb: null,
        });
        added += 1;
      } catch (err) {
        problem = err.message || "One picture couldn't be opened.";
      }
    }
    this.renderList();
    this.read();
    this.sync();
    this.schedule();
    const left = files.length - take.length;
    let text = added === 1 ? "Drawing added." : added > 1 ? `${added} drawings added.` : "";
    if (left > 0) text += ` Only ${this.MAX_DRAWINGS} drawings fit, so ${left === 1 ? "one was" : `${left} were`} left out.`;
    if (problem) text = `${text} ${problem}`.trim();
    this.say(text.trim(), problem && !added ? "error" : "");
  },

  removeDrawing(id) {
    const i = this.drawings.findIndex((d) => d.id === id);
    if (i < 0) return;
    this.drawings.splice(i, 1);
    this.renderList();
    const buttons = this.el.list.querySelectorAll("button");
    const next = buttons[Math.min(i, buttons.length - 1)];
    (next || this.el.file).focus();
    this.read();
    this.sync();
    this.schedule();
    this.say(this.drawings.length ? `Drawing ${i + 1} removed.` : "Drawing removed. Add a drawing to make a pattern.");
  },

  renderList() {
    const list = this.el.list;
    list.innerHTML = "";
    this.drawings.forEach((d, i) => {
      const li = document.createElement("li");
      li.className = "t-patterns-drawing";
      const box = document.createElement("span");
      box.className = "t-patterns-thumb t-checker";
      d.thumb = document.createElement("canvas");
      d.thumb.setAttribute("aria-hidden", "true");
      d.thumbKey = null;
      box.appendChild(d.thumb);
      const crop = document.createElement("button");
      crop.type = "button";
      crop.className = `t-btn t-btn--small t-patterns-crop-btn${d.crop ? " is-cropped" : ""}`;
      crop.textContent = d.crop ? "Change crop" : "Crop";
      crop.setAttribute("aria-label", `${d.crop ? "Change the crop of" : "Crop"} drawing ${i + 1}`);
      crop.addEventListener("click", () => StudioPatternsCrop.open(d, i + 1, crop));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "t-btn t-btn--small t-btn--quiet";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove drawing ${i + 1}`);
      remove.addEventListener("click", () => this.removeDrawing(d.id));
      li.append(box, crop, remove);
      list.appendChild(li);
    });
    list.hidden = !this.drawings.length;
  },

  updateThumbs() {
    for (const d of this.drawings) {
      if (!d.thumb || !d.prep || d.thumbKey === d.prep.key) continue;
      d.thumbKey = d.prep.key;
      const max = 160;
      const a = d.prep.aspect;
      const w = a >= 1 ? max : Math.max(1, Math.round(max * a));
      const h = a >= 1 ? Math.max(1, Math.round(max / a)) : max;
      d.thumb.width = w;
      d.thumb.height = h;
      const ctx = d.thumb.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(StudioPatternsMotif.pick(d.prep.mips, max), 0, 0, w, h);
    }
  },

  /* What a drawing's preparation depends on (it's only redone when this changes). */
  prepKey(d) {
    const s = this.s;
    const clean = !d.hasAlpha && s.clean ? `clean${s.tolerance}` : "as-is";
    const ink = s.ink === "one" ? `${s.inkColor}${s.solid ? "-solid" : ""}` : "keep";
    const c = d.crop;
    const crop = c ? [c.x0, c.y0, c.x1, c.y1].map((v) => v.toFixed(4)).join(",") : "whole";
    return `${clean}|${ink}|${crop}`;
  },

  prepareAll() {
    for (const d of this.drawings) {
      const key = this.prepKey(d);
      if (d.prep && d.prep.key === key) continue;
      d.prep = this.prepare(d, d.work, null);
      d.prep.key = key;
      d.box = d.prep.box;
    }
  },

  /*
   * A drawing ready to repeat: { box, aspect, mips }. box: the visible part as shares of the
   * picture (pass the preview's box when preparing a bigger copy, so the layout stays the same).
   */
  prepare(d, source, box) {
    const s = this.s;
    // The visitor's crop comes first (shares of the whole picture), so cleaning and trimming only
    // look at the part they chose.
    let canvas = d.crop ? StudioPatternsMotif.crop(source, d.crop) : source;
    let paper = 255;
    if (!d.hasAlpha && s.clean) {
      const cut = StudioPatternsMotif.removeWhite(canvas, s.tolerance);
      canvas = cut.canvas;
      paper = cut.paper;
    }
    const b = box || StudioPatternsMotif.bounds(canvas);
    canvas = StudioPatternsMotif.crop(canvas, b);
    if (s.ink === "one") canvas = StudioPatternsMotif.recolor(canvas, s.inkColor, s.solid, paper);
    const { cw, ch } = this.cropSize(d);
    const aspect = ((b.x1 - b.x0) * cw) / Math.max(1e-6, (b.y1 - b.y0) * ch);
    return { box: b, aspect, mips: StudioPatternsMotif.mips(canvas) };
  },

  /* The size of the chosen part of the original picture, in its own pixels. */
  cropSize(d) {
    const c = d.crop || { x0: 0, y0: 0, x1: 1, y1: 1 };
    return { cw: (c.x1 - c.x0) * d.w, ch: (c.y1 - c.y0) * d.h };
  },

  /* After the crop dialog: redo that drawing and the pattern. */
  cropped(d) {
    d.prep = null;
    this.renderList();
    this.read();
    this.sync();
    this.schedule();
    this.say(d.crop ? "Crop saved." : "Showing the whole picture.");
  },

  /*
   * Copies of the drawings big enough for a tile of px pixels (the originals are read again).
   * One entry per drawing; null for drawings this layout doesn't use.
   */
  async fullSources(px, layout) {
    const need = this.drawings.map(() => 0);
    for (const p of layout) need[p.index] = Math.max(need[p.index], p.size * px);
    const out = [];
    for (let i = 0; i < this.drawings.length; i++) {
      const d = this.drawings[i];
      if (!need[i]) {
        out.push(null);
        continue;
      }
      const b = d.box || { x0: 0, y0: 0, x1: 1, y1: 1 };
      const { cw, ch } = this.cropSize(d);
      const trim = Math.max((b.x1 - b.x0) * cw, (b.y1 - b.y0) * ch) / Math.max(d.w, d.h);
      const side = Math.min(d.full, 4096, Math.ceil((need[i] * 1.05) / Math.max(0.02, trim)));
      if (side <= Math.max(d.work.width, d.work.height) * 1.02) {
        out.push(d.prep);
        continue;
      }
      const pic = await StudioFiles.loadImage(d.file);
      const big = StudioCanvas.fromImage(pic, side);
      if (pic.image && typeof pic.image.close === "function") pic.image.close();
      out.push(this.prepare(d, big, b));
      await StudioUI.nextFrame();
    }
    return out;
  },

  /* ---------- Drawing the pattern ---------- */

  layout() {
    const s = this.s;
    return StudioPatternsLayout.place({
      repeat: s.repeat, across: s.across, spacing: s.spacing, rotation: s.rotation,
      turn: s.turn, vary: s.vary, count: this.drawings.length, seed: this.seed,
    });
  },

  /* One tile, px × px. Drawings that cross an edge are drawn again on the other side. */
  drawTile(px, layout, sources) {
    const s = this.s;
    const c = StudioCanvas.make(px, px);
    const ctx = StudioCanvas.context(c);
    if (s.bg === "color") {
      ctx.fillStyle = s.bgColor;
      ctx.fillRect(0, 0, px, px);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    for (const p of layout) {
      const src = sources[p.index];
      if (!src) continue;
      const a = src.aspect;
      const w = (a >= 1 ? p.size : p.size * a) * px;
      const h = (a >= 1 ? p.size / a : p.size) * px;
      const turn = (p.rotate * Math.PI) / 180;
      const cos = Math.abs(Math.cos(turn));
      const sin = Math.abs(Math.sin(turn));
      // Half the turned drawing's width and height, in tile units.
      const hx = (w * cos + h * sin) / 2 / px;
      const hy = (w * sin + h * cos) / 2 / px;
      const img = StudioPatternsMotif.pick(src.mips, Math.max(w, h));
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const x = p.x + ox;
          const y = p.y + oy;
          if (x + hx <= 0 || x - hx >= 1 || y + hy <= 0 || y - hy >= 1) continue;
          ctx.setTransform(p.flipX ? -1 : 1, 0, 0, p.flipY ? -1 : 1, x * px, y * px);
          ctx.rotate(turn);
          ctx.drawImage(img, -w / 2, -h / 2, w, h);
        }
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return c;
  },

  /* Cover a W × H area with the tile, one tile's corner at (ox, oy). */
  fillTiles(ctx, tile, W, H, ox, oy) {
    const t = tile.width;
    const x0 = ox - Math.ceil(ox / t) * t;
    const y0 = oy - Math.ceil(oy / t) * t;
    for (let y = y0; y < H; y += t) {
      for (let x = x0; x < W; x += t) ctx.drawImage(tile, x, y);
    }
  },

  /* A dashed square around one tile, visible on light and dark patterns. */
  outlineTile(ctx, x, y, size, dpr) {
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.strokeRect(x, y, size, size);
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = "#000000";
    ctx.setLineDash([6 * dpr, 5 * dpr]);
    ctx.strokeRect(x, y, size, size);
    ctx.restore();
  },

  render() {
    const e = this.el;
    const s = this.s;
    const any = this.drawings.length > 0;
    e.empty.hidden = any;
    e.canvas.hidden = !any;
    e.viewbar.hidden = !any;
    e.frame.classList.toggle("is-repeat", any && s.view === "repeat");
    e.frame.classList.toggle("is-page", any && s.view === "page");
    if (!any) return;
    this.prepareAll();
    this.updateThumbs();
    const layout = this.layout();
    const sources = this.drawings.map((d) => d.prep);
    if (s.view === "page") this.drawPagePreview(layout, sources);
    else this.drawRepeat(layout, sources);
    e.canvas.setAttribute("aria-label", this.describe());
  },

  /* The tile repeated across the preview, one tile in the middle (outlined if asked). */
  drawRepeat(layout, sources) {
    const e = this.el;
    const s = this.s;
    const c = e.canvas;
    const cssW = Math.max(200, Math.round(e.frame.clientWidth));
    const cssH = Math.round(Math.min(680, Math.max(240, cssW * 0.72)));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(cssW * dpr);
    const H = Math.round(cssH * dpr);
    c.style.width = "";
    if (c.width !== W) c.width = W;
    if (c.height !== H) c.height = H;
    const across = cssW < 520 ? 2 : 3;
    const tilePx = Math.max(16, Math.round(W / across));
    const tile = this.drawTile(tilePx, layout, sources);
    const ctx = StudioCanvas.context(c);
    ctx.clearRect(0, 0, W, H);
    const ox = Math.round((W - tilePx) / 2);
    const oy = Math.round((H - tilePx) / 2);
    this.fillTiles(ctx, tile, W, H, ox, oy);
    if (s.outline) this.outlineTile(ctx, ox, oy, tilePx, dpr);
    c.classList.toggle("t-checker", s.bg === "clear");
    c.classList.remove("t-paper");
  },

  /* The printable page at the chosen tile width, on white paper. */
  drawPagePreview(layout, sources) {
    const e = this.el;
    const s = this.s;
    const c = e.canvas;
    const paper = StudioPaper.size(s.paper);
    const style = getComputedStyle(e.frame);
    const innerW = Math.max(120, e.frame.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const maxH = Math.max(240, Math.min(720, window.innerHeight * 0.7));
    const scale = Math.min(innerW / paper.w, maxH / paper.h);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(60, Math.round(paper.w * scale * dpr));
    const H = Math.max(60, Math.round(paper.h * scale * dpr));
    c.width = W;
    c.height = H;
    c.style.width = `${Math.round(W / dpr)}px`;
    const tilePx = Math.max(4, Math.round((s.inches * W) / (paper.w / StudioPaper.PT_PER_IN)));
    const tile = this.drawTile(tilePx, layout, sources);
    const ctx = StudioCanvas.context(c);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    const ox = Math.round((W - tilePx) / 2);
    const oy = Math.round((H - tilePx) / 2);
    this.fillTiles(ctx, tile, W, H, ox, oy);
    if (s.outline) this.outlineTile(ctx, ox, oy, tilePx, dpr);
    c.classList.add("t-paper");
    c.classList.remove("t-checker");
  },

  describe() {
    const s = this.s;
    const names = { grid: "grid", halfdrop: "half drop", brick: "brick", mirror: "mirror", scatter: "scatter" };
    const k = this.drawings.length;
    const what = `${names[s.repeat]} pattern of ${k === 1 ? "1 drawing" : `${k} drawings`}, ${s.across} across each tile`;
    if (s.view === "page") return `Preview of the printed page: a ${what}, each tile ${+s.inches.toFixed(2)} inches wide.`;
    return `Preview of a ${what}${s.bg === "clear" ? ", on a clear background" : ""}.`;
  },

  /* ---------- Buttons ---------- */

  shuffle() {
    this.seed = 1 + Math.floor(Math.random() * 999999);
    this.schedule();
    this.say("New arrangement.");
  },

  fileBase() {
    const slugs = { grid: "grid", halfdrop: "half-drop", brick: "brick", mirror: "mirror", scatter: "scatter" };
    const first = this.drawings[0] ? this.drawings[0].name : "drawing";
    const seeded = this.s.repeat === "scatter" || this.drawings.length > 1;
    return `${first}-${slugs[this.s.repeat]}-pattern${seeded ? `-${this.seed}` : ""}`;
  },

  async downloadTile() {
    const e = this.el;
    if (!this.drawings.length) return;
    await StudioUI.busy(e.downloadTile, e.status, async () => {
      this.read();
      this.prepareAll();
      const px = this.s.tilePx;
      const layout = this.layout();
      const sources = await this.fullSources(px, layout);
      const tile = this.drawTile(px, layout, sources);
      const blob = await StudioCanvas.toBlob(tile, "image/png");
      StudioDownload.save(blob, `${this.fileBase()}-tile-${px}.png`);
      this.say(`Your tile is ready: ${px} × ${px} pixels.`, "done");
    }, "Making your tile…");
  },

  async downloadPage(kind) {
    const e = this.el;
    if (!this.drawings.length) return;
    const button = kind === "pdf" ? e.downloadPdf : e.downloadPng;
    await StudioUI.busy(button, e.status, async () => {
      this.read();
      this.prepareAll();
      const s = this.s;
      const paper = StudioPaper.size(s.paper);
      const W = StudioPaper.px(paper.w, this.DPI);
      const H = StudioPaper.px(paper.h, this.DPI);
      const tilePx = Math.max(8, Math.round(s.inches * this.DPI));
      const layout = this.layout();
      const sources = await this.fullSources(tilePx, layout);
      const tile = this.drawTile(tilePx, layout, sources);
      const page = StudioCanvas.make(W, H);
      const ctx = StudioCanvas.context(page);
      if (kind === "pdf") {
        // A clear background prints as white paper (and JPEG has no see-through pixels).
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, W, H);
      }
      this.fillTiles(ctx, tile, W, H, Math.round((W - tilePx) / 2), Math.round((H - tilePx) / 2));
      const name = `${this.fileBase()}-${s.paper}`;
      if (kind === "pdf") {
        const pdf = StudioPDF.create({ title: "Pattern" });
        await pdf.addPage({
          width: paper.w,
          height: paper.h,
          images: [{ canvas: page, x: 0, y: 0, w: paper.w, h: paper.h, format: "jpeg", quality: 0.92 }],
        });
        StudioDownload.save(await pdf.blob(), `${name}.pdf`);
        this.say("Your page PDF is ready. Print it at 100% (actual size).", "done");
      } else {
        const png = await StudioCanvas.toBlob(page, "image/png");
        StudioDownload.save(await StudioPatternsPNG.withDpi(png, this.DPI), `${name}.png`);
        this.say(`Your page PNG is ready: ${W} × ${H} pixels at ${this.DPI} dpi.`, "done");
      }
    }, kind === "pdf" ? "Making your PDF…" : "Making your PNG…");
  },
};

const StudioPatternsLayout = {
  /* These repeats pair up columns or rows, so they need an even number across. */
  needsEven(repeat) {
    return repeat === "halfdrop" || repeat === "brick" || repeat === "mirror";
  },

  /*
   * Where each drawing goes in one tile, a 1 × 1 square that wraps around at its edges.
   * Returns [{ x, y, size, index, rotate, flipX, flipY }]: the centre and the drawing's longest
   * side (as shares of the tile), which drawing, its rotation in degrees and whether it's mirrored.
   *   across: drawings across the tile; spacing: the gap as a share of a drawing's size;
   *   turn and vary (scatter): the most each drawing is turned (degrees) or resized (share).
   */
  place({ repeat, across, spacing, rotation = 0, turn = 0, vary = 0, count, seed = 1 }) {
    if (count < 1) return [];
    const n = Math.max(1, Math.round(across));
    const cell = 1 / n;
    const size = cell / (1 + Math.max(0, spacing));
    if (repeat === "scatter") return this.scatter({ n, size, rotation, turn, vary, count, seed });
    const mirror = repeat === "mirror";
    const half = Math.ceil(n / 2);
    const picks = mirror
      ? this.assign(half, half, count, StudioPatternsRandom.make(seed + 1))
      : this.assign(n, n, count, StudioPatternsRandom.make(seed + 1));
    const out = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        let x = (c + 0.5) * cell;
        let y = (r + 0.5) * cell;
        if (repeat === "halfdrop" && c % 2 === 1) y += cell / 2;
        if (repeat === "brick" && r % 2 === 1) x += cell / 2;
        out.push({
          x: x % 1,
          y: y % 1,
          size,
          index: mirror ? picks[Math.floor(r / 2) * half + Math.floor(c / 2)] : picks[r * n + c],
          rotate: rotation,
          flipX: mirror && c % 2 === 1,
          flipY: mirror && r % 2 === 1,
        });
      }
    }
    return out;
  },

  /*
   * Which drawing goes in each cell of a grid that wraps around: each drawing used about as often
   * as the others, and never beside itself when that can be helped.
   */
  assign(cols, rows, k, rand) {
    const grid = new Int32Array(cols * rows).fill(-1);
    if (k <= 1) return grid.fill(0);
    const used = new Float64Array(k);
    const at = (c, r) => grid[((r + rows) % rows) * cols + ((c + cols) % cols)];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const near = new Set([at(c - 1, r), at(c, r - 1), at(c + 1, r), at(c, r + 1)]);
        if (k >= 4) [at(c - 1, r - 1), at(c + 1, r - 1), at(c - 1, r + 1), at(c + 1, r + 1)].forEach((v) => near.add(v));
        let best = 0;
        let bestScore = Infinity;
        for (let i = 0; i < k; i++) {
          const score = (near.has(i) ? 1000 : 0) + used[i] + rand() * 0.5;
          if (score < bestScore) {
            bestScore = score;
            best = i;
          }
        }
        grid[r * cols + c] = best;
        used[best] += 1;
      }
    }
    return grid;
  },

  /* Scatter: n × n drawings at random but evenly spread places, turned and resized a little. */
  scatter({ n, size, rotation, turn, vary, count, seed }) {
    const total = n * n;
    // Separate random streams, so changing one setting doesn't move everything else.
    const where = this.spread(total, StudioPatternsRandom.make(seed));
    const order = [];
    for (let i = 0; i < total; i++) order.push(i % count);
    StudioPatternsRandom.shuffle(order, StudioPatternsRandom.make(seed + 1));
    const turns = StudioPatternsRandom.make(seed + 2);
    const sizes = StudioPatternsRandom.make(seed + 3);
    return where.map((p, i) => ({
      x: p.x,
      y: p.y,
      size: size * (1 + (sizes() * 2 - 1) * vary),
      index: order[i],
      rotate: rotation + (turns() * 2 - 1) * turn,
      flipX: false,
      flipY: false,
    }));
  },

  /* Points spread evenly but at random over a square that wraps around (best candidate sampling). */
  spread(total, rand) {
    const pts = [];
    for (let i = 0; i < total; i++) {
      let best = null;
      let bestD = -1;
      const tries = i === 0 ? 1 : 24;
      for (let t = 0; t < tries; t++) {
        const x = rand();
        const y = rand();
        let d = Infinity;
        for (const p of pts) {
          let dx = Math.abs(x - p.x);
          let dy = Math.abs(y - p.y);
          if (dx > 0.5) dx = 1 - dx;
          if (dy > 0.5) dy = 1 - dy;
          const dd = dx * dx + dy * dy;
          if (dd < d) d = dd;
        }
        if (d > bestD) {
          bestD = d;
          best = { x, y };
        }
      }
      pts.push(best);
    }
    return pts;
  },
};

const StudioPatternsMotif = {
  /*
   * The paper around a drawing made clear: flooded in from the picture's edges through pixels
   * close to the paper's color (read from the edges). The pixels along the cut fade out softly and
   * lose the paper color mixed into them, so no white halo is left. Enclosed white (inside an eye,
   * between lines) stays. Returns { canvas, paper } where paper is the paper's lightness (0-255).
   */
  removeWhite(source, tolerance) {
    const w = source.width;
    const h = source.height;
    const img = StudioCanvas.pixels(source);
    const d = img.data;
    const [pr, pg, pb] = this.paperColor(d, w, h);
    const tol = tolerance * 2.2;
    const tol2 = tol * tol;
    const bg = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let top = 0;
    const push = (p) => {
      if (bg[p]) return;
      const i = p * 4;
      const r = d[i] - pr;
      const g = d[i + 1] - pg;
      const b = d[i + 2] - pb;
      if (r * r + g * g + b * b <= tol2) {
        bg[p] = 1;
        stack[top++] = p;
      }
    };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (top) {
      const p = stack[--top];
      const x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < w * (h - 1)) push(p + w);
    }
    const near = StudioImage.distance(bg, w, h);
    const band = Math.max(24, tol * 0.9);
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      if (bg[p]) {
        d[i + 3] = 0;
        continue;
      }
      if (near[p] > 2.5) continue;
      const r = d[i] - pr;
      const g = d[i + 1] - pg;
      const b = d[i + 2] - pb;
      const a = Math.min(1, Math.max(0, (Math.sqrt(r * r + g * g + b * b) - tol) / band));
      if (a >= 1) continue;
      if (a > 0.02) {
        // Take the paper color back out of the edge pixel (the array clamps to 0-255).
        d[i] = pr + r / a;
        d[i + 1] = pg + g / a;
        d[i + 2] = pb + b / a;
      }
      d[i + 3] = d[i + 3] * a;
    }
    // Specks of dust or paper grain left floating in the clear area.
    const solid = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) solid[p] = d[p * 4 + 3] > 24 ? 1 : 0;
    const kept = StudioImage.removeSpecks(solid, w, h, Math.max(3, Math.round(w * h * 0.00002)));
    for (let p = 0; p < w * h; p++) if (solid[p] && !kept[p]) d[p * 4 + 3] = 0;
    const out = StudioCanvas.make(w, h);
    StudioCanvas.context(out).putImageData(img, 0, 0);
    return { canvas: out, paper: 0.2126 * pr + 0.7152 * pg + 0.0722 * pb };
  },

  /* The paper's color: the middle value of the pixels around the picture's edge. */
  paperColor(d, w, h) {
    const rs = [];
    const gs = [];
    const bs = [];
    const add = (p) => {
      const i = p * 4;
      rs.push(d[i]);
      gs.push(d[i + 1]);
      bs.push(d[i + 2]);
    };
    for (let x = 0; x < w; x++) { add(x); add((h - 1) * w + x); }
    for (let y = 1; y < h - 1; y++) { add(y * w); add(y * w + w - 1); }
    const mid = (a) => a.sort((p, q) => p - q)[a.length >> 1];
    return [mid(rs), mid(gs), mid(bs)];
  },

  /* The visible part of a picture, as shares of its width and height: { x0, y0, x1, y1 }. */
  bounds(canvas) {
    const w = canvas.width;
    const h = canvas.height;
    const d = StudioCanvas.pixels(canvas).data;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (d[row + x * 4 + 3] > 12) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return { x0: 0, y0: 0, x1: 1, y1: 1 };
    return { x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h };
  },

  /* The part of a canvas inside a box given as shares (a new canvas, unless it's all of it). */
  crop(canvas, b) {
    const w = canvas.width;
    const h = canvas.height;
    const sx = Math.max(0, Math.floor(b.x0 * w));
    const sy = Math.max(0, Math.floor(b.y0 * h));
    const ex = Math.min(w, Math.max(sx + 1, Math.ceil(b.x1 * w)));
    const ey = Math.min(h, Math.max(sy + 1, Math.ceil(b.y1 * h)));
    if (sx === 0 && sy === 0 && ex === w && ey === h) return canvas;
    const out = StudioCanvas.make(ex - sx, ey - sy);
    StudioCanvas.context(out).drawImage(canvas, sx, sy, ex - sx, ey - sy, 0, 0, ex - sx, ey - sy);
    return out;
  },

  /*
   * The drawing in one color (a new canvas). Darker parts take more of the color and the paper's
   * lightness none, measured against the drawing's own darkest ink, so light pencil and pale ink
   * work too. solid: the whole shape in the color.
   */
  recolor(canvas, hex, solid = false, paper = 255) {
    const w = canvas.width;
    const h = canvas.height;
    const img = StudioCanvas.pixels(canvas);
    const d = img.data;
    const r = parseInt(hex.slice(1, 3), 16) || 0;
    const g = parseInt(hex.slice(3, 5), 16) || 0;
    const b = parseInt(hex.slice(5, 7), 16) || 0;
    const light = (i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    let dark = 0;
    if (!solid) {
      const hist = new Uint32Array(256);
      let count = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] > 128) {
          hist[Math.round(light(i))] += 1;
          count += 1;
        }
      }
      let seen = 0;
      for (let v = 0; v < 256; v++) {
        seen += hist[v];
        if (seen >= count * 0.02) {
          dark = v;
          break;
        }
      }
    }
    const span = paper - dark;
    for (let i = 0; i < d.length; i += 4) {
      if (!solid && span >= 12) d[i + 3] = d[i + 3] * Math.min(1, Math.max(0, (paper - light(i)) / span));
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
    }
    const out = StudioCanvas.make(w, h);
    StudioCanvas.context(out).putImageData(img, 0, 0);
    return out;
  },

  /* The canvas and smaller and smaller halves of it, for drawing small without jagged edges. */
  mips(canvas) {
    const list = [canvas];
    let c = canvas;
    while (Math.max(c.width, c.height) > 64) {
      const half = StudioCanvas.make(Math.max(1, Math.round(c.width / 2)), Math.max(1, Math.round(c.height / 2)));
      const ctx = StudioCanvas.context(half);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(c, 0, 0, half.width, half.height);
      list.push(half);
      c = half;
    }
    return list;
  },

  /* The smallest copy at least `side` pixels on its longest side (or the biggest there is). */
  pick(mips, side) {
    for (let i = mips.length - 1; i >= 0; i--) {
      if (Math.max(mips[i].width, mips[i].height) >= side) return mips[i];
    }
    return mips[0];
  },
};

const StudioPatternsRandom = {
  /* A seeded generator (mulberry32): numbers from 0 to 1, the same ones for the same seed. */
  make(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  },

  shuffle(list, rand) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  },
};

const StudioPatternsPNG = {
  /*
   * The same PNG marked as `dpi` dots per inch (a pHYs chunk after the header), so it prints at
   * the right size instead of as a 72 dpi poster.
   */
  async withDpi(blob, dpi) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const isPng = bytes.length > 33 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[12] === 0x49 && bytes[15] === 0x52;
    if (!isPng) return blob;
    // Leave it alone if the browser already wrote one.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let at = 8; at + 8 <= bytes.length;) {
      const length = view.getUint32(at);
      const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
      if (type === "pHYs") return blob;
      if (type === "IDAT" || type === "IEND") break;
      at += 12 + length;
    }
    const perMetre = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21);
    const c = new DataView(chunk.buffer);
    c.setUint32(0, 9);
    chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
    c.setUint32(8, perMetre);
    c.setUint32(12, perMetre);
    chunk[16] = 1; // the unit is the metre
    c.setUint32(17, StudioZip.crc32(chunk.subarray(4, 17)));
    return new Blob([bytes.subarray(0, 33), chunk, bytes.subarray(33)], { type: "image/png" });
  },
};

/*
 * The crop box for one drawing (the dialog #t-patterns-cropper). Drag inside the box to move it,
 * drag a corner or an edge to resize it, or drag outside it to start a new one; the four sliders do
 * the same from the keyboard. "Keep it square" keeps it square in the picture's real pixels.
 * The crop is kept as shares of the whole original picture, so full size downloads use it too.
 */
const StudioPatternsCrop = {
  el: null,
  drawing: null,
  number: 0,
  opener: null,
  box: null,   // { x0, y0, x1, y1 } as shares of the picture, while editing
  drag: null,
  view: null,
  MIN: 0.04,   // the smallest box, as a share of the picture's width or height
  onDone: null,

  init(get, onDone) {
    this.onDone = onDone;
    this.el = {
      dialog: get("cropper"), title: get("crop-title"), canvas: get("crop-canvas"), size: get("crop-size"),
      left: get("crop-left"), right: get("crop-right"), top: get("crop-top"), bottom: get("crop-bottom"),
      square: get("crop-square"), use: get("crop-use"), reset: get("crop-reset"), cancel: get("crop-cancel"),
    };
    const e = this.el;
    if (!e.dialog || typeof e.dialog.showModal !== "function") return;
    const sliders = [["w", e.left], ["e", e.right], ["n", e.top], ["s", e.bottom]];
    for (const [edge, input] of sliders) {
      input.addEventListener("input", () => {
        const b = this.box;
        const v = Number(input.value) / 100;
        const du = edge === "w" ? v - b.x0 : edge === "e" ? v - b.x1 : 0;
        const dv = edge === "n" ? v - b.y0 : edge === "s" ? v - b.y1 : 0;
        this.box = this.edgeBox(edge, b, du, dv);
        this.update();
      });
    }
    e.square.addEventListener("change", () => {
      if (e.square.checked) this.fitSquare();
      this.update();
    });
    e.use.addEventListener("click", () => this.close(true));
    e.reset.addEventListener("click", () => {
      this.box = { x0: 0, y0: 0, x1: 1, y1: 1 };
      if (e.square.checked) this.fitSquare();
      this.update();
    });
    e.cancel.addEventListener("click", () => this.close(false));
    e.dialog.addEventListener("cancel", (ev) => { ev.preventDefault(); this.close(false); });
    e.canvas.addEventListener("pointerdown", (ev) => this.down(ev));
    e.canvas.addEventListener("pointermove", (ev) => this.move(ev));
    e.canvas.addEventListener("pointerup", (ev) => this.up(ev));
    e.canvas.addEventListener("pointercancel", (ev) => this.up(ev));
    window.addEventListener("resize", StudioUI.debounce(() => { if (e.dialog.open) this.draw(); }, 120));
  },

  open(d, number, opener) {
    const e = this.el;
    if (!e.dialog || typeof e.dialog.showModal !== "function") return;
    this.drawing = d;
    this.number = number;
    this.opener = opener;
    this.box = { ...(d.crop || { x0: 0, y0: 0, x1: 1, y1: 1 }) };
    e.title.textContent = `Crop drawing ${number}`;
    const b = this.box;
    e.square.checked = Math.abs((b.x1 - b.x0) * d.w - (b.y1 - b.y0) * d.h) < 1.5 && !!d.crop;
    e.dialog.showModal();
    this.update();
  },

  close(apply) {
    const d = this.drawing;
    this.el.dialog.close();
    this.drawing = null;
    if (apply && d) {
      const b = this.box;
      const whole = b.x0 <= 0.002 && b.y0 <= 0.002 && b.x1 >= 0.998 && b.y1 >= 0.998;
      d.crop = whole ? null : { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
      this.onDone(d);
    }
    // Back to this drawing's Crop button (the list is redrawn after a change).
    const again = document.querySelectorAll("#t-patterns-drawings .t-patterns-crop-btn")[this.number - 1];
    (again || this.opener || document.body).focus();
  },

  update() {
    this.draw();
    const b = this.box;
    const d = this.drawing;
    const e = this.el;
    e.left.value = String(b.x0 * 100);
    e.right.value = String(b.x1 * 100);
    e.top.value = String(b.y0 * 100);
    e.bottom.value = String(b.y1 * 100);
    if (d) e.size.textContent = `The part you chose: ${Math.round((b.x1 - b.x0) * d.w)} × ${Math.round((b.y1 - b.y0) * d.h)} pixels.`;
  },

  clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  },

  /* Shrink the longer side to the shorter one, around the box's middle (square in real pixels). */
  fitSquare() {
    const d = this.drawing;
    const b = this.box;
    const side = Math.min((b.x1 - b.x0) * d.w, (b.y1 - b.y0) * d.h);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    this.box = this.within({ x0: cx - side / d.w / 2, x1: cx + side / d.w / 2, y0: cy - side / d.h / 2, y1: cy + side / d.h / 2 });
  },

  /* Slide a box back inside the picture without changing its size. */
  within(b) {
    const out = { ...b };
    if (out.x0 < 0) { out.x1 -= out.x0; out.x0 = 0; }
    if (out.x1 > 1) { out.x0 -= out.x1 - 1; out.x1 = 1; }
    if (out.y0 < 0) { out.y1 -= out.y0; out.y0 = 0; }
    if (out.y1 > 1) { out.y0 -= out.y1 - 1; out.y1 = 1; }
    out.x0 = Math.max(0, out.x0);
    out.y0 = Math.max(0, out.y0);
    return out;
  },

  /* One edge moved (w, e, n or s); with "Keep it square" the other two edges follow, centered. */
  edgeBox(edge, b0, du, dv) {
    const d = this.drawing;
    const M = this.MIN;
    const b = { ...b0 };
    if (edge === "w") b.x0 = this.clamp(b0.x0 + du, 0, b0.x1 - M);
    if (edge === "e") b.x1 = this.clamp(b0.x1 + du, b0.x0 + M, 1);
    if (edge === "n") b.y0 = this.clamp(b0.y0 + dv, 0, b0.y1 - M);
    if (edge === "s") b.y1 = this.clamp(b0.y1 + dv, b0.y0 + M, 1);
    if (!this.el.square.checked) return b;
    if (edge === "w" || edge === "e") {
      const side = Math.min((b.x1 - b.x0) * d.w, d.h);
      if (edge === "e") b.x1 = b.x0 + side / d.w; else b.x0 = b.x1 - side / d.w;
      const cy = (b0.y0 + b0.y1) / 2;
      b.y0 = cy - side / d.h / 2;
      b.y1 = cy + side / d.h / 2;
    } else {
      const side = Math.min((b.y1 - b.y0) * d.h, d.w);
      if (edge === "s") b.y1 = b.y0 + side / d.h; else b.y0 = b.y1 - side / d.h;
      const cx = (b0.x0 + b0.x1) / 2;
      b.x0 = cx - side / d.w / 2;
      b.x1 = cx + side / d.w / 2;
    }
    return this.within(b);
  },

  /* A box from a fixed corner (ax, ay) to the pointer (u, v); square when asked. */
  cornerBox(ax, ay, u, v) {
    const d = this.drawing;
    const M = this.MIN;
    u = this.clamp(u, 0, 1);
    v = this.clamp(v, 0, 1);
    const dirX = u >= ax ? 1 : -1;
    const dirY = v >= ay ? 1 : -1;
    let ex = u;
    let ey = v;
    if (this.el.square.checked) {
      const roomX = (dirX > 0 ? 1 - ax : ax) * d.w;
      const roomY = (dirY > 0 ? 1 - ay : ay) * d.h;
      const side = Math.min(Math.max(Math.abs(u - ax) * d.w, Math.abs(v - ay) * d.h), roomX, roomY);
      ex = ax + (dirX * side) / d.w;
      ey = ay + (dirY * side) / d.h;
    }
    if (Math.abs(ex - ax) < M) ex = this.clamp(ax + dirX * M, 0, 1);
    if (Math.abs(ey - ay) < M) ey = this.clamp(ay + dirY * M, 0, 1);
    return { x0: Math.min(ax, ex), x1: Math.max(ax, ex), y0: Math.min(ay, ey), y1: Math.max(ay, ey) };
  },

  /* What the pointer is over: a corner, an edge, the inside of the box, or outside it. */
  hit(u, v) {
    const b = this.box;
    const view = this.view;
    const tx = 14 / Math.max(1, view.cssW);
    const ty = 14 / Math.max(1, view.cssH);
    const nearX0 = Math.abs(u - b.x0) < tx;
    const nearX1 = Math.abs(u - b.x1) < tx;
    const nearY0 = Math.abs(v - b.y0) < ty;
    const nearY1 = Math.abs(v - b.y1) < ty;
    const inX = u > b.x0 - tx && u < b.x1 + tx;
    const inY = v > b.y0 - ty && v < b.y1 + ty;
    if (nearY0 && nearX0) return "nw";
    if (nearY0 && nearX1) return "ne";
    if (nearY1 && nearX0) return "sw";
    if (nearY1 && nearX1) return "se";
    if (nearY0 && inX) return "n";
    if (nearY1 && inX) return "s";
    if (nearX0 && inY) return "w";
    if (nearX1 && inY) return "e";
    if (u > b.x0 && u < b.x1 && v > b.y0 && v < b.y1) return "move";
    return "new";
  },

  point(ev) {
    const r = this.el.canvas.getBoundingClientRect();
    return { u: (ev.clientX - r.left) / Math.max(1, r.width), v: (ev.clientY - r.top) / Math.max(1, r.height) };
  },

  CURSORS: { nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", n: "ns-resize", s: "ns-resize", w: "ew-resize", e: "ew-resize", move: "move", new: "crosshair" },

  down(ev) {
    if (!this.drawing) return;
    const { u, v } = this.point(ev);
    const mode = this.hit(u, v);
    this.drag = { id: ev.pointerId, mode, u, v, box: { ...this.box } };
    this.el.canvas.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  },

  move(ev) {
    if (!this.drawing) return;
    const { u, v } = this.point(ev);
    const g = this.drag;
    if (!g || ev.pointerId !== g.id) {
      this.el.canvas.style.cursor = this.CURSORS[this.hit(u, v)];
      return;
    }
    const b0 = g.box;
    const du = u - g.u;
    const dv = v - g.v;
    let b;
    if (g.mode === "move") {
      const dx = this.clamp(du, -b0.x0, 1 - b0.x1);
      const dy = this.clamp(dv, -b0.y0, 1 - b0.y1);
      b = { x0: b0.x0 + dx, x1: b0.x1 + dx, y0: b0.y0 + dy, y1: b0.y1 + dy };
    } else if (g.mode === "new") {
      b = this.cornerBox(this.clamp(g.u, 0, 1), this.clamp(g.v, 0, 1), u, v);
    } else if (g.mode.length === 2) {
      // A corner: the opposite corner stays put.
      const ax = g.mode.includes("w") ? b0.x1 : b0.x0;
      const ay = g.mode.includes("n") ? b0.y1 : b0.y0;
      const px = (g.mode.includes("w") ? b0.x0 : b0.x1) + du;
      const py = (g.mode.includes("n") ? b0.y0 : b0.y1) + dv;
      b = this.cornerBox(ax, ay, px, py);
    } else {
      b = this.edgeBox(g.mode, b0, du, dv);
    }
    this.box = b;
    this.update();
  },

  up(ev) {
    if (this.drag && ev.pointerId === this.drag.id) this.drag = null;
  },

  draw() {
    const d = this.drawing;
    if (!d) return;
    const c = this.el.canvas;
    const src = d.work;
    const stage = c.parentElement;
    const maxW = Math.max(180, Math.min((stage.clientWidth || 600) - 16, 720));
    const maxH = Math.max(180, window.innerHeight * 0.5);
    const s = Math.min(maxW / src.width, maxH / src.height);
    const cssW = Math.max(1, Math.round(src.width * s));
    const cssH = Math.max(1, Math.round(src.height * s));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(cssW * dpr);
    c.height = Math.round(cssH * dpr);
    c.style.width = `${cssW}px`;
    c.style.height = `${cssH}px`;
    this.view = { cssW, cssH };
    const ctx = c.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const b = this.box;
    const W = c.width;
    const H = c.height;
    const x0 = b.x0 * W;
    const y0 = b.y0 * H;
    const x1 = b.x1 * W;
    const y1 = b.y1 * H;
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.fill("evenodd");
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = "#111111";
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([6 * dpr, 5 * dpr]);
    ctx.strokeStyle = "#ffffff";
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.setLineDash([]);
    const hs = 10 * dpr;
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    for (const [hx, hy] of [[x0, y0], [mx, y0], [x1, y0], [x1, my], [x1, y1], [mx, y1], [x0, y1], [x0, my]]) {
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#111111";
      ctx.lineWidth = 1.5 * dpr;
      ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
      ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
    }
    ctx.restore();
  },
};
