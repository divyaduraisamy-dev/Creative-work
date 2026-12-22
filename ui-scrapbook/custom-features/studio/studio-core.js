/*
 * Studio core: the pieces every Studio tool shares (divyaduraisamy.org/studio/).
 * Plain JavaScript, no libraries. Everything runs in the visitor's browser: pictures are never uploaded.
 *
 *   StudioData      what the page passes in (<script type="application/json" id="t-data">): the fonts
 *   StudioPaper     paper sizes in PDF points (72 per inch) and unit conversions
 *   StudioFiles     drop zones, file pickers and pasting; turning a file into a picture
 *   StudioCanvas    making canvases, drawing a picture to fit or fill a box, saving canvases as files
 *   StudioImage     pixel work on masks: grey, threshold, blur, distance, grow and shrink, pieces
 *   StudioTrace     the outlines of a mask as smooth SVG paths
 *   StudioPDF       writes PDF files from canvases, plus lines and small labels for cut and fold marks
 *   StudioZip       writes ZIP files (several downloads in one)
 *   StudioFonts     the handwriting fonts (loaded before any text is drawn on a canvas)
 *   StudioStore     keeps work in this browser (IndexedDB) for the next visit
 *   StudioUI        small helpers: sliders that show their value, status messages, busy buttons
 *   StudioDownload  saves a file to the visitor's computer
 *
 * A "picture" is { image, width, height, name }: image is anything canvas drawImage accepts.
 * A "mask" is a Uint8Array of 0/1, one per pixel, row by row (width × height).
 */

const StudioData = {
  data: null,

  get() {
    if (!this.data) {
      const el = document.getElementById("t-data");
      try { this.data = el ? JSON.parse(el.textContent) : {}; } catch (e) { this.data = {}; }
    }
    return this.data;
  },
};

const StudioPaper = {
  PT_PER_IN: 72,
  PT_PER_MM: 72 / 25.4,

  sizes: {
    letter: { w: 612, h: 792, label: "Letter (8.5 × 11 in)" },
    a4: { w: 595.28, h: 841.89, label: "A4 (210 × 297 mm)" },
    tabloid: { w: 792, h: 1224, label: "Tabloid (11 × 17 in)" },
    a3: { w: 841.89, h: 1190.55, label: "A3 (297 × 420 mm)" },
  },

  /* { w, h } in points; landscape swaps them. */
  size(name, landscape = false) {
    const s = this.sizes[name] || this.sizes.letter;
    return landscape ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
  },

  /* Points to pixels at a print resolution (dots per inch). */
  px(points, dpi) {
    return Math.max(1, Math.round((points / 72) * dpi));
  },

  /* Letter in the Americas and the Philippines, A4 elsewhere (from the browser's language). */
  guess() {
    const region = ((navigator.language || "en-US").split("-")[1] || "US").toUpperCase();
    return ["US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "PR", "CR", "PA", "SV", "DO"].includes(region) ? "letter" : "a4";
  },

  /* Fill a <select> with the paper sizes. */
  fillSelect(select, names = ["letter", "a4"], selected = this.guess()) {
    select.innerHTML = names.map((n) => `<option value="${n}"${n === selected ? " selected" : ""}>${StudioUI.escape(this.sizes[n].label)}</option>`).join("");
  },
};

const StudioFiles = {
  /*
   * A drop zone: dropped files, the file picker inside it (<input type="file">) and pasted
   * pictures all go to onFiles(files). Pasting only counts while the zone is on screen.
   */
  dropZone(el, { onFiles, multiple = true, accept = "image/*", paste = true }) {
    const input = el.querySelector('input[type="file"]');
    const send = (files) => {
      const ok = files.filter((f) => this.accepts(f, accept));
      if (ok.length) onFiles(multiple ? ok : ok.slice(0, 1));
    };
    if (input) {
      input.accept = accept;
      input.multiple = multiple;
      input.addEventListener("change", () => {
        send(Array.from(input.files || []));
        input.value = "";
      });
    }
    ["dragenter", "dragover"].forEach((type) => el.addEventListener(type, (e) => {
      e.preventDefault();
      el.classList.add("is-over");
    }));
    ["dragleave", "dragend", "drop"].forEach((type) => el.addEventListener(type, () => el.classList.remove("is-over")));
    el.addEventListener("drop", (e) => {
      e.preventDefault();
      send(Array.from((e.dataTransfer && e.dataTransfer.files) || []));
    });
    if (paste) {
      document.addEventListener("paste", (e) => {
        if (!el.isConnected || el.offsetParent === null) return;
        const files = Array.from((e.clipboardData && e.clipboardData.files) || []);
        if (files.length) {
          e.preventDefault();
          send(files);
        }
      });
    }
  },

  accepts(file, accept) {
    if (!accept || accept === "*") return true;
    const name = (file.name || "").toLowerCase();
    return accept.split(",").some((a) => {
      a = a.trim().toLowerCase();
      if (a.endsWith("/*")) return (file.type || "").startsWith(a.slice(0, -1));
      if (a.startsWith(".")) return name.endsWith(a);
      return file.type === a;
    });
  },

  /* A picture file → { image, width, height, name }. The photo's own rotation (EXIF) is applied. */
  async loadImage(file) {
    const name = this.baseName(file.name);
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, name };
    } catch (e) {
      // Some formats only open as an <img> (Safari and iPhone HEIC photos, for example).
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error("decode"));
          im.src = url;
        });
        await (img.decode ? img.decode().catch(() => {}) : Promise.resolve());
        return { image: img, width: img.naturalWidth, height: img.naturalHeight, name };
      } catch (err) {
        URL.revokeObjectURL(url);
        throw new Error(`Couldn't open “${file.name}”. Try a JPG, PNG or WebP picture.`);
      }
    }
  },

  /* A picture from a data: URL or Blob (for project files saved earlier). */
  async loadBlob(blob, name = "picture") {
    const file = blob instanceof File ? blob : new File([blob], `${name}.png`, { type: blob.type || "image/png" });
    return this.loadImage(file);
  },

  /* "My Photo (1).JPG" → "my-photo-1" (safe for file names). */
  baseName(name) {
    return String(name || "picture").replace(/\.[^.]+$/, "").toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "picture";
  },

  async readText(file) {
    return file.text();
  },
};

