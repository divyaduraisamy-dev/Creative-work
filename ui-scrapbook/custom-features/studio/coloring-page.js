/*
 * Photo to Coloring Page (divyaduraisamy.org/studio/coloring-page/): a photo turned into line art on
 * a printable page. Plain JavaScript, no libraries, on top of studio-core.js. The photo never
 * leaves the browser.
 *
 *   StudioColoring          the tool: photo, settings, preview and downloads
 *   StudioColoringFilter    the image steps: even out the lightness, simplify busy textures
 *                           (Kuwahara filter), difference of Gaussians, smooth resizing
 *   StudioColoringPNG       marks a PNG file with its print resolution
 *
 * How the lines are made: the photo is studied at 1200 pixels on its longest side, for the preview
 * and the download alike, so they match. The difference between a small blur and one 1.6 times
 * bigger is negative on the dark side of every edge, and those pixels become line. Pieces shorter
 * than the clean up length are dropped, then the lines are thickened (from the distance to the
 * nearest line pixel, with a soft edge). For the download the difference is enlarged smoothly to
 * 300 dpi before it's cut into lines, so the lines stay smooth; clean up and thickness scale with it.
 *
 * Hooks: #t-coloring-page and the t-coloring-page-* ids in coloring-page.html.
 */
const StudioColoring = {
  ANALYSIS: 1200,   // the photo is studied at this many pixels on its longest side
  PHOTO_SIDE: 1600, // the copy kept for "Show the photo instead"
  DPI: 300,         // downloads

  root: null,
  el: null,
  photo: null,
  name: "photo",
  base: null,       // { gray: Float32Array, w, h }: the photo's lightness at the study size
  cache: {},        // the steps of the line art, each kept until its settings change
  s: null,          // the settings, read from the controls
  queued: false,
  rendering: false,
  again: false,

  init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced) return;
    root.dataset.enhanced = "true";
    this.root = root;
    const get = (name) => document.getElementById(`t-coloring-page-${name}`);
    this.el = {
      drop: get("drop"), file: get("file"),
      detail: get("detail"), detailOut: get("detail-out"),
      thickness: get("thickness"), thicknessOut: get("thickness-out"),
      cleanup: get("cleanup"), cleanupOut: get("cleanup-out"), simplify: get("simplify"),
      paper: get("paper"), orientHint: get("orient-hint"), margin: get("margin"), marginOut: get("margin-out"),
      title: get("title"), font: get("font"), border: get("border"),
      downloadPdf: get("download-pdf"), downloadPng: get("download-png"),
      status: get("status"), viewbar: get("viewbar"), compare: get("compare"),
      view: get("view"), canvas: get("canvas"), empty: get("empty"),
    };
    StudioPaper.fillSelect(this.el.paper);
    StudioFonts.fillSelect(this.el.font);
    this.bindEvents();
    this.read();
    this.sync();
  },

  bindEvents() {
    const e = this.el;
    StudioFiles.dropZone(e.drop, { onFiles: (files) => this.loadFile(files[0]), multiple: false });
    StudioSamples.attach(e.drop, { onFiles: (files) => this.loadFile(files[0]) });
    StudioUI.range(e.detail, e.detailOut);
    StudioUI.range(e.thickness, e.thicknessOut);
    StudioUI.range(e.cleanup, e.cleanupOut);
    this.root.addEventListener("input", (ev) => this.onChange(ev));
    this.root.addEventListener("change", (ev) => this.onChange(ev));
    e.downloadPdf.addEventListener("click", () => this.download("pdf"));
    e.downloadPng.addEventListener("click", () => this.download("png"));
    if ("ResizeObserver" in window) {
      let width = 0;
      new ResizeObserver(() => {
        const w = Math.round(e.view.clientWidth);
        if (w !== width) {
          width = w;
          this.schedule();
        }
      }).observe(e.view);
    } else {
      window.addEventListener("resize", StudioUI.debounce(() => this.schedule(), 150));
    }
  },

  onChange(ev) {
    const t = ev.target;
    if (!t || t.type === "file") return;
    this.read();
    this.sync();
    this.schedule();
  },

  read() {
    const e = this.el;
    const orient = (this.root.querySelector('input[name="t-coloring-page-orient"]:checked') || {}).value || "auto";
    this.s = {
      detail: Number(e.detail.value),
      thickness: Number(e.thickness.value),
      cleanup: Number(e.cleanup.value),
      simplify: e.simplify.checked,
      paper: e.paper.value || "letter",
      orient,
      margin: Number(e.margin.value),
      title: e.title.value.trim(),
      font: e.font.value,
      border: e.border.checked,
      compare: e.compare.checked,
    };
    e.marginOut.textContent = this.marginLabel(this.s.margin);
  },

  marginLabel(v) {
    return this.s && this.s.paper === "a4" ? `${Math.round(v * 25.4)} mm` : `${v} in`;
  },

  /* Wide (landscape) when chosen, or on Auto when the photo is wider than it is tall. */
  landscape(s = this.s) {
    if (s.orient === "landscape") return true;
    if (s.orient === "portrait") return false;
    return !!this.base && this.base.w > this.base.h;
  },

  sync() {
    const e = this.el;
    const has = !!this.base;
    [e.downloadPdf, e.downloadPng].forEach((b) => {
      if (!b.hasAttribute("aria-busy")) b.disabled = !has;
    });
    e.viewbar.hidden = !has;
    e.orientHint.textContent = has
      ? `Auto turns the page to match your photo: ${this.base.w > this.base.h ? "wide" : "tall"}.`
      : "Auto turns the page to match your photo.";
  },

  say(text, kind = "") {
    StudioUI.say(this.el.status, text, kind);
  },

  /* Redraw soon: on the next frame, or after a moment if the tab is hidden. */
  schedule() {
    if (this.queued) return;
    this.queued = true;
    const run = async () => {
      if (!this.queued) return;
      this.queued = false;
      if (this.rendering) {
        this.again = true;
        return;
      }
      this.rendering = true;
      try {
        await this.render();
      } catch (err) {
        console.error(err);
        this.say("Something went wrong making the preview. Please try again.", "error");
      }
      this.rendering = false;
      if (this.again) {
        this.again = false;
        this.schedule();
      }
    };
    requestAnimationFrame(run);
    setTimeout(run, 120);
  },

  /* ---------- The photo ---------- */

  async loadFile(file) {
    if (!file) return;
    this.say("Opening your photo…");
    try {
      const pic = await StudioFiles.loadImage(file);
      const photo = StudioCanvas.fromImage(pic, this.PHOTO_SIDE);
      // The study copy is exactly ANALYSIS pixels on its longest side (small photos are enlarged).
      const k = this.ANALYSIS / Math.max(pic.width, pic.height);
      const w = Math.max(1, Math.round(pic.width * k));
      const h = Math.max(1, Math.round(pic.height * k));
      const study = StudioCanvas.make(w, h);
      const ctx = StudioCanvas.context(study, true);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(pic.image, 0, 0, w, h);
      if (pic.image && typeof pic.image.close === "function") pic.image.close();
      this.photo = photo;
      this.name = pic.name;
      this.base = { gray: StudioColoringFilter.levels(StudioImage.gray(StudioCanvas.pixels(study))), w, h };
      this.cache = {};
      this.read();
      this.sync();
      this.say("Making your coloring page…");
      await StudioUI.nextFrame();
      await this.render();
      const busy = !this.s.simplify && this.cache.busy > 0.11;
      this.say(busy
        ? "Your coloring page is ready. This photo is busy: try Simplify busy photos or less detail for cleaner lines."
        : "Your coloring page is ready. Try the sliders, then download it.", "done");
    } catch (err) {
      console.error(err);
      this.say(err.message || "Couldn't open that picture.", "error");
    }
  },

  /* ---------- Lines ---------- */

  /* The sliders as numbers for the study size (1200 pixels on the longest side). */
  params(s) {
    const d = (s.detail - 1) / 9; // 0 = least detail, 1 = most
    return {
      sigma: Math.round((2.3 - 1.35 * d) * 100) / 100,      // the smaller blur, in pixels
      cut: Math.round((5.2 - 3.6 * d) * 100) / 100,         // how much darker than around it a line is (0-255)
      shortest: s.cleanup ? 2 + s.cleanup * 3 : 0,          // pieces of line shorter than this go (pixels)
      radius: Math.round((s.thickness - 1) * 0.45 * 100) / 100, // lines grown by this many pixels
    };
  },

  /* The line art at the study size (a canvas), redoing only the steps whose settings changed. */
  lines(s) {
    const { gray, w, h } = this.base;
    const p = this.params(s);
    const c = this.cache;
    const k1 = `${s.simplify}`;
    if (c.k1 !== k1) {
      c.src = s.simplify ? StudioColoringFilter.simplify(gray, w, h) : gray;
      c.k1 = k1;
      c.k2 = null;
    }
    const k2 = `${k1}|${p.sigma}`;
    if (c.k2 !== k2) {
      c.dog = StudioColoringFilter.dog(c.src, w, h, p.sigma);
      c.k2 = k2;
      c.k3 = null;
    }
    const k3 = `${k2}|${p.cut}|${p.shortest}`;
    if (c.k3 !== k3) {
      const mask = this.cut(c.dog, w, h, p.cut, p.shortest);
      let on = 0;
      for (let i = 0; i < mask.length; i++) on += mask[i];
      c.busy = on / mask.length;
      c.dist = StudioImage.distance(mask, w, h);
      c.k3 = k3;
      c.k4 = null;
    }
    const k4 = `${k3}|${p.radius}`;
    if (c.k4 !== k4) {
      c.art = this.ink(c.dist, w, h, p.radius);
      c.k4 = k4;
    }
    return c.art;
  },

  /* The same line art made at W × H pixels (for downloads), from the enlarged edge field. */
  linesAt(s, W, H) {
    const { w, h } = this.base;
    this.lines(s);
    const p = this.params(s);
    const f = W / w;
    const dog = StudioColoringFilter.resize(this.cache.dog, w, h, W, H);
    const mask = this.cut(dog, W, H, p.cut, p.shortest * f);
    return this.ink(StudioImage.distance(mask, W, H), W, H, p.radius * f);
  },

  /*
   * Line pixels: darker than around them by more than `cut`. Clean up drops the pieces whose
   * longest side is under `shortest` pixels: dots and short scratches go, long outlines stay
   * (even thin ones, which a smallest area would remove).
   */
  cut(dog, w, h, cut, shortest) {
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = dog[i] < -cut ? 1 : 0;
    if (shortest < 2) return mask;
    const { labels, list } = StudioImage.pieces(mask, w, h);
    const keep = new Uint8Array(list.length + 1);
    list.forEach((p) => { keep[p.id] = Math.max(p.x1 - p.x0 + 1, p.y1 - p.y0 + 1) >= shortest ? 1 : 0; });
    for (let i = 0; i < mask.length; i++) mask[i] = labels[i] && keep[labels[i]] ? 1 : 0;
    return mask;
  },

  /* Black lines on white: solid within `radius` of a line pixel, then soft for one more pixel. */
  ink(dist, w, h, radius) {
    const c = StudioCanvas.make(w, h);
    const ctx = StudioCanvas.context(c);
    const img = ctx.createImageData(w, h);
    const d = img.data;
    for (let i = 0, j = 0; i < dist.length; i++, j += 4) {
      const cover = Math.min(1, Math.max(0, radius + 1 - dist[i]));
      const v = 255 - Math.round(cover * 255);
      d[j] = v;
      d[j + 1] = v;
      d[j + 2] = v;
      d[j + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  },

  /* ---------- The page ---------- */

  /* Where everything goes on the page at a given resolution (pixels per inch). */
  pageLayout(s, dpi) {
    const paper = StudioPaper.size(s.paper, this.landscape(s));
    const W = StudioPaper.px(paper.w, dpi);
    const H = StudioPaper.px(paper.h, dpi);
    const m = s.margin * dpi;
    const titleSize = s.title ? (30 / 72) * dpi : 0;
    const titleH = s.title ? titleSize * 1.75 : 0;
    const gap = s.border ? 0.15 * dpi : 0;
    const boxW = Math.max(10, W - 2 * m - 2 * gap);
    const boxH = Math.max(10, H - 2 * m - titleH - 2 * gap);
    const k = Math.min(boxW / this.base.w, boxH / this.base.h);
    const aw = Math.max(1, Math.round(this.base.w * k));
    const ah = Math.max(1, Math.round(this.base.h * k));
    return {
      paper, W, H, m, dpi, titleSize, gap,
      art: { x: Math.round(m + gap + (boxW - aw) / 2), y: Math.round(m + titleH + gap + (boxH - ah) / 2), w: aw, h: ah },
    };
  },

  /* The page: white paper, the line art (or the photo), the border and the title. */
  async compose(s, L, art, { photo = false } = {}) {
    const c = StudioCanvas.make(L.W, L.H);
    const ctx = StudioCanvas.context(c);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, L.W, L.H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photo ? this.photo : art, L.art.x, L.art.y, L.art.w, L.art.h);
    if (s.border) {
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = Math.max(1, (1.5 / 72) * L.dpi);
      ctx.strokeRect(L.art.x - L.gap, L.art.y - L.gap, L.art.w + 2 * L.gap, L.art.h + 2 * L.gap);
    }
    if (s.title) {
      await StudioFonts.ready(s.font, s.title);
      const maxW = L.W - 2 * L.m;
      let size = L.titleSize;
      ctx.font = StudioFonts.css(s.font, size);
      while (ctx.measureText(s.title).width > maxW && size > L.titleSize * 0.4) {
        size *= 0.92;
        ctx.font = StudioFonts.css(s.font, size);
      }
      ctx.fillStyle = "#000000";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(s.title, L.W / 2, L.m + L.titleSize * 1.1);
    }
    return c;
  },

  async render() {
    const e = this.el;
    const s = this.s;
    const has = !!this.base;
    e.empty.hidden = has;
    e.canvas.hidden = !has;
    if (!has) return;
    const art = this.lines(s);
    const paper = StudioPaper.size(s.paper, this.landscape(s));
    const style = getComputedStyle(e.view);
    const innerW = Math.max(160, e.view.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const maxH = Math.max(260, Math.min(900, window.innerHeight * 0.75));
    const scale = Math.min(innerW / paper.w, maxH / paper.h);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const L = this.pageLayout(s, scale * dpr * StudioPaper.PT_PER_IN);
    const page = await this.compose(s, L, art, { photo: s.compare });
    const c = e.canvas;
    c.width = page.width;
    c.height = page.height;
    c.style.width = `${Math.round(page.width / dpr)}px`;
    StudioCanvas.context(c).drawImage(page, 0, 0);
    const name = (StudioPaper.sizes[s.paper] || StudioPaper.sizes.letter).label.split(" (")[0];
    const what = s.compare ? "your photo" : "the line art";
    c.setAttribute("aria-label", `Preview of the page: ${what} on ${name} paper, ${this.landscape(s) ? "wide" : "tall"}${s.title ? `, titled ${s.title}` : ""}.`);
  },

  /* ---------- Downloads ---------- */

  async download(kind) {
    const e = this.el;
    if (!this.base) return;
    const button = kind === "pdf" ? e.downloadPdf : e.downloadPng;
    await StudioUI.busy(button, e.status, async () => {
      this.read();
      const s = this.s;
      const L = this.pageLayout(s, this.DPI);
      const art = this.linesAt(s, L.art.w, L.art.h);
      const page = await this.compose(s, L, art);
      const name = `${this.name}-coloring-page`;
      if (kind === "pdf") {
        const pdf = StudioPDF.create({ title: s.title || "Coloring page" });
        await pdf.addPage({
          width: L.paper.w,
          height: L.paper.h,
          images: [{ canvas: page, x: 0, y: 0, w: L.paper.w, h: L.paper.h, format: "lossless", gray: true }],
        });
        StudioDownload.save(await pdf.blob(), `${name}.pdf`);
        this.say("Your coloring page PDF is ready. Print it at 100% (actual size).", "done");
      } else {
        const png = await StudioCanvas.toBlob(page, "image/png");
        StudioDownload.save(await StudioColoringPNG.withDpi(png, this.DPI), `${name}.png`);
        this.say(`Your coloring page PNG is ready: ${L.W} × ${L.H} pixels at ${this.DPI} dpi.`, "done");
      }
    }, kind === "pdf" ? "Making your PDF…" : "Making your PNG…");
  },
};

const StudioColoringFilter = {
  /* Lightness (0-255) stretched so the darkest 1% turns black and the lightest 1% white. */
  levels(gray) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i] | 0] += 1;
    const find = (share) => {
      let seen = 0;
      for (let v = 0; v < 256; v++) {
        seen += hist[v];
        if (seen >= gray.length * share) return v;
      }
      return 255;
    };
    const lo = find(0.01);
    const hi = find(0.99);
    const out = new Float32Array(gray.length);
    if (hi - lo < 16) {
      out.set(gray);
      return out;
    }
    const k = 255 / (hi - lo);
    for (let i = 0; i < gray.length; i++) out[i] = Math.min(255, Math.max(0, (gray[i] - lo) * k));
    return out;
  },

  /*
   * Busy textures smoothed into flat patches while edges stay sharp: a Kuwahara filter, a soft
   * blur (so its square windows don't leave boxy marks) and a smaller Kuwahara filter.
   */
  simplify(src, w, h) {
    const k = Math.max(w, h) / 1200;
    const first = this.kuwahara(src, w, h, Math.max(2, Math.round(6 * k)));
    return this.kuwahara(StudioImage.blur(first, w, h, 1.5 * k), w, h, Math.max(2, Math.round(4 * k)));
  },

  /*
   * Kuwahara filter: each pixel takes the average of whichever of the four squares touching it
   * (r pixels on a side) varies least. Summed area tables make every square cost the same.
   */
  kuwahara(src, w, h, r) {
    const W = w + 1;
    const s1 = new Float64Array(W * (h + 1));
    const s2 = new Float64Array(W * (h + 1));
    for (let y = 0; y < h; y++) {
      let a = 0;
      let b = 0;
      for (let x = 0; x < w; x++) {
        const v = src[y * w + x];
        a += v;
        b += v * v;
        s1[(y + 1) * W + x + 1] = s1[y * W + x + 1] + a;
        s2[(y + 1) * W + x + 1] = s2[y * W + x + 1] + b;
      }
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const ya = Math.max(0, y - r);
      const yb = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        const xa = Math.max(0, x - r);
        const xb = Math.min(w - 1, x + r);
        let bestVar = Infinity;
        let bestMean = src[y * w + x];
        for (let q = 0; q < 4; q++) {
          const x0 = q & 1 ? x : xa;
          const x1 = q & 1 ? xb : x;
          const y0 = q & 2 ? y : ya;
          const y1 = q & 2 ? yb : y;
          const n = (x1 - x0 + 1) * (y1 - y0 + 1);
          const i00 = y0 * W + x0;
          const i01 = y0 * W + x1 + 1;
          const i10 = (y1 + 1) * W + x0;
          const i11 = (y1 + 1) * W + x1 + 1;
          const mean = (s1[i11] - s1[i01] - s1[i10] + s1[i00]) / n;
          const v = (s2[i11] - s2[i01] - s2[i10] + s2[i00]) / n - mean * mean;
          if (v < bestVar) {
            bestVar = v;
            bestMean = mean;
          }
        }
        out[y * w + x] = bestMean;
      }
    }
    return out;
  },

  /* Difference of Gaussians (a blur minus a 1.6 times bigger blur): negative on the dark side of edges. */
  dog(src, w, h, sigma) {
    const a = StudioImage.blur(src, w, h, sigma);
    const b = StudioImage.blur(src, w, h, sigma * 1.6);
    for (let i = 0; i < a.length; i++) a[i] -= b[i];
    return a;
  },

  /* A w × h field resized smoothly to W × H (bilinear, pixel centers lined up). */
  resize(src, w, h, W, H) {
    const out = new Float32Array(W * H);
    const xs0 = new Int32Array(W);
    const xs1 = new Int32Array(W);
    const xt = new Float32Array(W);
    for (let X = 0; X < W; X++) {
      const fx = Math.min(w - 1, Math.max(0, ((X + 0.5) * w) / W - 0.5));
      xs0[X] = Math.floor(fx);
      xs1[X] = Math.min(w - 1, xs0[X] + 1);
      xt[X] = fx - xs0[X];
    }
    for (let Y = 0; Y < H; Y++) {
      const fy = Math.min(h - 1, Math.max(0, ((Y + 0.5) * h) / H - 0.5));
      const y0 = Math.floor(fy);
      const y1 = Math.min(h - 1, y0 + 1);
      const ty = fy - y0;
      const r0 = y0 * w;
      const r1 = y1 * w;
      const row = Y * W;
      for (let X = 0; X < W; X++) {
        const t = xt[X];
        const top = src[r0 + xs0[X]] + (src[r0 + xs1[X]] - src[r0 + xs0[X]]) * t;
        const bottom = src[r1 + xs0[X]] + (src[r1 + xs1[X]] - src[r1 + xs0[X]]) * t;
        out[row + X] = top + (bottom - top) * ty;
      }
    }
    return out;
  },
};

const StudioColoringPNG = {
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
