/*
 * Sticker Sheet (divyaduraisamy.org/studio/stickers/): pictures in, a sheet of stickers to print, with
 * cut lines for scissors or a cutting machine. Plain JavaScript, no libraries; uses studio-core.js.
 * Everything runs in the visitor's browser: pictures are never uploaded.
 *
 * Sizes are kept in PDF points (72 to an inch) and shown in inches (Letter) or centimeters (A4).
 * A sticker's width is its width at the cut line (for a circle, the circle's width).
 *
 *   Pictures   each is kept at most 2400 pixels across (8 inches at 300 dpi). One without see through
 *              pixels can have its white background removed: a flood fill from its edges over pixels
 *              close to white, with soft edges. See through margins are trimmed off.
 *   Cut lines  "Follow the shape": the picture's outline (where it's at least half solid) grown by the
 *              border with round corners, holes filled, outer outline only, simplified and smoothed.
 *              Or a rectangle, rounded rectangle or circle around the drawing and its border.
 *   Layout     tallest stickers first, left to right in rows, filling gaps in earlier rows before
 *              starting a new row or page; each page's stickers are centered across it.
 *   Downloads  PDF: each page as one 300 dpi picture, with the cut lines on top as vector lines.
 *              SVG: the same cut lines in real units, one file per page. PNG: the page pictures.
 *
 * Hooks: id="t-stickers" (StudioStickers.init("t-stickers")) and the ids starting t-stickers- in stickers.html.
 */

/* Cut line paths: lists of commands ["M", x, y], ["L", x, y], ["C", x1, y1, x2, y2, x, y], ["Z"]. */
const StudioStickersPath = {
  rect(x, y, w, h) {
    return [["M", x, y], ["L", x + w, y], ["L", x + w, y + h], ["L", x, y + h], ["Z"]];
  },

  roundRect(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    const k = 0.5523 * r;
    return [
      ["M", x + r, y], ["L", x + w - r, y], ["C", x + w - r + k, y, x + w, y + r - k, x + w, y + r],
      ["L", x + w, y + h - r], ["C", x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h],
      ["L", x + r, y + h], ["C", x + r - k, y + h, x, y + h - r + k, x, y + h - r],
      ["L", x, y + r], ["C", x, y + r - k, x + r - k, y, x + r, y], ["Z"],
    ];
  },

  circle(cx, cy, r) {
    const k = 0.5523 * r;
    return [
      ["M", cx + r, cy], ["C", cx + r, cy + k, cx + k, cy + r, cx, cy + r],
      ["C", cx - k, cy + r, cx - r, cy + k, cx - r, cy], ["C", cx - r, cy - k, cx - k, cy - r, cx, cy - r],
      ["C", cx + k, cy - r, cx + r, cy - k, cx + r, cy], ["Z"],
    ];
  },

  /*
   * Closed loops of points [x0, y0, x1, y1, ...] as smooth curves through the points. Sharp turns
   * (more than `corner` radians) stay corners. The curve's direction at a point is the line from the
   * point before to the point after (as in Catmull-Rom curves, so long straight runs stay straight),
   * but each curve's handles are only a third of its own length, so a curve never loops back on
   * itself where long and short segments meet (plain Catmull-Rom curves, as in StudioTrace.pathData,
   * can: a cutting machine would cut those little loops).
   */
  fromLoops(loops, corner = 1) {
    const out = [];
    const cosCorner = Math.cos(corner);
    for (const loop of loops) {
      const n = loop.length / 2;
      if (n < 3) continue;
      const X = (i) => loop[2 * (((i % n) + n) % n)];
      const Y = (i) => loop[2 * (((i % n) + n) % n) + 1];
      // The direction of the curve at each point, none at corners.
      const tx = new Float64Array(n);
      const ty = new Float64Array(n);
      const sharp = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const ax = X(i) - X(i - 1);
        const ay = Y(i) - Y(i - 1);
        const bx = X(i + 1) - X(i);
        const by = Y(i + 1) - Y(i);
        const la = Math.hypot(ax, ay) || 1;
        const lb = Math.hypot(bx, by) || 1;
        if ((ax * bx + ay * by) / (la * lb) < cosCorner) {
          sharp[i] = 1;
          continue;
        }
        const lm = Math.hypot(ax + bx, ay + by) || 1;
        tx[i] = (ax + bx) / lm;
        ty[i] = (ay + by) / lm;
      }
      out.push(["M", X(0), Y(0)]);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x0 = X(i);
        const y0 = Y(i);
        const x1 = X(i + 1);
        const y1 = Y(i + 1);
        const third = Math.hypot(x1 - x0, y1 - y0) / 3;
        out.push(["C",
          sharp[i] ? x0 + (x1 - x0) / 3 : x0 + tx[i] * third,
          sharp[i] ? y0 + (y1 - y0) / 3 : y0 + ty[i] * third,
          sharp[j] ? x1 - (x1 - x0) / 3 : x1 - tx[j] * third,
          sharp[j] ? y1 - (y1 - y0) / 3 : y1 - ty[j] * third,
          x1, y1]);
      }
      out.push(["Z"]);
    }
    return out;
  },

  /* The same path with every point moved by fn(x, y) → [x, y]. */
  map(path, fn) {
    return path.map((c) => {
      if (c[0] === "Z") return c;
      const out = [c[0]];
      for (let i = 1; i < c.length; i += 2) out.push(...fn(c[i], c[i + 1]));
      return out;
    });
  },

  /* SVG path data, every coordinate times `scale`. */
  svg(path, scale = 1, digits = 3) {
    const f = (v) => +(v * scale).toFixed(digits);
    return path.map((c) => c[0] + c.slice(1).map(f).join(" ")).join("");
  },

  /* PDF path operators for a page `height` points tall (PDF measures y from the bottom). */
  pdf(path, height) {
    const n = (v) => +v.toFixed(3);
    const y = (v) => n(height - v);
    return path.map((c) => {
      if (c[0] === "M") return `${n(c[1])} ${y(c[2])} m`;
      if (c[0] === "L") return `${n(c[1])} ${y(c[2])} l`;
      if (c[0] === "C") return `${n(c[1])} ${y(c[2])} ${n(c[3])} ${y(c[4])} ${n(c[5])} ${y(c[6])} c`;
      return "h";
    }).join(" ");
  },
};