const StudioCanvas = {
  // iPhone Safari won't make a canvas bigger than about 16.7 million pixels.
  MAX_PIXELS: 16000000,

  make(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  },

  context(c, read = false) {
    return c.getContext("2d", read ? { willReadFrequently: true } : undefined);
  },

  /* How much to scale w × h so it stays within maxSide and the pixel limit (never enlarges). */
  limit(w, h, maxSide = 4096) {
    return Math.min(1, maxSide / Math.max(w, h), Math.sqrt(this.MAX_PIXELS / (w * h)));
  },

  /* The picture on a new canvas, scaled down to maxSide if needed. */
  fromImage(pic, maxSide = 4096) {
    const s = this.limit(pic.width, pic.height, maxSide);
    const c = this.make(pic.width * s, pic.height * s);
    const ctx = this.context(c, true);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(pic.image || pic, 0, 0, c.width, c.height);
    return c;
  },

  pixels(c) {
    return this.context(c, true).getImageData(0, 0, c.width, c.height);
  },

  /*
   * Draw a picture into a box { x, y, w, h }.
   *   mode "fill": the box is covered and the edges are cropped; "fit": the whole picture shows.
   *   zoom ≥ 1 enlarges it; panX and panY (-1 to 1) move it inside the box; rotate is 0/90/180/270.
   */
  drawInBox(ctx, pic, box, { mode = "fill", zoom = 1, panX = 0, panY = 0, rotate = 0 } = {}) {
    const r = ((Math.round(rotate / 90) * 90) % 360 + 360) % 360;
    const sideways = r === 90 || r === 270;
    const pw = sideways ? pic.height : pic.width;
    const ph = sideways ? pic.width : pic.height;
    const base = mode === "fit" ? Math.min(box.w / pw, box.h / ph) : Math.max(box.w / pw, box.h / ph);
    const s = base * Math.max(0.05, zoom);
    const dw = pw * s;
    const dh = ph * s;
    const cx = box.x + box.w / 2 + panX * Math.abs(dw - box.w) / 2;
    const cy = box.y + box.h / 2 + panY * Math.abs(dh - box.h) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate((r * Math.PI) / 180);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(pic.image || pic, (-pic.width * s) / 2, (-pic.height * s) / 2, pic.width * s, pic.height * s);
    ctx.restore();
  },

  /* A see-through checkerboard behind transparent pictures. */
  checker(ctx, w, h, size = 12, light = "#ffffff", dark = "#d9d9d9") {
    ctx.save();
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = dark;
    for (let y = 0; y < h; y += size) {
      for (let x = (Math.floor(y / size) % 2) * size; x < w; x += size * 2) ctx.fillRect(x, y, size, size);
    }
    ctx.restore();
  },

  toBlob(c, type = "image/png", quality) {
    return new Promise((resolve, reject) => {
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("That picture was too big to save. Try a smaller size."))), type, quality);
    });
  },

  /* WebP when the browser can write it (Chrome, Edge, Firefox), otherwise PNG: { blob, ext }. */
  async toWebpOrPng(c, quality = 0.92) {
    const b = await this.toBlob(c, "image/webp", quality);
    if (b.type === "image/webp") return { blob: b, ext: "webp" };
    return { blob: b.type === "image/png" ? b : await this.toBlob(c, "image/png"), ext: "png" };
  },

  /* Copy a canvas, optionally scaled. */
  copy(c, scale = 1) {
    const out = this.make(c.width * scale, c.height * scale);
    const ctx = this.context(out);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(c, 0, 0, out.width, out.height);
    return out;
  },
};

const StudioImage = {
  /* Lightness 0-255 of each pixel. See-through pixels count as white paper. */
  gray(imgData) {
    const { data, width, height } = imgData;
    const out = new Uint8ClampedArray(width * height);
    for (let p = 0, i = 0; p < out.length; p++, i += 4) {
      const a = data[i + 3] / 255;
      const l = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      out[p] = l * a + 255 * (1 - a);
    }
    return out;
  },

  /* Otsu's method: the 0-255 cut that best separates dark values (at or below it) from light ones. */
  otsu(values) {
    const hist = new Float64Array(256);
    for (let i = 0; i < values.length; i++) hist[values[i] | 0] += 1;
    const total = values.length;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sumB = 0;
    let wB = 0;
    let best = 0;
    let cut = 127;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) {
        best = between;
        cut = t;
      }
    }
    return cut;
  },

  /* A soft blur (three box blurs ≈ a Gaussian) of a w × h array; returns a new Float32Array. */
  blur(src, w, h, radius) {
    let a = Float32Array.from(src);
    if (radius < 0.5) return a;
    // Three box widths that together match a Gaussian with this radius as its sigma.
    const n = 3;
    const ideal = Math.sqrt((12 * radius * radius) / n + 1);
    let wl = Math.floor(ideal);
    if (wl % 2 === 0) wl -= 1;
    const wu = wl + 2;
    const m = Math.round((12 * radius * radius - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
    let b = new Float32Array(a.length);
    for (let i = 0; i < n; i++) {
      const r = ((i < m ? wl : wu) - 1) / 2;
      this.boxH(a, b, w, h, r);
      this.boxV(b, a, w, h, r);
    }
    b = null;
    return a;
  },

  boxH(src, dst, w, h, r) {
    const iarr = 1 / (r + r + 1);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const first = src[row];
      let val = (r + 1) * first;
      for (let j = 0; j < r; j++) val += src[row + Math.min(j, w - 1)];
      for (let x = 0; x < w; x++) {
        val += src[row + Math.min(x + r, w - 1)] - (x - r - 1 >= 0 ? src[row + x - r - 1] : first);
        dst[row + x] = val * iarr;
      }
    }
  },

  boxV(src, dst, w, h, r) {
    const iarr = 1 / (r + r + 1);
    for (let x = 0; x < w; x++) {
      const first = src[x];
      let val = (r + 1) * first;
      for (let j = 0; j < r; j++) val += src[Math.min(j, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        val += src[Math.min(y + r, h - 1) * w + x] - (y - r - 1 >= 0 ? src[(y - r - 1) * w + x] : first);
        dst[y * w + x] = val * iarr;
      }
    }
  },

  /*
   * How far each pixel is from the nearest "on" pixel of the mask, in pixels (exact Euclidean
   * distance; Felzenszwalb & Huttenlocher's method). "On" pixels get 0.
   */
  distance(mask, w, h) {
    const INF = 1e12;
    const f = new Float64Array(Math.max(w, h));
    const d = new Float64Array(Math.max(w, h));
    const v = new Int32Array(Math.max(w, h));
    const z = new Float64Array(Math.max(w, h) + 1);
    const out = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = mask[i] ? 0 : INF;
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = out[y * w + x];
      this.edt1d(f, h, d, v, z);
      for (let y = 0; y < h; y++) out[y * w + x] = d[y];
    }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) f[x] = out[row + x];
      this.edt1d(f, w, d, v, z);
      for (let x = 0; x < w; x++) out[row + x] = d[x];
    }
    const result = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) result[i] = Math.sqrt(out[i]);
    return result;
  },

  edt1d(f, n, d, v, z) {
    let k = 0;
    v[0] = 0;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k -= 1;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k += 1;
      v[k] = q;
      z[k] = s;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k += 1;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  },

  /* The mask grown outward by r pixels, with round corners. */
  grow(mask, w, h, r) {
    if (r <= 0) return Uint8Array.from(mask);
    const d = this.distance(mask, w, h);
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = d[i] <= r ? 1 : 0;
    return out;
  },

  /* The mask shrunk inward by r pixels. */
  shrink(mask, w, h, r) {
    if (r <= 0) return Uint8Array.from(mask);
    const inverse = new Uint8Array(w * h);
    for (let i = 0; i < inverse.length; i++) inverse[i] = mask[i] ? 0 : 1;
    const d = this.distance(inverse, w, h);
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = d[i] > r ? 1 : 0;
    return out;
  },

  /*
   * The separate pieces of a mask (pixels touching, corners included).
   * Returns { labels: Int32Array (0 = none, else piece id), list: [{ id, area, x0, y0, x1, y1 }] },
   * biggest piece first. x1 and y1 are inclusive.
   */
  pieces(mask, w, h) {
    const labels = new Int32Array(w * h);
    const stack = new Int32Array(w * h);
    const list = [];
    let next = 0;
    for (let start = 0; start < w * h; start++) {
      if (!mask[start] || labels[start]) continue;
      next += 1;
      const piece = { id: next, area: 0, x0: w, y0: h, x1: 0, y1: 0 };
      let top = 0;
      stack[top++] = start;
      labels[start] = next;
      while (top) {
        const p = stack[--top];
        const x = p % w;
        const y = (p - x) / w;
        piece.area += 1;
        if (x < piece.x0) piece.x0 = x;
        if (x > piece.x1) piece.x1 = x;
        if (y < piece.y0) piece.y0 = y;
        if (y > piece.y1) piece.y1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if ((!dx && !dy) || nx < 0 || nx >= w) continue;
            const q = ny * w + nx;
            if (mask[q] && !labels[q]) {
              labels[q] = next;
              stack[top++] = q;
            }
          }
        }
      }
      list.push(piece);
    }
    list.sort((a, b) => b.area - a.area);
    return { labels, list };
  },

  /* The mask without pieces smaller than minArea pixels (specks of dust, paper grain). */
  removeSpecks(mask, w, h, minArea) {
    if (minArea <= 1) return Uint8Array.from(mask);
    const { labels, list } = this.pieces(mask, w, h);
    const keep = new Uint8Array(list.length + 1);
    list.forEach((p) => { keep[p.id] = p.area >= minArea ? 1 : 0; });
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = labels[i] && keep[labels[i]] ? 1 : 0;
    return out;
  },

  /* Fill holes: "off" areas completely surrounded by "on" pixels become "on". */
  fillHoles(mask, w, h) {
    const outside = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let top = 0;
    const push = (p) => {
      if (!mask[p] && !outside[p]) {
        outside[p] = 1;
        stack[top++] = p;
      }
    };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (top) {
      const p = stack[--top];
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (y > 0) push(p - w);
      if (y < h - 1) push(p + w);
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = outside[i] ? 0 : 1;
    return out;
  },

  /* A mask from a canvas's see-through-ness: alpha above the cut (0-255) counts as "on". */
  alphaMask(imgData, cut = 128) {
    const { data, width, height } = imgData;
    const out = new Uint8Array(width * height);
    for (let p = 0, i = 3; p < out.length; p++, i += 4) out[p] = data[i] >= cut ? 1 : 0;
    return out;
  },

  /* Whether a picture has any see-through pixels. */
  hasTransparency(imgData) {
    const d = imgData.data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
    return false;
  },
};