/* PNG files that know their print size. */
const StudioStickersPNG = {
  /* The PNG with a pHYs chunk (pixels per meter) after its header, so apps print it at `dpi`. */
  async withDpi(blob, dpi) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const type = (at) => String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (bytes.length < 33 || type(8) !== "IHDR") return blob;
    // Leave it alone if it already says.
    for (let at = 8; at + 8 <= bytes.length;) {
      const t = type(at);
      if (t === "pHYs") return blob;
      if (t === "IDAT" || t === "IEND") break;
      at += 12 + ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]);
    }
    const chunk = new Uint8Array(21);
    const view = new DataView(chunk.buffer);
    const ppm = Math.round(dpi / 0.0254);
    view.setUint32(0, 9);
    chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
    view.setUint32(8, ppm);
    view.setUint32(12, ppm);
    chunk[16] = 1; // per meter
    view.setUint32(17, StudioZip.crc32(chunk.subarray(4, 17)));
    return new Blob([bytes.subarray(0, 33), chunk, bytes.subarray(33)], { type: "image/png" });
  },
};

const StudioStickers = {
  ART_SIDE: 2400,      // pictures are kept at most this many pixels across
  MASK_SIDE: 700,      // outlines are worked out on a copy about this big
  DPI: 300,            // print resolution of the PDF and PNG
  BLEED: 1.5,          // points a colored border reaches past its cut line, in case a cut is a little off
  CUT_COLOR: "#737373",
  UNITS: {
    in: {
      label: "in", pt: 72,
      width: { min: 0.5, step: 0.1, value: 2 },
      margin: { min: 0.2, max: 1, step: 0.05, value: 0.4 },
      gap: { min: 0, max: 0.5, step: 0.05, value: 0.15 },
      border: { min: 0.03, max: 0.4, step: 0.01, value: 0.12 },
      offset: { min: 0, max: 0.2, step: 0.01, value: 0 },
    },
    cm: {
      label: "cm", pt: 72 / 2.54,
      width: { min: 1.5, step: 0.5, value: 5 },
      margin: { min: 0.5, max: 2.5, step: 0.1, value: 1 },
      gap: { min: 0, max: 1.2, step: 0.1, value: 0.4 },
      border: { min: 0.1, max: 1, step: 0.05, value: 0.3 },
      offset: { min: 0, max: 0.5, step: 0.05, value: 0 },
    },
  },

  root: null,
  els: {},
  state: null,
  timer: 0,

  init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced) return;
    root.dataset.enhanced = "true";
    this.root = root;
    const $ = (name) => root.querySelector(`#${id}-${name}`);
    this.els = {
      drop: $("drop"), list: $("list"),
      borderOn: $("border-on"), borderOff: $("border-off"), borderOptions: $("border-options"),
      borderWidth: $("border-width"), borderWidthOut: $("border-width-out"), borderColor: $("border-color"),
      offsetField: $("offset-field"), offset: $("offset"), offsetOut: $("offset-out"),
      paper: $("paper"), margin: $("margin"), marginOut: $("margin-out"), gap: $("gap"), gapOut: $("gap-out"),
      pdf: $("pdf"), svg: $("svg"), png: $("png"), cuts: $("cuts"), status: $("status"), pages: $("pages"), empty: $("empty"),
    };
    StudioPaper.fillSelect(this.els.paper, ["letter", "a4"]);
    const paper = this.els.paper.value;
    const u = this.UNITS[this.unitName(paper)];
    this.state = {
      stickers: [],   // { id, name, source, opaque, white, tol, art, content, cx, cy, radius, widthPt, copies, turn, g, empty }
      nextId: 1,
      paper,
      marginPt: u.margin.value * u.pt,
      gapPt: u.gap.value * u.pt,
      border: true,
      borderPt: u.border.value * u.pt,
      borderColor: "#ffffff",
      offsetPt: 0,
      shape: "follow",
      cuts: true,
      pages: [],
    };
    this.syncUnits();
    this.syncBorder();
    this.bindEvents();
    this.update();
  },

  bindEvents() {
    const e = this.els;
    const s = this.state;
    const add = (files) => this.addFiles(files);
    StudioFiles.dropZone(e.drop, { onFiles: add, multiple: true });
    StudioSamples.attach(e.drop, { multiple: true, onFiles: add });
    StudioFiles.dropZone(e.pages, { onFiles: add, multiple: true, paste: false });
    const soon = () => this.soon();
    const slider = (input, out, key) => input.addEventListener("input", () => {
      s[key] = Number(input.value) * this.unit().pt;
      out.textContent = this.length(Number(input.value));
      soon();
    });
    slider(e.margin, e.marginOut, "marginPt");
    slider(e.gap, e.gapOut, "gapPt");
    slider(e.borderWidth, e.borderWidthOut, "borderPt");
    slider(e.offset, e.offsetOut, "offsetPt");
    [e.borderOn, e.borderOff].forEach((r) => r.addEventListener("change", () => {
      s.border = e.borderOn.checked;
      this.syncBorder();
      this.update();
    }));
    e.borderColor.addEventListener("input", () => {
      s.borderColor = e.borderColor.value;
      soon();
    });
    this.root.querySelectorAll('input[name="t-stickers-shape"]').forEach((r) => r.addEventListener("change", () => {
      if (r.checked) s.shape = r.value;
      this.update();
    }));
    e.paper.addEventListener("change", () => {
      s.paper = e.paper.value;
      this.syncUnits();
      this.renderList();
      this.update();
    });
    e.cuts.addEventListener("change", () => { s.cuts = e.cuts.checked; });
    e.pdf.addEventListener("click", () => this.downloadPdf());
    e.svg.addEventListener("click", () => this.downloadSvg());
    e.png.addEventListener("click", () => this.downloadPng());
    e.list.addEventListener("input", (ev) => this.onListInput(ev, soon));
    e.list.addEventListener("change", (ev) => this.onListChange(ev));
    e.list.addEventListener("click", (ev) => this.onListClick(ev));
    window.addEventListener("resize", StudioUI.debounce(() => { if (this.root.isConnected) this.drawPreview(); }, 250));
  },

  /* ---------- Units ---------- */

  unitName(paper) {
    return paper === "a4" ? "cm" : "in";
  },

  unit() {
    return this.UNITS[this.unitName(this.state.paper)];
  },

  /* A number for people: at most two decimals, no trailing zeros. */
  num(v) {
    return String(+(+v).toFixed(2));
  },

  length(v) {
    return `${this.num(v)} ${this.unit().label}`;
  },

  snap(v, conf) {
    const stepped = Math.round(v / conf.step) * conf.step;
    return +Math.min(conf.max ?? Infinity, Math.max(conf.min, stepped)).toFixed(4);
  },

  /* Sliders in the paper's unit (inches or centimeters), showing the current sizes. */
  syncUnits() {
    const e = this.els;
    const s = this.state;
    const u = this.unit();
    const set = (input, out, conf, key) => {
      input.min = String(conf.min);
      input.max = String(conf.max);
      input.step = String(conf.step);
      input.value = String(this.snap(s[key] / u.pt, conf));
      s[key] = Number(input.value) * u.pt;
      out.textContent = this.length(Number(input.value));
    };
    set(e.margin, e.marginOut, u.margin, "marginPt");
    set(e.gap, e.gapOut, u.gap, "gapPt");
    set(e.borderWidth, e.borderWidthOut, u.border, "borderPt");
    set(e.offset, e.offsetOut, u.offset, "offsetPt");
  },

  syncBorder() {
    const on = this.state.border;
    this.els.borderOptions.hidden = !on;
    this.els.offsetField.hidden = on;
  },

  /* ---------- Pictures ---------- */

  async addFiles(files) {
    const e = this.els;
    const s = this.state;
    StudioUI.say(e.status, files.length === 1 ? "Adding your picture…" : `Adding ${files.length} pictures…`);
    let added = 0;
    const problems = [];
    for (const file of files) {
      try {
        const pic = await StudioFiles.loadImage(file);
        await StudioUI.nextFrame();
        s.stickers.push(this.makeSticker(pic));
        added += 1;
      } catch (err) {
        problems.push(err && err.message ? err.message : `Couldn't open “${file.name}”.`);
      }
    }
    this.renderList();
    this.update();
    if (problems.length) StudioUI.say(e.status, problems.join(" "), "error");
    else if (added) this.sayLayout();
  },

  makeSticker(pic) {
    const source = StudioCanvas.fromImage(pic, this.ART_SIDE);
    const opaque = !StudioImage.hasTransparency(StudioCanvas.pixels(source));
    const u = this.unit();
    const st = {
      id: this.state.nextId++,
      name: pic.name || "sticker",
      source,
      opaque,
      white: opaque,
      tol: 30,
      widthPt: u.width.value * u.pt,
      copies: 1,
      turn: false,
    };
    this.prepareArt(st);
    return st;
  },

  /* The sticker's picture: white background removed (if chosen) and see through margins trimmed. */
  prepareArt(st) {
    const c = st.opaque && st.white ? this.removeWhite(st.source, st.tol) : st.source;
    const t = this.trim(c);
    st.cutKey = "";
    st.outline = null;
    st.scaled = null;
    st.empty = !t;
    if (t) Object.assign(st, t);
    else st.art = null;
  },

  /*
   * The picture with its white background see through: a flood fill from the edges over pixels close
   * to white (tolerance 0-100). Pixels at the edge of the filled area get soft edges, with the white
   * taken out of their color. White inside the drawing (not reached from the edges) stays.
   */
  removeWhite(src, tol) {
    const w = src.width;
    const h = src.height;
    const n = w * h;
    const d = StudioCanvas.pixels(src).data;
    const T = 12 + tol * 2.2;
    const T2 = T * T;
    const far2 = (p) => {
      const i = 4 * p;
      const r = 255 - d[i];
      const g = 255 - d[i + 1];
      const b = 255 - d[i + 2];
      return r * r + g * g + b * b;
    };
    const bg = new Uint8Array(n);
    const stack = new Int32Array(n);
    let top = 0;
    const push = (p) => {
      if (!bg[p] && far2(p) <= T2) {
        bg[p] = 1;
        stack[top++] = p;
      }
    };
    for (let x = 0; x < w; x++) {
      push(x);
      push((h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
      push(y * w);
      push(y * w + w - 1);
    }
    while (top) {
      const p = stack[--top];
      const x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < n - w) push(p + w);
    }
    const out = new ImageData(w, h);
    const o = out.data;
    o.set(d);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      if (bg[p]) {
        o[i + 3] = 0;
        continue;
      }
      const x = p % w;
      if (!((x > 0 && bg[p - 1]) || (x < w - 1 && bg[p + 1]) || (p >= w && bg[p - w]) || (p < n - w && bg[p + w]))) continue;
      const a = Math.max(0.05, Math.min(1, (Math.sqrt(far2(p)) - 0.5 * T) / (1.5 * T)));
      for (let k = 0; k < 3; k++) o[i + k] = 255 - (255 - d[i + k]) / a;
      o[i + 3] = d[i + 3] * a;
    }
    const c = StudioCanvas.make(w, h);
    c.getContext("2d").putImageData(out, 0, 0);
    return c;
  },

  /*
   * The picture without its see through margins: { art, content, cx, cy, radius } in the trimmed
   * picture's pixels. content is the box of its solid part (at least half see through counts), cx and
   * cy its center, radius the distance from there to the farthest solid pixel. null if nothing's solid.
   */
  trim(c) {
    const { data, width: w, height: h } = StudioCanvas.pixels(c);
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    const rowMin = new Int32Array(h).fill(-1);
    const rowMax = new Int32Array(h).fill(-1);
    let sx0 = w;
    let sy0 = h;
    let sx1 = -1;
    let sy1 = -1;
    for (let y = 0, i = 3; y < h; y++) {
      for (let x = 0; x < w; x++, i += 4) {
        const a = data[i];
        if (a < 8) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
        if (a < 128) continue;
        if (rowMin[y] < 0) rowMin[y] = x;
        rowMax[y] = x;
        if (x < sx0) sx0 = x;
        if (x > sx1) sx1 = x;
        if (y < sy0) sy0 = y;
        sy1 = y;
      }
    }
    if (sx1 < 0) return null;
    const art = StudioCanvas.make(x1 - x0 + 1, y1 - y0 + 1);
    art.getContext("2d").drawImage(c, -x0, -y0);
    const content = { x0: sx0 - x0, y0: sy0 - y0, x1: sx1 - x0 + 1, y1: sy1 - y0 + 1 };
    const cx = (content.x0 + content.x1) / 2;
    const cy = (content.y0 + content.y1) / 2;
    let r2 = 0;
    for (let y = sy0; y <= sy1; y++) {
      if (rowMin[y] < 0) continue;
      const dy = Math.max(Math.abs(y - y0 - cy), Math.abs(y + 1 - y0 - cy));
      const dx = Math.max(Math.abs(rowMin[y] - x0 - cx), Math.abs(rowMax[y] + 1 - x0 - cx));
      r2 = Math.max(r2, dx * dx + dy * dy);
    }
    return { art, content, cx, cy, radius: Math.sqrt(r2) };
  },

  /* ---------- The sticker list ---------- */

  renderList() {
    const u = this.unit();
    const esc = StudioUI.escape;
    this.els.list.innerHTML = this.state.stickers.map((st) => `
      <li class="t-stickers__item" data-id="${st.id}">
        <div class="t-stickers__thumb"><canvas aria-hidden="true"></canvas></div>
        <div class="t-stickers__body">
          <p class="t-stickers__name" title="${esc(st.name)}">${esc(st.name)}</p>
          <div class="t-row t-stickers__nums">
            <div class="t-field">
              <label for="t-stickers-w-${st.id}">Width (${u.label})</label>
              <input type="number" id="t-stickers-w-${st.id}" data-k="width" min="${u.width.min}" step="${u.width.step}" value="${this.num(st.widthPt / u.pt)}" inputmode="decimal" aria-describedby="t-stickers-size-${st.id}">
            </div>
            <div class="t-field">
              <label for="t-stickers-n-${st.id}">Copies</label>
              <input type="number" id="t-stickers-n-${st.id}" data-k="copies" min="1" max="200" step="1" value="${st.copies}" inputmode="numeric">
            </div>
          </div>
          <p class="t-hint" id="t-stickers-size-${st.id}"></p>
          ${st.opaque ? `<div class="t-stickers__white">
            <label class="t-check"><input type="checkbox" id="t-stickers-white-${st.id}" data-k="white"${st.white ? " checked" : ""}><span>Remove white background</span></label>
            <div class="t-field" data-tol${st.white ? "" : " hidden"}>
              <label for="t-stickers-tol-${st.id}">How much white to remove</label>
              <div class="t-range">
                <input type="range" id="t-stickers-tol-${st.id}" data-k="tol" min="0" max="100" step="1" value="${st.tol}">
                <output for="t-stickers-tol-${st.id}">${st.tol}</output>
              </div>
            </div>
          </div>` : ""}
          <div class="t-actions">
            <button type="button" class="t-btn t-btn--small" data-k="turn" aria-pressed="${st.turn}" aria-label="Turn ${esc(st.name)} 90°">Turn 90°</button>
            <button type="button" class="t-btn t-btn--small t-btn--quiet" data-k="remove" aria-label="Remove ${esc(st.name)}">Remove</button>
          </div>
        </div>
      </li>`).join("");
    this.state.stickers.forEach((st) => this.drawThumb(st));
  },

  drawThumb(st) {
    const li = this.els.list.querySelector(`li[data-id="${st.id}"]`);
    const c = li && li.querySelector("canvas");
    if (!c) return;
    const art = st.art || st.source;
    const k = Math.min(1, 176 / Math.max(art.width, art.height));
    c.width = Math.max(1, Math.round(art.width * k));
    c.height = Math.max(1, Math.round(art.height * k));
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    if (st.art) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(st.art, 0, 0, c.width, c.height);
    }
  },

  stickerFor(el) {
    const li = el.closest("li[data-id]");
    return li ? this.state.stickers.find((st) => st.id === Number(li.dataset.id)) : null;
  },

  onListInput(ev, soon) {
    const t = ev.target;
    const st = this.stickerFor(t);
    if (!st) return;
    const k = t.dataset.k;
    if (k === "width") {
      const v = parseFloat(t.value);
      if (Number.isFinite(v) && v > 0) {
        st.widthPt = this.clampWidth(v * this.unit().pt);
        soon();
      }
    } else if (k === "copies") {
      const v = parseInt(t.value, 10);
      if (Number.isFinite(v) && v >= 1) {
        st.copies = Math.min(200, v);
        soon();
      }
    } else if (k === "tol") {
      st.tol = Number(t.value);
      const out = t.parentElement.querySelector("output");
      if (out) out.textContent = t.value;
      clearTimeout(st.timer);
      st.timer = setTimeout(() => {
        this.prepareArt(st);
        this.drawThumb(st);
        this.update();
      }, 250);
    }
  },

  onListChange(ev) {
    const t = ev.target;
    const st = this.stickerFor(t);
    if (!st) return;
    const k = t.dataset.k;
    if (k === "width") t.value = this.num(st.widthPt / this.unit().pt);
    else if (k === "copies") t.value = String(st.copies);
    else if (k === "white") {
      st.white = t.checked;
      const tol = t.closest(".t-stickers__white").querySelector("[data-tol]");
      if (tol) tol.hidden = !st.white;
      this.prepareArt(st);
      this.drawThumb(st);
      this.update();
    }
  },

  onListClick(ev) {
    const b = ev.target.closest("button[data-k]");
    const st = b && this.stickerFor(b);
    if (!st) return;
    const s = this.state;
    if (b.dataset.k === "turn") {
      st.turn = !st.turn;
      b.setAttribute("aria-pressed", String(st.turn));
      this.update();
    } else if (b.dataset.k === "remove") {
      const index = s.stickers.indexOf(st);
      s.stickers.splice(index, 1);
      this.renderList();
      this.update();
      // Keep the keyboard where it was: the next sticker's Remove button, or the file picker.
      const buttons = this.els.list.querySelectorAll('button[data-k="remove"]');
      const next = buttons[Math.min(index, buttons.length - 1)];
      (next || this.root.querySelector("#t-stickers-file")).focus();
      StudioUI.say(this.els.status, `Removed “${st.name}”. ${this.layoutWords()}`);
    }
  },

  clampWidth(pt) {
    const s = this.state;
    const u = this.unit();
    const page = StudioPaper.size(s.paper);
    const most = Math.max(page.w, page.h) - 2 * s.marginPt;
    return Math.max(u.width.min * u.pt, Math.min(most, pt));
  },

  /* ---------- Sizes and cut lines ---------- */

  /*
   * A sticker's size and where its picture goes, for a width W (points) at the cut line:
   * { W, H, k (points per picture pixel), ox, oy (where the picture's corner goes), b (border) }.
   */
  geometry(st, W) {
    const s = this.state;
    const b = s.border ? s.borderPt : s.offsetPt;
    W = Math.max(W, 2 * b + 10);
    const c = st.content;
    if (s.shape === "circle") {
      const k = (W / 2 - b) / Math.max(1, st.radius);
      return { W, H: W, k, ox: W / 2 - st.cx * k, oy: W / 2 - st.cy * k, b };
    }
    const k = (W - 2 * b) / Math.max(1, c.x1 - c.x0);
    return { W, H: (c.y1 - c.y0) * k + 2 * b, k, ox: b - c.x0 * k, oy: b - c.y0 * k, b };
  },

  /* The geometry, made smaller if the sticker doesn't fit in aw × ah points. */
  fitGeometry(st, aw, ah) {
    let W = st.widthPt;
    let g = this.geometry(st, W);
    let shrunk = false;
    for (let i = 0; i < 5; i++) {
      const f = Math.min(aw / (st.turn ? g.H : g.W), ah / (st.turn ? g.W : g.H));
      if (f >= 1) break;
      W *= f * 0.999;
      g = this.geometry(st, W);
      shrunk = true;
    }
    g.shrunk = shrunk;
    return g;
  },

  /*
   * The outline of a sticker's picture grown by the border, in picture pixels: worked out on a copy
   * about MASK_SIDE pixels across (with room for the border), traced and simplified. Kept until the
   * border in picture pixels changes.
   */
  outline(st, g) {
    const grow = g.b / g.k;
    const aw = st.art.width;
    const ah = st.art.height;
    const ms = Math.min(1, this.MASK_SIDE / (Math.max(aw, ah) + 2 * grow));
    const key = `${ms.toFixed(5)}|${grow.toFixed(3)}`;
    if (st.outline && st.outline.key === key) return st.outline.loops;
    const pad = Math.ceil(grow * ms) + 3;
    const mw = Math.ceil(aw * ms) + 2 * pad;
    const mh = Math.ceil(ah * ms) + 2 * pad;
    const c = StudioCanvas.make(mw, mh);
    const ctx = StudioCanvas.context(c, true);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(st.art, pad, pad, aw * ms, ah * ms);
    let mask = StudioImage.alphaMask(ctx.getImageData(0, 0, mw, mh), 128);
    mask = StudioImage.fillHoles(StudioImage.grow(mask, mw, mh, grow * ms), mw, mh);
    let loops = StudioTrace.outer(StudioTrace.loops(StudioImage.blur(mask, mw, mh, 0.8), mw, mh, 0.5));
    const biggest = loops.reduce((m, l) => Math.max(m, Math.abs(StudioTrace.area(l))), 0);
    loops = loops
      .filter((l) => Math.abs(StudioTrace.area(l)) >= Math.max(6, biggest * 0.002))
      .map((l) => StudioTrace.simplify(l, 0.5).map((v) => (v - pad) / ms));
    st.outline = { key, loops };
    return loops;
  },

  /* A sticker's cut line in its own points (0, 0 at its top left corner). */
  cutFor(st, g) {
    const s = this.state;
    const key = `${s.shape}|${g.W.toFixed(3)}|${g.H.toFixed(3)}|${g.b.toFixed(3)}`;
    if (st.cutKey === key) return st.cut;
    const P = StudioStickersPath;
    let path;
    if (s.shape === "rect") path = P.rect(0, 0, g.W, g.H);
    else if (s.shape === "round") path = P.roundRect(0, 0, g.W, g.H, Math.min(g.W, g.H) * 0.12);
    else if (s.shape === "circle") path = P.circle(g.W / 2, g.H / 2, g.W / 2);
    else path = P.fromLoops(this.outline(st, g).map((loop) => loop.map((v, i) => (i % 2 ? g.oy + v * g.k : g.ox + v * g.k))));
    st.cutKey = key;
    st.cut = path;
    return path;
  },

  /* A placed sticker's cut line in page points. */
  placedCut(it) {
    const g = it.g;
    const move = it.turn ? (x, y) => [it.x + g.H - y, it.y + x] : (x, y) => [it.x + x, it.y + y];
    return StudioStickersPath.map(this.cutFor(it.st, g), move);
  },

  /* ---------- Layout ---------- */

  /* Pages of placed stickers: [{ items: [{ st, g, x, y, w, h, turn }] }], positions in page points. */
  layout() {
    const s = this.state;
    const page = StudioPaper.size(s.paper);
    const aw = page.w - 2 * s.marginPt;
    const ah = page.h - 2 * s.marginPt;
    const gap = s.gapPt;
    const items = [];
    for (const st of s.stickers) {
      st.g = null;
      if (!st.art) continue;
      st.g = this.fitGeometry(st, aw, ah);
      const w = st.turn ? st.g.H : st.g.W;
      const h = st.turn ? st.g.W : st.g.H;
      for (let i = 0; i < st.copies; i++) items.push({ st, g: st.g, w, h, turn: st.turn });
    }
    items.sort((a, b) => b.h - a.h);
    const pages = [];
    const fits = (sh, it) => it.h <= sh.h + 0.01 && sh.x + it.w <= aw + 0.01;
    for (const it of items) {
      let placed = false;
      for (const p of pages) {
        const sh = p.shelves.find((one) => fits(one, it));
        if (sh) {
          Object.assign(it, { x: sh.x, y: sh.y });
          sh.x += it.w + gap;
          placed = true;
        } else {
          const y = p.bottom + gap;
          if (y + it.h <= ah + 0.01) {
            p.shelves.push({ y, h: it.h, x: it.w + gap });
            p.bottom = y + it.h;
            Object.assign(it, { x: 0, y });
            placed = true;
          }
        }
        if (placed) {
          p.items.push(it);
          break;
        }
      }
      if (!placed) {
        Object.assign(it, { x: 0, y: 0 });
        pages.push({ items: [it], shelves: [{ y: 0, h: it.h, x: it.w + gap }], bottom: it.h });
      }
    }
    // Center each page's stickers across it, inside the margins.
    return pages.map((p) => {
      const right = p.items.reduce((m, it) => Math.max(m, it.x + it.w), 0);
      const dx = s.marginPt + Math.max(0, (aw - right) / 2);
      p.items.forEach((it) => {
        it.x += dx;
        it.y += s.marginPt;
      });
      return { items: p.items };
    });
  },

  /* ---------- Drawing pages ---------- */

  /* A sticker's picture at the size it's printed (one careful resize, reused for every copy). */
  scaledArt(st, g, k) {
    const w = Math.max(1, Math.round(st.art.width * g.k * k));
    const h = Math.max(1, Math.round(st.art.height * g.k * k));
    if (w >= st.art.width * 0.7) return st.art;
    if (st.scaled && st.scaled.width === w && st.scaled.height === h) return st.scaled;
    let cur = st.art;
    while (cur.width / 2 >= w) {
      const half = StudioCanvas.make(cur.width / 2, cur.height / 2);
      const ctx = half.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(cur, 0, 0, half.width, half.height);
      cur = half;
    }
    const out = StudioCanvas.make(w, h);
    const ctx = out.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, w, h);
    st.scaled = out;
    return out;
  },

  /* One page at `dpi` on a canvas (a new one, or `target`): white paper, borders, pictures and
     (if asked) dashed cut lines. */
  drawPage(page, dpi, { cutLines = false } = {}, target = null) {
    const s = this.state;
    const size = StudioPaper.size(s.paper);
    const k = dpi / 72;
    const c = target || StudioCanvas.make(1, 1);
    c.width = Math.max(1, Math.round(size.w * k));
    c.height = Math.max(1, Math.round(size.h * k));
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const bleed = Math.min(this.BLEED, s.gapPt / 2);
    for (const it of page.items) {
      const { st, g } = it;
      ctx.save();
      ctx.scale(k, k);
      ctx.translate(it.x, it.y);
      if (it.turn) {
        ctx.translate(g.H, 0);
        ctx.rotate(Math.PI / 2);
      }
      if (s.border) {
        const shape = new Path2D(StudioStickersPath.svg(this.cutFor(st, g)));
        ctx.fillStyle = s.borderColor;
        ctx.fill(shape);
        if (bleed > 0) {
          ctx.lineWidth = 2 * bleed;
          ctx.lineJoin = "round";
          ctx.strokeStyle = s.borderColor;
          ctx.stroke(shape);
        }
      }
      ctx.drawImage(this.scaledArt(st, g, k), g.ox, g.oy, st.art.width * g.k, st.art.height * g.k);
      ctx.restore();
    }
    if (cutLines) {
      ctx.save();
      ctx.scale(k, k);
      ctx.strokeStyle = this.CUT_COLOR;
      ctx.lineWidth = 0.6;
      ctx.lineJoin = "round";
      ctx.setLineDash([4, 3]);
      for (const it of page.items) ctx.stroke(new Path2D(StudioStickersPath.svg(this.placedCut(it))));
      ctx.restore();
    }
    return c;
  },

  /* ---------- Updating ---------- */

  /* Update in a moment (after a slider stops moving, for example). */
  soon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.update(), 150);
  },

  update() {
    // A waiting update isn't needed any more (and would replace a message that was just shown).
    clearTimeout(this.timer);
    const s = this.state;
    s.pages = this.layout();
    this.drawPreview();
    this.updateSizes();
    this.updateButtons();
    this.sayLayout();
  },

  updateButtons() {
    const none = !this.state.pages.length;
    this.els.pdf.disabled = none;
    this.els.svg.disabled = none;
    this.els.png.disabled = none;
  },

  drawPreview() {
    const s = this.state;
    const e = this.els;
    e.empty.hidden = s.pages.length > 0;
    const figs = [...e.pages.querySelectorAll(".t-stickers__page")];
    while (figs.length > s.pages.length) figs.pop().remove();
    while (figs.length < s.pages.length) {
      const f = document.createElement("figure");
      f.className = "t-stickers__page";
      f.innerHTML = '<canvas class="t-paper" role="img"></canvas><figcaption></figcaption>';
      e.pages.appendChild(f);
      figs.push(f);
    }
    if (!s.pages.length) return;
    const size = StudioPaper.size(s.paper);
    const shown = Math.min(e.pages.clientWidth || 576, 576);
    const dpi = Math.max(60, Math.min(200, (shown * (window.devicePixelRatio || 1)) / (size.w / 72)));
    s.pages.forEach((page, i) => {
      const canvas = figs[i].querySelector("canvas");
      this.drawPage(page, dpi, { cutLines: true }, canvas);
      const count = page.items.length;
      canvas.setAttribute("aria-label", `Page ${i + 1} of ${s.pages.length}, ${count === 1 ? "1 sticker" : `${count} stickers`}, with dashed cut lines`);
      const caption = figs[i].querySelector("figcaption");
      caption.hidden = s.pages.length < 2;
      caption.textContent = `Page ${i + 1} of ${s.pages.length}`;
    });
  },

  updateSizes() {
    const u = this.unit();
    this.state.stickers.forEach((st) => {
      const el = this.els.list.querySelector(`#t-stickers-size-${st.id}`);
      if (!el) return;
      el.classList.toggle("t-stickers__note", !!st.empty);
      if (st.empty) el.textContent = "Nothing is left to print. Try removing less white.";
      else if (st.g) el.textContent = `${this.num(st.g.W / u.pt)} × ${this.num(st.g.H / u.pt)} ${u.label} at the cut line${st.g.shrunk ? ", made smaller to fit the page" : ""}.`;
    });
  },

  layoutWords() {
    const s = this.state;
    const count = s.pages.reduce((n, p) => n + p.items.length, 0);
    if (!count) return s.stickers.length ? "Nothing to print yet." : "";
    const pages = s.pages.length;
    return `${count === 1 ? "1 sticker" : `${count} stickers`} on ${pages === 1 ? "1 page" : `${pages} pages`}.`;
  },

  sayLayout() {
    const s = this.state;
    let text = this.layoutWords();
    const shrunk = s.stickers.filter((st) => st.g && st.g.shrunk).map((st) => `“${st.name}”`);
    if (shrunk.length) text += ` Made smaller to fit the page: ${shrunk.join(", ")}.`;
    const empty = s.stickers.filter((st) => st.empty).map((st) => `“${st.name}”`);
    if (empty.length) text += ` Nothing left after removing the white background: ${empty.join(", ")}. Try removing less.`;
    StudioUI.say(this.els.status, text.trim(), empty.length ? "error" : "");
  },

  /* ---------- Downloads ---------- */

  pageWords(n) {
    return n === 1 ? "1 page" : `${n} pages`;
  },

  /* The PDF's cut lines for one page: dashed grey vector lines. */
  pdfCuts(page, height) {
    const paths = page.items.map((it) => `${StudioStickersPath.pdf(this.placedCut(it), height)} S`);
    return `q 0.45 0.45 0.45 RG 0.6 w [4 3] 0 d 0 J 1 j\n${paths.join("\n")}\nQ`;
  },

  async downloadPdf() {
    const s = this.state;
    const e = this.els;
    this.update();
    if (!s.pages.length) return;
    await StudioUI.busy(e.pdf, e.status, async () => {
      const size = StudioPaper.size(s.paper);
      const pdf = StudioPDF.create({ title: "Sticker sheet" });
      for (let i = 0; i < s.pages.length; i++) {
        StudioUI.say(e.status, `Making page ${i + 1} of ${s.pages.length}…`);
        await StudioUI.nextFrame();
        const canvas = this.drawPage(s.pages[i], this.DPI);
        const cuts = s.cuts ? this.pdfCuts(s.pages[i], size.h) : "";
        await pdf.addPage({
          width: size.w,
          height: size.h,
          images: [{ canvas, x: 0, y: 0, w: size.w, h: size.h, format: "lossless" }],
          marks: cuts ? { toString: () => cuts } : null,
        });
      }
      StudioDownload.save(await pdf.blob(), "sticker-sheet.pdf");
      StudioUI.say(e.status, `Downloaded your sticker sheet as a PDF (${this.pageWords(s.pages.length)}). Print it at 100%.`, "done");
    });
    this.updateButtons();
  },

  /* One page's cut lines as an SVG in real units: inches for Letter, millimeters for A4. */
  pageSvg(page) {
    const s = this.state;
    const size = StudioPaper.size(s.paper);
    const metric = s.paper === "a4";
    const per = metric ? 25.4 / 72 : 1 / 72; // units per point
    const paths = page.items.map((it) => ({
      d: StudioStickersPath.svg(this.placedCut(it), per, metric ? 3 : 4),
      stroke: "#ff0000",
      strokeWidth: metric ? 0.25 : 0.01,
    }));
    return StudioTrace.svg(paths, size.w * per, size.h * per, { units: metric ? "mm" : "in", title: "Sticker cut lines" });
  },

  async downloadSvg() {
    const s = this.state;
    const e = this.els;
    this.update();
    if (!s.pages.length) return;
    await StudioUI.busy(e.svg, e.status, async () => {
      const many = s.pages.length > 1;
      const files = s.pages.map((page, i) => ({
        name: many ? `sticker-sheet-cut-lines-page-${i + 1}.svg` : "sticker-sheet-cut-lines.svg",
        blob: new Blob([this.pageSvg(page)], { type: "image/svg+xml" }),
      }));
      await this.saveFiles(files, "sticker-sheet-cut-lines.zip");
      StudioUI.say(e.status, many ? `Downloaded the cut lines: ${files.length} SVG files, one per page, in a ZIP.` : "Downloaded the cut lines as an SVG.", "done");
    });
    this.updateButtons();
  },

  async downloadPng() {
    const s = this.state;
    const e = this.els;
    this.update();
    if (!s.pages.length) return;
    await StudioUI.busy(e.png, e.status, async () => {
      const many = s.pages.length > 1;
      const files = [];
      for (let i = 0; i < s.pages.length; i++) {
        StudioUI.say(e.status, `Making page ${i + 1} of ${s.pages.length}…`);
        await StudioUI.nextFrame();
        const canvas = this.drawPage(s.pages[i], this.DPI, { cutLines: s.cuts });
        const blob = await StudioStickersPNG.withDpi(await StudioCanvas.toBlob(canvas, "image/png"), this.DPI);
        files.push({ name: many ? `sticker-sheet-page-${i + 1}.png` : "sticker-sheet.png", blob });
      }
      await this.saveFiles(files, "sticker-sheet-pages.zip");
      StudioUI.say(e.status, many ? `Downloaded ${files.length} pages as PNG pictures in a ZIP.` : "Downloaded the page as a PNG picture.", "done");
    });
    this.updateButtons();
  },

  /* One file as it is, several in a ZIP. */
  async saveFiles(files, zipName) {
    if (files.length === 1) {
      StudioDownload.save(files[0].blob, files[0].name);
      return;
    }
    const zip = StudioZip.create();
    files.forEach((f) => zip.add(f.name, f.blob));
    StudioDownload.save(await zip.blob(), zipName);
  },
};