const StudioTrace = {
  /*
   * Closed outlines where a w × h field crosses `level` (marching squares with smooth edges).
   * Give it a mask (0/1, slightly blurred for smoother curves) or any 0-1 field.
   * Returns loops of points [x0, y0, x1, y1, ...] in pixel units (a pixel spans x to x + 1).
   */
  loops(field, w, h, level = 0.5) {
    const W = w + 2;
    const H = h + 2;
    // The field padded with a border of "outside", so every outline closes.
    const val = (x, y) => (x < 1 || y < 1 || x > w || y > h ? 0 : field[(y - 1) * w + (x - 1)]);
    const points = new Map(); // edge id → [x, y, segA, segB]
    const segs = [];          // pairs of edge ids
    const point = (id, x, y) => {
      if (!points.has(id)) points.set(id, [x - 0.5, y - 0.5, -1, -1]);
      return id;
    };
    // Where the level crosses each cell edge (a cell's corners are grid points).
    const top = (x, y, a, b) => point(2 * (y * W + x), x + this.cross(a, b, level), y);
    const bottom = (x, y, d, c) => point(2 * ((y + 1) * W + x), x + this.cross(d, c, level), y + 1);
    const left = (x, y, a, d) => point(2 * (y * W + x) + 1, x, y + this.cross(a, d, level));
    const right = (x, y, b, c) => point(2 * (y * W + x + 1) + 1, x + 1, y + this.cross(b, c, level));
    const add = (e1, e2) => {
      const s = segs.length / 2;
      segs.push(e1, e2);
      for (const e of [e1, e2]) {
        const p = points.get(e);
        if (p[2] < 0) p[2] = s; else p[3] = s;
      }
    };
    let rowA = new Float32Array(W);
    let rowB = new Float32Array(W);
    for (let x = 0; x < W; x++) rowA[x] = val(x, 0);
    for (let y = 0; y < H - 1; y++) {
      for (let x = 0; x < W; x++) rowB[x] = val(x, y + 1);
      for (let x = 0; x < W - 1; x++) {
        const a = rowA[x];
        const b = rowA[x + 1];
        const c = rowB[x + 1];
        const d = rowB[x];
        const code = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
        if (code === 0 || code === 15) continue;
        switch (code) {
          case 1: case 14: add(left(x, y, a, d), bottom(x, y, d, c)); break;
          case 2: case 13: add(bottom(x, y, d, c), right(x, y, b, c)); break;
          case 3: case 12: add(left(x, y, a, d), right(x, y, b, c)); break;
          case 4: case 11: add(top(x, y, a, b), right(x, y, b, c)); break;
          case 6: case 9: add(top(x, y, a, b), bottom(x, y, d, c)); break;
          case 7: case 8: add(top(x, y, a, b), left(x, y, a, d)); break;
          case 5: case 10: {
            // A saddle: the centre decides whether the two "inside" corners join.
            const centreIn = (a + b + c + d) / 4 > level;
            const joinBD = code === 5 ? centreIn : !centreIn;
            if (joinBD) {
              add(top(x, y, a, b), left(x, y, a, d));
              add(bottom(x, y, d, c), right(x, y, b, c));
            } else {
              add(top(x, y, a, b), right(x, y, b, c));
              add(left(x, y, a, d), bottom(x, y, d, c));
            }
            break;
          }
          default: break;
        }
      }
      const t = rowA; rowA = rowB; rowB = t;
    }
    // Link the segments into loops.
    const used = new Uint8Array(segs.length / 2);
    const loops = [];
    for (let s0 = 0; s0 < used.length; s0++) {
      if (used[s0]) continue;
      const loop = [];
      let s = s0;
      let from = segs[2 * s];
      const startEdge = from;
      for (let guard = 0; guard < 1e8; guard++) {
        used[s] = 1;
        const p = points.get(from);
        loop.push(p[0], p[1]);
        const to = segs[2 * s] === from ? segs[2 * s + 1] : segs[2 * s];
        if (to === startEdge) break;
        const q = points.get(to);
        const nextSeg = q[2] === s ? q[3] : q[2];
        if (nextSeg < 0 || used[nextSeg]) { const e = points.get(to); loop.push(e[0], e[1]); break; }
        from = to;
        s = nextSeg;
      }
      if (loop.length >= 6) loops.push(loop);
    }
    return loops;
  },

  cross(a, b, level) {
    const t = (level - a) / (b - a);
    return Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0.5;
  },

  /* A loop's area (positive or negative depending on direction). */
  area(loop) {
    let s = 0;
    const n = loop.length;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      s += loop[i] * loop[j + 1] - loop[j] * loop[i + 1];
    }
    return s / 2;
  },

  /* Whether point (x, y) is inside a loop. */
  inside(loop, x, y) {
    let hit = false;
    for (let i = 0, j = loop.length - 2; i < loop.length; j = i, i += 2) {
      const xi = loop[i]; const yi = loop[i + 1]; const xj = loop[j]; const yj = loop[j + 1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  },

  /* Only the outermost loops (no holes, nothing inside another outline). */
  outer(loops) {
    const sized = loops.map((l) => ({ l, a: Math.abs(this.area(l)) })).sort((p, q) => q.a - p.a);
    const kept = [];
    for (const { l } of sized) {
      if (!kept.some((k) => this.inside(k, l[0], l[1]))) kept.push(l);
    }
    return kept;
  },

  /* Fewer points, same shape (Ramer-Douglas-Peucker on a closed loop); tolerance in pixels. */
  simplify(loop, tolerance = 0.8) {
    const n = loop.length / 2;
    if (n < 5 || tolerance <= 0) return loop.slice();
    // Split the loop at the point farthest from the first, simplify both halves.
    let far = 0;
    let best = -1;
    for (let i = 1; i < n; i++) {
      const dx = loop[2 * i] - loop[0];
      const dy = loop[2 * i + 1] - loop[1];
      const d = dx * dx + dy * dy;
      if (d > best) { best = d; far = i; }
    }
    const pts = [];
    for (let i = 0; i < n; i++) pts.push([loop[2 * i], loop[2 * i + 1]]);
    const a = this.rdp(pts.slice(0, far + 1), tolerance);
    const b = this.rdp(pts.slice(far).concat([pts[0]]), tolerance);
    const out = [];
    a.slice(0, -1).concat(b.slice(0, -1)).forEach((p) => out.push(p[0], p[1]));
    return out;
  },

  rdp(pts, tol) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = 1;
    keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    const tol2 = tol * tol;
    while (stack.length) {
      const [i0, i1] = stack.pop();
      const [x0, y0] = pts[i0];
      const [x1, y1] = pts[i1];
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len2 = dx * dx + dy * dy || 1e-12;
      let far = -1;
      let best = tol2;
      for (let i = i0 + 1; i < i1; i++) {
        const [x, y] = pts[i];
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2));
        const ex = x0 + t * dx - x;
        const ey = y0 + t * dy - y;
        const d = ex * ex + ey * ey;
        if (d > best) { best = d; far = i; }
      }
      if (far >= 0) {
        keep[far] = 1;
        stack.push([i0, far], [far, i1]);
      }
    }
    return pts.filter((p, i) => keep[i]);
  },

  /*
   * SVG path data for loops. smooth: curves through the points (good for drawings); otherwise
   * straight lines. scale multiplies every coordinate (e.g. pixels → points); dx/dy shift them.
   * The curves never loop or overshoot: each point's direction is the average of the two segments
   * that meet there, control points sit a third of the way along each segment, and a point where
   * the outline turns more sharply than `corner` (radians) stays a sharp corner. (Plain
   * Catmull-Rom curves, used here before, overshot where long and short segments met.)
   */
  pathData(loops, { smooth = true, scale = 1, dx = 0, dy = 0, digits = 2, corner = 1 } = {}) {
    const f = (v) => +v.toFixed(digits);
    const P = (x, y) => `${f(x * scale + dx)} ${f(y * scale + dy)}`;
    const cosCorner = Math.cos(corner);
    return loops.map((loop) => {
      const n = loop.length / 2;
      if (n < 3) return "";
      const X = (i) => loop[2 * (((i % n) + n) % n)];
      const Y = (i) => loop[2 * (((i % n) + n) % n) + 1];
      let d = `M${P(X(0), Y(0))}`;
      if (!smooth) {
        for (let i = 1; i < n; i++) d += `L${P(X(i), Y(i))}`;
        return `${d}Z`;
      }
      const tx = new Float64Array(n);
      const ty = new Float64Array(n);
      const sharp = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const ax = X(i) - X(i - 1);
        const ay = Y(i) - Y(i - 1);
        const bx = X(i + 1) - X(i);
        const by = Y(i + 1) - Y(i);
        const turn = (ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1));
        if (turn < cosCorner) { sharp[i] = 1; continue; }
        const len = Math.hypot(ax + bx, ay + by) || 1;
        tx[i] = (ax + bx) / len;
        ty[i] = (ay + by) / len;
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x0 = X(i); const y0 = Y(i); const x1 = X(i + 1); const y1 = Y(i + 1);
        const third = Math.hypot(x1 - x0, y1 - y0) / 3;
        const c1 = sharp[i] ? P(x0 + (x1 - x0) / 3, y0 + (y1 - y0) / 3) : P(x0 + tx[i] * third, y0 + ty[i] * third);
        const c2 = sharp[j] ? P(x1 - (x1 - x0) / 3, y1 - (y1 - y0) / 3) : P(x1 - tx[j] * third, y1 - ty[j] * third);
        d += `C${c1} ${c2} ${P(x1, y1)}`;
      }
      return `${d}Z`;
    }).join("");
  },

  /*
   * Everything in one step: mask → simplified outlines → path data.
   *   soften: blur radius in pixels before tracing (smoother edges); minArea: skip tiny loops.
   */
  maskToPath(mask, w, h, { soften = 0.8, tolerance = 0.6, minArea = 6, outerOnly = false, smooth = true, scale = 1, dx = 0, dy = 0 } = {}) {
    const field = soften > 0 ? StudioImage.blur(mask, w, h, soften) : Float32Array.from(mask);
    let loops = this.loops(field, w, h, 0.5).filter((l) => Math.abs(this.area(l)) >= minArea);
    if (outerOnly) loops = this.outer(loops);
    loops = loops.map((l) => this.simplify(l, tolerance));
    return this.pathData(loops, { smooth, scale, dx, dy });
  },

  /* A whole SVG file. paths: [{ d, fill }] in the given width and height (viewBox units). */
  svg(paths, width, height, { units = "", title = "" } = {}) {
    const size = units ? ` width="${+width.toFixed(3)}${units}" height="${+height.toFixed(3)}${units}"` : ` width="${Math.round(width)}" height="${Math.round(height)}"`;
    const body = paths.map((p) => {
      const style = p.stroke
        ? ` fill="none" stroke="${p.stroke}" stroke-width="${p.strokeWidth || 1}"`
        : ` fill="${p.fill || "#000000"}" fill-rule="evenodd"`;
      return `  <path${style} d="${p.d}"/>`;
    }).join("\n");
    const t = title ? `  <title>${StudioUI.escape(title)}</title>\n` : "";
    return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"${size} viewBox="0 0 ${+width.toFixed(3)} ${+height.toFixed(3)}">\n${t}${body}\n</svg>\n`;
  },
};

const StudioPDF = {
  /*
   * A new PDF. Add pages, then get the file:
   *   const pdf = StudioPDF.create({ title: "My zine" });
   *   await pdf.addPage({ width: 612, height: 792, images: [{ canvas, x: 0, y: 0, w: 612, h: 792 }], marks });
   *   const blob = await pdf.blob();
   * Sizes are in points (72 per inch), measured from the page's top-left corner.
   * An image is { canvas, x, y, w, h, format: "jpeg" (photos, small files) or "lossless"
   * (line art, exact greys), quality, gray: true for one-colour (black and white) layers }.
   * marks: from StudioPDF.marks(height): lines, rectangles, circles and small labels drawn on top.
   */
  create({ title = "", author = "Divya Duraisamy's Studio" } = {}) {
    const pages = [];
    return {
      async addPage({ width, height, images = [], marks = null }) {
        const encoded = [];
        for (const img of images) encoded.push(await StudioPDF.encode(img));
        pages.push({ width, height, images: encoded, marks: marks ? marks.toString() : "" });
      },
      get pageCount() { return pages.length; },
      async blob() { return StudioPDF.assemble(pages, { title, author }); },
    };
  },

  /* An image as a PDF image object: { bytes (Blob), width, height, filter, colorSpace, placement }. */
  async encode({ canvas, x = 0, y = 0, w, h, format = "jpeg", quality = 0.92, gray = false }) {
    const place = { x, y, w: w ?? canvas.width, h: h ?? canvas.height };
    const lossless = format === "lossless" && typeof CompressionStream !== "undefined";
    if (!lossless) {
      const blob = await StudioCanvas.toBlob(canvas, "image/jpeg", format === "lossless" ? 0.97 : quality);
      return { bytes: blob, width: canvas.width, height: canvas.height, filter: "/DCTDecode", colorSpace: "/DeviceRGB", place };
    }
    const { data } = StudioCanvas.pixels(canvas);
    const n = canvas.width * canvas.height;
    const raw = new Uint8Array(gray ? n : n * 3);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      // See-through pixels are drawn on white paper.
      const a = data[i + 3] / 255;
      const r = data[i] * a + 255 * (1 - a);
      const g = data[i + 1] * a + 255 * (1 - a);
      const b = data[i + 2] * a + 255 * (1 - a);
      if (gray) raw[p] = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
      else { raw[3 * p] = r; raw[3 * p + 1] = g; raw[3 * p + 2] = b; }
    }
    const bytes = await StudioPDF.deflate(raw);
    return { bytes, width: canvas.width, height: canvas.height, filter: "/FlateDecode", colorSpace: gray ? "/DeviceGray" : "/DeviceRGB", place };
  },

  async deflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
    return new Response(stream).blob();
  },

  /* Drawing on top of a page: lines and labels, measured in points from the top-left. */
  marks(pageHeight) {
    const ops = [];
    const n = (v) => +(+v).toFixed(3);
    const Y = (y) => n(pageHeight - y);
    const stroke = ({ width = 0.5, dash = null, color = [0, 0, 0] } = {}) =>
      `${color.map(n).join(" ")} RG ${n(width)} w ${dash ? `[${dash.map(n).join(" ")}] 0 d` : "[] 0 d"} 1 J`;
    return {
      line(x1, y1, x2, y2, style) {
        ops.push(`q ${stroke(style)} ${n(x1)} ${Y(y1)} m ${n(x2)} ${Y(y2)} l S Q`);
        return this;
      },
      rect(x, y, w, h, style) {
        ops.push(`q ${stroke(style)} ${n(x)} ${Y(y + h)} ${n(w)} ${n(h)} re S Q`);
        return this;
      },
      circle(cx, cy, r, style) {
        const k = 0.5523 * r;
        const X = n(cx); const C = Y(cy);
        ops.push(`q ${stroke(style)} ${n(cx + r)} ${C} m `
          + `${n(cx + r)} ${n(C + k)} ${n(cx + k)} ${n(C + r)} ${X} ${n(C + r)} c `
          + `${n(cx - k)} ${n(C + r)} ${n(cx - r)} ${n(C + k)} ${n(cx - r)} ${C} c `
          + `${n(cx - r)} ${n(C - k)} ${n(cx - k)} ${n(C - r)} ${X} ${n(C - r)} c `
          + `${n(cx + k)} ${n(C - r)} ${n(cx + r)} ${n(C - k)} ${n(cx + r)} ${C} c S Q`);
        return this;
      },
      /* A registration mark: a circle with a cross through it. */
      target(cx, cy, r = 9, style = { width: 0.5 }) {
        this.circle(cx, cy, r * 0.6, style);
        this.line(cx - r, cy, cx + r, cy, style);
        this.line(cx, cy - r, cx, cy + r, style);
        return this;
      },
      /* A short label in Helvetica (plain letters only). y is the text's baseline. */
      text(x, y, size, words, { color = [0, 0, 0], align = "left" } = {}) {
        const s = StudioPDF.ascii(words);
        const width = s.length * size * 0.5;
        const left = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
        ops.push(`q BT ${color.map(n).join(" ")} rg /F1 ${n(size)} Tf ${n(left)} ${Y(y)} Td (${s}) Tj ET Q`);
        return this;
      },
      toString() { return ops.join("\n"); },
    };
  },

  /* Text for a PDF string: plain letters, with ( ) and \ escaped. */
  ascii(words) {
    return String(words).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/×/g, "x")
      .replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1");
  },

  /* A string for the document info (UTF-16 when it isn't plain letters). */
  infoString(s) {
    if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/([\\()])/g, "\\$1")})`;
    let hex = "FEFF";
    for (const ch of String(s)) {
      const code = ch.codePointAt(0);
      if (code > 0xffff) {
        const v = code - 0x10000;
        hex += (0xd800 + (v >> 10)).toString(16).padStart(4, "0") + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, "0");
      } else hex += code.toString(16).padStart(4, "0");
    }
    return `<${hex.toUpperCase()}>`;
  },

  /* Put the pieces together into a PDF file (a Blob). */
  assemble(pages, { title, author }) {
    const parts = [];
    const offsets = [];
    let offset = 0;
    const push = (p) => {
      parts.push(p);
      offset += typeof p === "string" ? p.length : (p.size ?? p.byteLength);
    };
    const obj = (num, dict, stream) => {
      offsets[num] = offset;
      if (stream === undefined) {
        push(`${num} 0 obj\n${dict}\nendobj\n`);
      } else {
        const length = typeof stream === "string" ? stream.length : stream.size;
        push(`${num} 0 obj\n${dict.replace("%LENGTH%", length)}\nstream\n`);
        push(stream);
        push("\nendstream\nendobj\n");
      }
    };
    push("%PDF-1.4\n");
    push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    // 1 catalog, 2 page tree, 3 Helvetica, 4 info; then each page, its contents and its images.
    let next = 5;
    const plan = pages.map((p) => {
      const page = next++;
      const contents = next++;
      const images = p.images.map(() => next++);
      return { page, contents, images };
    });
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, `<< /Type /Pages /Kids [${plan.map((p) => `${p.page} 0 R`).join(" ")}] /Count ${pages.length} >>`);
    obj(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const date = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    obj(4, `<< /Title ${this.infoString(title || "Studio")} /Author ${this.infoString(author)} /Creator (divyaduraisamy.org Studio) /CreationDate (D:${date}Z) >>`);
    const n = (v) => +(+v).toFixed(3);
    pages.forEach((p, i) => {
      const ids = plan[i];
      const xobjects = ids.images.map((id, k) => `/Im${k} ${id} 0 R`).join(" ");
      obj(ids.page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(p.width)} ${n(p.height)}] `
        + `/Resources << /Font << /F1 3 0 R >>${xobjects ? ` /XObject << ${xobjects} >>` : ""} >> /Contents ${ids.contents} 0 R >>`);
      const draw = p.images.map((im, k) => {
        const { x, y, w, h } = im.place;
        return `q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(p.height - y - h)} cm /Im${k} Do Q`;
      });
      if (p.marks) draw.push(p.marks);
      const content = draw.join("\n");
      obj(ids.contents, "<< /Length %LENGTH% >>", content);
      p.images.forEach((im, k) => {
        obj(ids.images[k], `<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} `
          + `/ColorSpace ${im.colorSpace} /BitsPerComponent 8 /Filter ${im.filter} /Length %LENGTH% >>`, im.bytes);
      });
    });
    const xref = offset;
    const count = next;
    let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let i = 1; i < count; i++) table += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: "application/pdf" });
  },
};

const StudioZip = {
  table: null,

  crc32(bytes) {
    if (!this.table) {
      this.table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        this.table[n] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) crc = this.table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  },

  /*
   * A new ZIP file (stored, not compressed: pictures are already compressed).
   *   const zip = StudioZip.create(); zip.add("kovu.png", blob); StudioDownload.save(await zip.blob(), "drawings.zip");
   */
  create() {
    const files = [];
    return {
      add(name, data) { files.push({ name, data }); },
      get count() { return files.length; },
      async blob() { return StudioZip.assemble(files); },
    };
  },

  async assemble(files) {
    const parts = [];
    const central = [];
    let offset = 0;
    const now = new Date();
    const time = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
    const day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const names = new Set();
    for (const f of files) {
      let name = f.name;
      for (let i = 2; names.has(name); i++) name = f.name.replace(/(\.[^.]*)?$/, `-${i}$1`);
      names.add(name);
      const bytes = f.data instanceof Uint8Array ? f.data
        : f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer())
          : new TextEncoder().encode(String(f.data));
      const nameBytes = new TextEncoder().encode(name);
      const crc = this.crc32(bytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true); // names are UTF-8
      local.setUint16(8, 0, true);      // stored
      local.setUint16(10, time, true);
      local.setUint16(12, day, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, nameBytes.length, true);
      local.setUint16(28, 0, true);
      parts.push(local, nameBytes, bytes);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(8, 0x0800, true);
      entry.setUint16(10, 0, true);
      entry.setUint16(12, time, true);
      entry.setUint16(14, day, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, bytes.length, true);
      entry.setUint32(24, bytes.length, true);
      entry.setUint16(28, nameBytes.length, true);
      entry.setUint32(42, offset, true);
      central.push(entry, nameBytes);
      offset += 30 + nameBytes.length + bytes.length;
    }
    const size = central.reduce((s, p) => s + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end], { type: "application/zip" });
  },
};

const StudioFonts = {
  loading: {},

  /* The fonts tools can use: the handwriting fonts first, then the site's two. */
  list({ site = true } = {}) {
    const hand = (StudioData.get().fonts || []).map((f) => ({ ...f, kind: "handwriting" }));
    if (!site) return hand;
    return hand.concat([
      { family: "Rubik", label: "Rubik (the site's text)", kind: "site" },
      { family: "Londrina Solid", label: "Londrina Solid (the site's headings)", kind: "site" },
    ]);
  },

  /* Wait until a font is ready to draw on a canvas. */
  async ready(family, sample = "AaBb") {
    const font = this.list().find((f) => f.family === family);
    if (font && font.url && !this.loading[family]) {
      this.loading[family] = (async () => {
        try {
          const face = new FontFace(family, `url(${JSON.stringify(font.url)})`);
          document.fonts.add(await face.load());
        } catch (e) { /* the page's own @font-face may still have it */ }
      })();
    }
    await this.loading[family];
    try { await document.fonts.load(`40px "${family}"`, sample); } catch (e) { /* drawn in a fallback font */ }
  },

  /* A CSS font string for canvas text. */
  css(family, size, weight = 400) {
    return `${weight} ${size}px "${family}", "Rubik", sans-serif`;
  },

  /* Fill a <select> with the fonts. */
  fillSelect(select, { site = true, selected = "" } = {}) {
    const fonts = this.list({ site });
    const hand = fonts.filter((f) => f.kind === "handwriting");
    const other = fonts.filter((f) => f.kind !== "handwriting");
    const opt = (f) => `<option value="${StudioUI.escape(f.family)}"${f.family === selected ? " selected" : ""}>${StudioUI.escape(f.label)}</option>`;
    select.innerHTML = (hand.length ? `<optgroup label="My handwriting">${hand.map(opt).join("")}</optgroup>` : "")
      + (other.length ? `<optgroup label="Site fonts">${other.map(opt).join("")}</optgroup>` : "");
  },
};

const StudioStore = {
  db: null,

  open() {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        if (!("indexedDB" in window)) { reject(new Error("no storage")); return; }
        const req = indexedDB.open("divyaduraisamy-studio", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("kv");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return this.db;
  },

  async get(key) {
    try {
      const db = await this.open();
      return await new Promise((resolve, reject) => {
        const r = db.transaction("kv").objectStore("kv").get(key);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    } catch (e) { return undefined; }
  },

  async set(key, value) {
    try {
      const db = await this.open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch (e) { return false; }
  },

  async remove(key) {
    try {
      const db = await this.open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) { /* nothing saved */ }
  },
};

const StudioUI = {
  escape(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  },

  /* Keep an <output> beside a slider showing its value. */
  range(input, output, format = (v) => String(v)) {
    const update = () => { if (output) output.textContent = format(Number(input.value)); };
    input.addEventListener("input", update);
    update();
    return update;
  },

  /* A message in a tool's status line (read out by screen readers). kind: "", "error" or "done". */
  say(el, text, kind = "") {
    if (!el) return;
    el.textContent = text;
    el.dataset.kind = kind;
  },

  /* Run a slow job with the button disabled and a "working" label; errors go to the status line. */
  async busy(button, statusEl, job, working = "Working…") {
    const label = button.innerHTML;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = working;
    try {
      await this.nextFrame();
      return await job();
    } catch (e) {
      console.error(e);
      this.say(statusEl, e && e.message ? e.message : "Something went wrong. Please try again.", "error");
      return undefined;
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.innerHTML = label;
    }
  },

  /* Let the page paint before a long job, so "Working…" shows. (Also goes on in a hidden tab,
     where the browser pauses animation frames.) */
  nextFrame() {
    return new Promise((resolve) => {
      let done = false;
      const go = () => { if (!done) { done = true; resolve(); } };
      requestAnimationFrame(() => setTimeout(go, 0));
      setTimeout(go, 100);
    });
  },

  debounce(fn, ms = 150) {
    let t = 0;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  },

  /* Copy text, then show "Copied" on the button for a moment. */
  async copy(text, button) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    if (button) {
      const label = button.textContent;
      button.textContent = "Copied";
      setTimeout(() => { button.textContent = label; }, 1400);
    }
  },
};

const StudioDownload = {
  save(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },

  text(text, filename, type = "text/plain") {
    this.save(new Blob([text], { type: `${type};charset=utf-8` }), filename);
  },
};

/*
 * My own pictures to try a tool with (the page lists them in #t-data: samples). attach() adds a
 * "Try one of my pictures" button to a drop zone; a picked picture reaches the tool as a File,
 * exactly as if it had been dropped in, so each tool needs only that one line.
 */
const StudioSamples = {
  dialog: null,
  state: null,

  list() {
    return StudioData.get().samples || [];
  },

  attach(zone, { multiple = false, onFiles }) {
    const list = this.list();
    if (!zone || !list.length || typeof HTMLDialogElement === "undefined") return;
    const kinds = new Set(list.map((s) => s.kind));
    const label = kinds.size === 1 && kinds.has("drawing") ? "Try one of my drawings"
      : kinds.has("drawing") ? "Try one of my pictures" : "Try one of my photos or paintings";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "t-btn t-btn--small t-btn--quiet t-samples-open";
    button.textContent = label;
    zone.appendChild(button);
    button.addEventListener("click", () => this.open({ multiple, onFiles, opener: button, title: label }));
  },

  build(host) {
    if (this.dialog) return this.dialog;
    const kinds = StudioData.get().sampleKinds || {};
    const groups = {};
    for (const s of this.list()) (groups[s.kind] = groups[s.kind] || []).push(s);
    const esc = StudioUI.escape;
    const sections = Object.entries(groups).map(([kind, items]) => `<section class="t-samples__group">`
      + `<h3>${esc(kinds[kind] || kind)}</h3><ul class="t-samples__grid">`
      + items.map((s) => `<li><button type="button" class="t-samples__item" data-key="${esc(s.key)}" aria-pressed="false">`
        + `<span class="t-samples__pic${kind === "drawing" ? " t-checker" : ""}"><img src="${esc(s.thumb)}" alt="${esc(s.alt)}" loading="lazy" decoding="async"></span>`
        + `<span class="t-samples__name">${esc(s.title)}</span></button></li>`).join("")
      + `</ul></section>`).join("");
    const d = document.createElement("dialog");
    d.className = "t-samples";
    d.setAttribute("aria-labelledby", "t-samples-title");
    d.innerHTML = `<div class="t-samples__inner"><div class="t-samples__head"><h2 id="t-samples-title"></h2>`
      + `<button type="button" class="t-btn t-btn--small t-btn--quiet" data-close>Close</button></div>`
      + `<p class="t-hint" data-hint></p>${sections}`
      + `<p class="t-status" role="status" aria-live="polite" data-status></p>`
      + `<div class="t-samples__foot" data-foot><button type="button" class="t-btn t-btn--primary" data-use disabled>Use these</button></div></div>`;
    host.appendChild(d);
    d.querySelector("[data-close]").addEventListener("click", () => this.close());
    d.addEventListener("cancel", (ev) => { ev.preventDefault(); this.close(); });
    d.addEventListener("click", (ev) => {
      const item = ev.target.closest(".t-samples__item");
      if (item) this.pick(item);
    });
    d.querySelector("[data-use]").addEventListener("click", () => this.useChosen());
    this.dialog = d;
    return d;
  },

  open({ multiple, onFiles, opener, title }) {
    const d = this.build(opener.closest(".t-page") || document.body);
    this.state = { multiple, onFiles, opener, chosen: new Set() };
    d.querySelector("#t-samples-title").textContent = title;
    d.querySelector("[data-hint]").textContent = multiple
      ? "Drawings I made and photos I took. Choose one or more, then use them to try this tool."
      : "Drawings I made and photos I took. Choose one to try this tool with it.";
    d.querySelector("[data-foot]").hidden = !multiple;
    d.querySelectorAll(".t-samples__item").forEach((b) => b.setAttribute("aria-pressed", "false"));
    StudioUI.say(d.querySelector("[data-status]"), "");
    this.updateUse();
    d.showModal();
  },

  close() {
    if (!this.dialog) return;
    this.dialog.close();
    if (this.state && this.state.opener) this.state.opener.focus();
  },

  pick(item) {
    const st = this.state;
    if (!st) return;
    if (!st.multiple) {
      this.use([item.dataset.key]);
      return;
    }
    const key = item.dataset.key;
    if (st.chosen.has(key)) st.chosen.delete(key); else st.chosen.add(key);
    item.setAttribute("aria-pressed", String(st.chosen.has(key)));
    this.updateUse();
  },

  updateUse() {
    const st = this.state;
    const use = this.dialog.querySelector("[data-use]");
    const n = st ? st.chosen.size : 0;
    use.disabled = !n;
    use.textContent = n === 1 ? "Use 1 picture" : n ? `Use ${n} pictures` : "Use these";
  },

  useChosen() {
    if (this.state) this.use(Array.from(this.state.chosen));
  },

  /* Fetch the chosen pictures and hand them to the tool as files. */
  async use(keys) {
    const st = this.state;
    const status = this.dialog.querySelector("[data-status]");
    const byKey = new Map(this.list().map((s) => [s.key, s]));
    StudioUI.say(status, keys.length === 1 ? "Opening the picture…" : `Opening ${keys.length} pictures…`);
    try {
      const files = [];
      for (const key of keys) {
        const s = byKey.get(key);
        const res = await fetch(s.src);
        if (!res.ok) throw new Error("A picture didn't load. Please try again.");
        const blob = await res.blob();
        files.push(new File([blob], `${s.key}.webp`, { type: blob.type || "image/webp" }));
      }
      this.close();
      st.onFiles(files);
    } catch (e) {
      StudioUI.say(status, e.message || "A picture didn't load. Please try again.", "error");
    }
  },
};
