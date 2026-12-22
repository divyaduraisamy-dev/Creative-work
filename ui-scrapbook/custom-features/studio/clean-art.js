/*
 * Drawing to Clean Art (divyaduraisamy.org/studio/clean-art/): a scan or photo of drawings on paper
 * in, clean files with clear backgrounds out. Plain JavaScript, no libraries; uses studio-core.js.
 * Everything runs in the visitor's browser: the picture is never uploaded.
 *
 * How it works
 *   1. The paper. The picture is cut into small blocks; the brightest fifth of each block gives the
 *      paper's color there. Blocks much darker than the paper around them, or colorful, hold drawing
 *      and are filled in from their neighbours; the result is smoothed into a paper map. Dividing by
 *      the map turns the paper white everywhere, so shadows, uneven light and warm light disappear.
 *   2. Ink and color. Dark, plain (not colorful) pixels are ink; colorful ones are color (markers,
 *      crayons). "Ink strength" is how dark ink must be (set from the picture with Otsu's method),
 *      "Color sensitivity" how colorful color must be, "Clean up specks" removes tiny bits.
 *   3. Drawings. Ink and color closer together than the gap are one drawing.
 *   4. Files. Each drawing is made again from the full size photo:
 *        color layer  the colors on clear, carried in from the inside at the edges (so no paper white
 *                     shows) and under the lines (so there's no gap between colors and lines), plus
 *                     filled black areas (an eye, a dot, a solid shape) in the pen's own black, so they
 *                     stay black on the site's dark page too
 *        ink layer    the lines: black, with see through anti-aliased edges (how dark each pixel is
 *                     near the ink); the site uses it as a mask filled with the page's text color
 *        PNG          both together, the lines in the pen's own color
 *        SVG          all the ink (lines and filled areas) traced into black shapes, optionally over a
 *                     few flat color shapes
 *      Filled areas are ink much thicker than the drawing's lines: deeper than about twice a typical
 *      line's half width from the paper, grown back out to the area's edge.
 *   The live preview works on a smaller copy (the work copy); only downloads use the full size photo.
 *
 * Hooks: id="t-clean-art" (StudioCleanArt.init("t-clean-art")) and the ids starting t-clean-art- in
 * clean-art.html.
 */

/* Pixel math for Clean Art: plain functions on arrays (no page needed, so they can be tested alone). */
const StudioCleanArtMath = {
  /* Lightness (0-255, Rec. 709 weights) and colorfulness (largest minus smallest channel) of RGBA pixels. */
  lightChroma(data, n) {
    const L = new Uint8Array(n);
    const C = new Uint8Array(n);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      L[p] = (r * 54 + g * 183 + b * 19) >> 8;
      const hi = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const lo = r < g ? (r < b ? r : b) : (g < b ? g : b);
      C[p] = hi - lo;
    }
    return { L, C };
  },

  /*
   * The paper's color across a picture, as a small grid with one cell per block × block pixels.
   * Each cell starts as the average color of its block's brightest fifth. Cells darker than the paper
   * around them, or colorful next to it, hold drawing; they're filled in from the cells around them.
   * Returns { rgb: Uint8ClampedArray (RGBA, gw × gh), gw, gh, block }.
   */
  paperGrid(data, W, H, block) {
    const gw = Math.ceil(W / block);
    const gh = Math.ceil(H / block);
    const n = gw * gh;
    const vr = new Float32Array(n);
    const vg = new Float32Array(n);
    const vb = new Float32Array(n);
    const vl = new Float32Array(n);
    const hist = new Uint32Array(64);
    for (let by = 0; by < gh; by++) {
      for (let bx = 0; bx < gw; bx++) {
        const x0 = bx * block;
        const y0 = by * block;
        const x1 = Math.min(W, x0 + block);
        const y1 = Math.min(H, y0 + block);
        hist.fill(0);
        let count = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0, i = (y * W + x0) * 4; x < x1; x++, i += 4) {
            hist[(data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 10] += 1;
            count += 1;
          }
        }
        let bin = 63;
        for (let acc = 0; bin > 0; bin--) {
          acc += hist[bin];
          if (acc >= count * 0.2) break;
        }
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let k = 0;
        for (let y = y0; y < y1; y++) {
          for (let x = x0, i = (y * W + x0) * 4; x < x1; x++, i += 4) {
            if ((data[i] * 54 + data[i + 1] * 183 + data[i + 2] * 19) >> 10 >= bin) {
              sr += data[i];
              sg += data[i + 1];
              sb += data[i + 2];
              k += 1;
            }
          }
        }
        const j = by * gw + bx;
        vr[j] = sr / k;
        vg[j] = sg / k;
        vb[j] = sb / k;
        vl[j] = 0.2126 * vr[j] + 0.7152 * vg[j] + 0.0722 * vb[j];
      }
    }
    // Which cells are plain paper: bright for their neighbourhood and the same color as the paper
    // around them (so warm or cool light still counts as paper). A few rounds, each with a better map.
    const w = new Float32Array(n).fill(1);
    let fr = vr;
    let fg = vg;
    let fb = vb;
    for (let round = 0; round < 4; round++) {
      const fl = this.fillIn(vl, w, gw, gh, 2.5);
      if (round > 0) {
        fr = this.fillIn(vr, w, gw, gh, 2.5);
        fg = this.fillIn(vg, w, gw, gh, 2.5);
        fb = this.fillIn(vb, w, gw, gh, 2.5);
      }
      for (let j = 0; j < n; j++) {
        let plain = true;
        if (round > 0) {
          const r = vr[j] / Math.max(1, fr[j]);
          const g = vg[j] / Math.max(1, fg[j]);
          const b = vb[j] / Math.max(1, fb[j]);
          plain = Math.max(r, g, b) - Math.min(r, g, b) < 0.1;
        }
        w[j] = vl[j] >= fl[j] * 0.88 && plain ? 1 : 0;
      }
    }
    fr = this.fillIn(vr, w, gw, gh, 2.5);
    fg = this.fillIn(vg, w, gw, gh, 2.5);
    fb = this.fillIn(vb, w, gw, gh, 2.5);
    const rgb = new Uint8ClampedArray(n * 4);
    for (let j = 0, i = 0; j < n; j++, i += 4) {
      rgb[i] = Math.max(16, fr[j]);
      rgb[i + 1] = Math.max(16, fg[j]);
      rgb[i + 2] = Math.max(16, fb[j]);
      rgb[i + 3] = 255;
    }
    return { rgb, gw, gh, block };
  },

  /* Smooth grid values using only the cells with weight (normalized convolution). Where no weighted
     cell is near, the overall average of the weighted cells is used. */
  fillIn(v, w, gw, gh, radius) {
    const n = gw * gh;
    const vw = new Float32Array(n);
    let sv = 0;
    let sw = 0;
    let all = 0;
    for (let j = 0; j < n; j++) {
      vw[j] = v[j] * w[j];
      sv += vw[j];
      sw += w[j];
      all += v[j];
    }
    const mean = sw > 0 ? sv / sw : all / n;
    const num = StudioImage.blur(vw, gw, gh, radius);
    const den = StudioImage.blur(w, gw, gh, radius);
    const out = new Float32Array(n);
    const eps = 0.01;
    for (let j = 0; j < n; j++) out[j] = (num[j] + eps * mean) / (den[j] + eps);
    return out;
  },

  /* Divide a picture (RGBA) by the paper map (RGBA, same size), so the paper turns white. A cell of
     the map that's see through (outside the picture) counts as white paper. Returns new RGBA. */
  normalize(src, field, n) {
    // A little over 255, so paper a shade darker than its neighbours still turns fully white.
    const GAIN = 264;
    const out = new Uint8ClampedArray(n * 4);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      if (field[i + 3] === 0) {
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
      } else {
        out[i] = (src[i] * GAIN) / Math.max(16, field[i]);
        out[i + 1] = (src[i + 1] * GAIN) / Math.max(16, field[i + 1]);
        out[i + 2] = (src[i + 2] * GAIN) / Math.max(16, field[i + 2]);
      }
      out[i + 3] = 255;
    }
    return out;
  },

  /* A 0/1 mask grown by r pixels in every direction (a square), with running counts: fast at any r. */
  dilate(mask, w, h, r) {
    if (r <= 0) return Uint8Array.from(mask);
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let x = 0; x <= r && x < w; x++) sum += mask[row + x];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum > 0 ? 1 : 0;
        if (x + r + 1 < w) sum += mask[row + x + r + 1];
        if (x - r >= 0) sum -= mask[row + x - r];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = 0; y <= r && y < h; y++) sum += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = sum > 0 ? 1 : 0;
        if (y + r + 1 < h) sum += tmp[(y + r + 1) * w + x];
        if (y - r >= 0) sum -= tmp[(y - r) * w + x];
      }
    }
    return out;
  },

  /* The average of each pixel's 3 × 3 neighbourhood (a tiny blur that softens a mask's edges). */
  box3(mask, w, h) {
    const tmp = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const p = row + x;
        tmp[p] = mask[p] + (x > 0 ? mask[p - 1] : mask[p]) + (x < w - 1 ? mask[p + 1] : mask[p]);
      }
    }
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const p = row + x;
        out[p] = (tmp[p] + (y > 0 ? tmp[p - w] : tmp[p]) + (y < h - 1 ? tmp[p + w] : tmp[p])) / 9;
      }
    }
    return out;
  },

  /*
   * Carry colors outward: each `into` pixel within `steps` pixels of a `from` pixel (moving only
   * through `into` pixels) takes the RGB of the nearest one. data is RGBA, changed in place.
   * Returns a 0/1 mask of the pixels that took a color.
   */
  spread(data, from, into, w, h, steps) {
    const n = w * h;
    const owner = new Int32Array(n).fill(-1);
    const queue = new Int32Array(n);
    const got = new Uint8Array(n);
    let tail = 0;
    for (let p = 0; p < n; p++) {
      if (!from[p]) continue;
      owner[p] = p;
      const x = p % w;
      if ((x > 0 && into[p - 1]) || (x < w - 1 && into[p + 1]) || (p >= w && into[p - w]) || (p < n - w && into[p + w])) {
        queue[tail++] = p;
      }
    }
    const visit = (q, src) => {
      if (into[q] && owner[q] < 0) {
        owner[q] = src;
        got[q] = 1;
        queue[tail++] = q;
      }
    };
    let head = 0;
    for (let step = 0; step < steps && head < tail; step++) {
      const end = tail;
      for (; head < end; head++) {
        const p = queue[head];
        const src = owner[p];
        const x = p % w;
        if (x > 0) visit(p - 1, src);
        if (x < w - 1) visit(p + 1, src);
        if (p >= w) visit(p - w, src);
        if (p < n - w) visit(p + w, src);
      }
    }
    for (let p = 0; p < n; p++) {
      if (!got[p]) continue;
      const s = owner[p] * 4;
      const d = p * 4;
      data[d] = data[s];
      data[d + 1] = data[s + 1];
      data[d + 2] = data[s + 2];
    }
    return got;
  },

  /* The ink with its dark rim: pixels within r of the ink that are as dark as ink, even if colorful.
     (Where black meets a colored fill, the mixed pixels at the edge are colorful, so they count as
     color, which makes a black dot on color look smaller than it is.) Only where `member` is 1. */
  inkBody(ink, L, inkCut, w, h, r, member = null) {
    const near = this.dilate(ink, w, h, r);
    const out = new Uint8Array(w * h);
    for (let p = 0; p < out.length; p++) {
      out[p] = ink[p] || (near[p] && L[p] <= inkCut && (!member || member[p])) ? 1 : 0;
    }
    return out;
  },

  /* Each pixel's distance from the nearest pixel that isn't ink (0 off the ink). */
  depth(ink, w, h) {
    const away = new Uint8Array(w * h);
    for (let p = 0; p < away.length; p++) away[p] = ink[p] ? 0 : 1;
    return StudioImage.distance(away, w, h);
  },

  /* Half the width of a typical line, in pixels: along the middle of a line (where the distance from
     the paper is highest across it), the middle value of that distance over all the lines. */
  lineHalfWidth(ink, w, h) {
    const d = this.depth(ink, w, h);
    const hist = new Uint32Array(1024); // quarter pixel steps
    let total = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1, p = y * w + 1; x < w - 1; x++, p++) {
        if (!ink[p]) continue;
        const v = d[p];
        if (v < d[p - 1] || v < d[p + 1] || v < d[p - w] || v < d[p + w]
          || v < d[p - w - 1] || v < d[p - w + 1] || v < d[p + w - 1] || v < d[p + w + 1]) continue;
        hist[Math.min(1023, Math.round(v * 4))] += 1;
        total += 1;
      }
    }
    if (!total) return 1;
    for (let i = 0, acc = 0; i < 1024; i++) {
      acc += hist[i];
      if (acc >= total / 2) return Math.max(0.5, i / 4);
    }
    return 1;
  },

  /* The mask grown by up to `steps` pixels, moving only through `through` pixels (changed in place). */
  reach(mask, through, w, h, steps) {
    const n = w * h;
    const queue = new Int32Array(n);
    let tail = 0;
    for (let p = 0; p < n; p++) if (mask[p]) queue[tail++] = p;
    const visit = (q) => {
      if (!mask[q] && through[q]) {
        mask[q] = 1;
        queue[tail++] = q;
      }
    };
    let head = 0;
    for (let step = 0; step < steps && head < tail; step++) {
      const end = tail;
      for (; head < end; head++) {
        const p = queue[head];
        const x = p % w;
        if (x > 0) visit(p - 1);
        if (x < w - 1) visit(p + 1);
        if (p >= w) visit(p - w);
        if (p < n - w) visit(p + w);
      }
    }
    return mask;
  },

  /* The value (0-255) below which `share` (0-1) of the values lie, counting only where mask is 1.
     -1 when the mask is empty. */
  percentile(values, mask, share) {
    const hist = new Uint32Array(256);
    let count = 0;
    for (let i = 0; i < values.length; i++) {
      if (mask[i]) {
        hist[values[i]] += 1;
        count += 1;
      }
    }
    if (!count) return -1;
    for (let v = 0, acc = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= share * count) return v;
    }
    return 255;
  },

  /* Boxes { x0, y0, x1, y1 } in reading order: rows from top to bottom, left to right in a row. */
  readingOrder(items) {
    const rows = [];
    items.slice().sort((a, b) => a.y0 - b.y0).forEach((it) => {
      const cy = (it.y0 + it.y1) / 2;
      const row = rows.find((r) => cy >= r.y0 && cy <= r.y1);
      if (row) {
        row.items.push(it);
        row.y0 = Math.min(row.y0, it.y0);
        row.y1 = Math.max(row.y1, it.y1);
      } else {
        rows.push({ y0: it.y0, y1: it.y1, items: [it] });
      }
    });
    rows.sort((a, b) => a.y0 - b.y0);
    return rows.flatMap((r) => r.items.sort((a, b) => a.x0 - b.x0));
  },

  /* How much two boxes overlap: 0 (not at all) to 1 (the same box). */
  overlap(a, b) {
    const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
    const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
    const inter = ix * iy;
    const union = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
    return union > 0 ? inter / union : 0;
  },

  /* k-means on colors (Float32Array, r g b per color): up to k centers [r, g, b, count]. Starts with
     k-means++ and a fixed seed, so the same picture always gives the same colors. */
  kmeans(samples, k, rounds = 8) {
    const m = Math.floor(samples.length / 3);
    if (!m) return [];
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const dist = (i, c) => {
      const dr = samples[3 * i] - c[0];
      const dg = samples[3 * i + 1] - c[1];
      const db = samples[3 * i + 2] - c[2];
      return dr * dr + dg * dg + db * db;
    };
    const pick = (i) => [samples[3 * i], samples[3 * i + 1], samples[3 * i + 2], 0];
    const centers = [pick(Math.floor(rand() * m))];
    const d2 = new Float64Array(m).fill(Infinity);
    while (centers.length < Math.min(k, m)) {
      const last = centers[centers.length - 1];
      let total = 0;
      for (let i = 0; i < m; i++) {
        d2[i] = Math.min(d2[i], dist(i, last));
        total += d2[i];
      }
      if (total <= 0) break;
      let target = rand() * total;
      let i = 0;
      for (; i < m - 1; i++) {
        target -= d2[i];
        if (target <= 0) break;
      }
      centers.push(pick(i));
    }
    for (let round = 0; round < rounds; round++) {
      const sums = centers.map(() => [0, 0, 0, 0]);
      for (let i = 0; i < m; i++) {
        let best = 0;
        let bd = Infinity;
        for (let c = 0; c < centers.length; c++) {
          const d = dist(i, centers[c]);
          if (d < bd) {
            bd = d;
            best = c;
          }
        }
        const s = sums[best];
        s[0] += samples[3 * i];
        s[1] += samples[3 * i + 1];
        s[2] += samples[3 * i + 2];
        s[3] += 1;
      }
      centers.forEach((c, j) => {
        const s = sums[j];
        if (s[3]) {
          c[0] = s[0] / s[3];
          c[1] = s[1] / s[3];
          c[2] = s[2] / s[3];
        }
        c[3] = s[3];
      });
    }
    return centers;
  },

  /* Fewer colors: drop the rare ones (under 0.4% of the samples) and join ones that look alike. */
  mergeColors(centers, total) {
    const kept = [];
    centers.slice().sort((a, b) => b[3] - a[3]).forEach((c) => {
      if (c[3] < total * 0.004) return;
      const near = kept.find((k) => Math.hypot(k[0] - c[0], k[1] - c[1], k[2] - c[2]) < 30);
      if (near) {
        const t = near[3] + c[3];
        for (let i = 0; i < 3; i++) near[i] = (near[i] * near[3] + c[i] * c[3]) / t;
        near[3] = t;
      } else {
        kept.push(c.slice());
      }
    });
    return kept;
  },

  /* Each labelled pixel takes the most common label around it (3 × 3); 255 means "no label". */
  majority(labels, w, h) {
    const out = Uint8Array.from(labels);
    const counts = new Uint16Array(256);
    const seen = new Uint8Array(9);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        if (labels[p] === 255) continue;
        let ns = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const l = labels[p + dy * w + dx];
            if (l === 255) continue;
            if (!counts[l]) seen[ns++] = l;
            counts[l] += 1;
          }
        }
        let best = labels[p];
        let bestCount = 0;
        for (let i = 0; i < ns; i++) {
          const l = seen[i];
          if (counts[l] > bestCount) {
            bestCount = counts[l];
            best = l;
          }
          counts[l] = 0;
        }
        out[p] = best;
      }
    }
    return out;
  },

  /*
   * SVG path data for closed loops of points [x0, y0, x1, y1, ...]: smooth curves through the points,
   * with sharp turns (more than `corner` radians) kept as corners. The curve's direction at a point is
   * the line from the point before to the point after (so straight runs stay straight), and each
   * curve's handles are a third of its own length, so curves never loop back on themselves.
   * (StudioTrace.pathData's Catmull-Rom curves can, where long and short segments meet, which leaves
   * specks and notches in filled shapes.) scale, dx and dy move every point; digits rounds them.
   */
  pathData(loops, { scale = 1, dx = 0, dy = 0, digits = 2, corner = 1 } = {}) {
    const cosCorner = Math.cos(corner);
    const f = (v) => +v.toFixed(digits);
    return loops.map((loop) => {
      const n = loop.length / 2;
      if (n < 3) return "";
      const X = (i) => loop[2 * (((i % n) + n) % n)];
      const Y = (i) => loop[2 * (((i % n) + n) % n) + 1];
      const tx = new Float64Array(n);
      const ty = new Float64Array(n);
      const sharp = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const ax = X(i) - X(i - 1);
        const ay = Y(i) - Y(i - 1);
        const bx = X(i + 1) - X(i);
        const by = Y(i + 1) - Y(i);
        if ((ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1)) < cosCorner) {
          sharp[i] = 1;
          continue;
        }
        const lm = Math.hypot(ax + bx, ay + by) || 1;
        tx[i] = (ax + bx) / lm;
        ty[i] = (ay + by) / lm;
      }
      const P = (x, y) => `${f(x * scale + dx)} ${f(y * scale + dy)}`;
      let d = `M${P(X(0), Y(0))}`;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x0 = X(i);
        const y0 = Y(i);
        const x1 = X(i + 1);
        const y1 = Y(i + 1);
        const third = Math.hypot(x1 - x0, y1 - y0) / 3;
        const c1 = sharp[i] ? P(x0 + (x1 - x0) / 3, y0 + (y1 - y0) / 3) : P(x0 + tx[i] * third, y0 + ty[i] * third);
        const c2 = sharp[j] ? P(x1 - (x1 - x0) / 3, y1 - (y1 - y0) / 3) : P(x1 - tx[j] * third, y1 - ty[j] * third);
        d += `C${c1} ${c2} ${P(x1, y1)}`;
      }
      return `${d}Z`;
    }).join("");
  },

  hex(r, g, b) {
    return `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
  },

  rgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    const v = m ? parseInt(m[1], 16) : 0;
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  },

  /* A canvas made smaller to `width` pixels wide, in halving steps so thin lines stay smooth. */
  shrink(c, width) {
    if (c.width <= width) return c;
    let cur = c;
    while (cur.width > width * 2) {
      const half = StudioCanvas.make(cur.width / 2, cur.height / 2);
      const ctx = half.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(cur, 0, 0, half.width, half.height);
      cur = half;
    }
    const out = StudioCanvas.make(width, Math.max(1, Math.round((c.height * width) / c.width)));
    const ctx = out.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(cur, 0, 0, out.width, out.height);
    return out;
  },
};

const StudioCleanArt = {
  WORK_SIDE: 1400,        // the work copy's longest side, in pixels (the live preview works on it)
  PREVIEW_SIDE: 1000,     // the selected drawing's preview, longest side
  THUMB_SIDE: 240,        // the small pictures in "Drawings found"
  WEB_WIDTH: 900,         // "For the website"
  FULL_PIXELS: 6000000,   // full size stops at about 6 million pixels a drawing (phones run out of memory)
  CREAM: "#f2ead3",       // the site's cream: the ink's color on the dark page

  root: null,
  els: {},
  state: null,
  timer: 0,
  waiting: 0,

  init(id) {
    const root = document.getElementById(id);
    if (!root || root.dataset.enhanced) return;
    root.dataset.enhanced = "true";
    this.root = root;
    const $ = (name) => root.querySelector(`#${id}-${name}`);
    this.els = {
      drop: $("drop"), file: $("file"), fileName: $("file-name"),
      ink: $("ink"), inkOut: $("ink-out"), inkAuto: $("ink-auto"),
      sense: $("sense"), senseOut: $("sense-out"), specks: $("specks"), specksOut: $("specks-out"),
      keep: $("keep"), colorField: $("color-field"), color: $("color"),
      split: $("split"), gapField: $("gap-field"), gap: $("gap"), gapOut: $("gap-out"),
      zipPng: $("zip-png"), zipLayers: $("zip-layers"), zipSvg: $("zip-svg"), svgColors: $("svg-colors"), zip: $("zip"),
      bgHint: $("bg-hint"), frame: $("frame"), empty: $("empty"), canvas: $("canvas"), sizeNote: $("size-note"),
      png: $("png"), colorLayer: $("color-layer"), inkLayer: $("ink-layer"), svg: $("svg"), status: $("status"),
      found: $("found"), all: $("all"), none: $("none"), overview: $("overview"), pieces: $("pieces"),
      showColor: $("show-color"), showBoth: $("show-both"),
    };
    this.state = {
      pic: null,        // the picture: { image, width, height, name }
      work: null,       // the work copy: size, scale, cleaned pixels, lightness, colorfulness
      paper: null,      // the paper map: a small canvas, one pixel per block
      analysis: null,   // the current cuts and masks on the work copy
      labels: null,     // which drawing each work copy pixel belongs to
      pieces: [],       // the drawings found
      selected: 0,
      preview: null,    // the selected drawing's layers at preview size
      autoInk: 55,
      inkAuto: true,
    };
    this.bindEvents();
    this.syncKeep();
    this.updateButtons();
  },

  bindEvents() {
    const e = this.els;
    const open = (files) => this.open(files[0]);
    StudioFiles.dropZone(e.drop, { onFiles: open, multiple: false });
    StudioSamples.attach(e.drop, { onFiles: open });
    StudioFiles.dropZone(e.frame, { onFiles: open, multiple: false, paste: false });

    const analyzeSoon = () => this.schedule(this.LATER.analyze);
    StudioUI.range(e.ink, e.inkOut);
    StudioUI.range(e.sense, e.senseOut);
    StudioUI.range(e.specks, e.specksOut);
    StudioUI.range(e.gap, e.gapOut);
    e.ink.addEventListener("input", () => {
      this.state.inkAuto = false;
      e.inkAuto.disabled = !this.state.work;
      analyzeSoon();
    });
    e.inkAuto.addEventListener("click", () => this.useAutoInk());
    e.sense.addEventListener("input", analyzeSoon);
    e.specks.addEventListener("input", analyzeSoon);
    e.keep.addEventListener("change", () => {
      this.syncKeep();
      this.analyze();
    });
    e.color.addEventListener("input", () => this.schedule(this.LATER.recolor, 80));
    e.split.addEventListener("change", () => {
      e.gapField.hidden = !e.split.checked;
      this.findPieces();
    });
    e.gap.addEventListener("input", () => this.schedule(this.LATER.pieces));

    this.root.querySelectorAll('input[name="t-clean-art-size"]').forEach((r) => r.addEventListener("change", () => this.updateSizeNote()));
    this.root.querySelectorAll('input[name="t-clean-art-show"], input[name="t-clean-art-bg"]').forEach((r) => r.addEventListener("change", () => this.showPreview()));
    [e.zipPng, e.zipLayers, e.zipSvg].forEach((c) => c.addEventListener("change", () => this.updateButtons()));

    e.png.addEventListener("click", () => this.downloadOne("png", e.png));
    e.colorLayer.addEventListener("click", () => this.downloadOne("color", e.colorLayer));
    e.inkLayer.addEventListener("click", () => this.downloadOne("ink", e.inkLayer));
    e.svg.addEventListener("click", () => this.downloadOne("svg", e.svg));
    e.zip.addEventListener("click", () => this.downloadZip());
    e.all.addEventListener("click", () => this.includeAll(true));
    e.none.addEventListener("click", () => this.includeAll(false));
    e.overview.addEventListener("click", (ev) => this.pickFromOverview(ev));

    e.pieces.addEventListener("click", (ev) => {
      const thumb = ev.target.closest(".t-clean-art__thumb");
      if (thumb) this.select(Number(thumb.closest("li").dataset.index));
    });
    e.pieces.addEventListener("input", (ev) => {
      const li = ev.target.closest("li");
      const piece = li && this.state.pieces[Number(li.dataset.index)];
      if (!piece || ev.target.type !== "text") return;
      piece.name = ev.target.value;
      piece.named = true;
      if (Number(li.dataset.index) === this.state.selected) this.describePreview();
    });
    e.pieces.addEventListener("change", (ev) => {
      const li = ev.target.closest("li");
      const piece = li && this.state.pieces[Number(li.dataset.index)];
      if (!piece || ev.target.type !== "checkbox") return;
      piece.include = ev.target.checked;
      li.classList.toggle("is-left-out", !piece.include);
      this.updateButtons();
    });
  },

  /* ---------- Work that waits until a slider stops moving ---------- */

  LATER: { recolor: 1, pieces: 2, analyze: 3 },  // bigger jobs include the smaller ones

  schedule(job, ms = 220) {
    this.waiting = Math.max(this.waiting || 0, job);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), ms);
  },

  /* Do the waiting job now (downloads call this, so files always match the sliders). */
  flush() {
    clearTimeout(this.timer);
    const job = this.waiting || 0;
    this.waiting = 0;
    if (job >= this.LATER.analyze) this.analyze();
    else if (job >= this.LATER.pieces) this.findPieces();
    else if (job >= this.LATER.recolor) this.recolor();
  },

  /* A job is starting: a waiting job it covers isn't needed any more. */
  covers(job) {
    if ((this.waiting || 0) <= job) {
      clearTimeout(this.timer);
      this.waiting = 0;
    }
  },

  /* ---------- Opening a picture ---------- */

  async open(file) {
    if (!file) return;
    const e = this.els;
    StudioUI.say(e.status, "Opening your picture…");
    let pic;
    try {
      pic = await StudioFiles.loadImage(file);
    } catch (err) {
      StudioUI.say(e.status, err.message, "error");
      return;
    }
    StudioUI.say(e.status, "Taking the paper out…");
    await StudioUI.nextFrame();
    try {
      this.prepare(pic);
    } catch (err) {
      console.error(err);
      StudioUI.say(e.status, "Couldn't work with that picture. Try a smaller one, or a JPG or PNG.", "error");
      return;
    }
    e.fileName.hidden = false;
    e.fileName.textContent = file.name || "Pasted picture";
    this.analyze();
  },

  /* The work copy, the paper map and the cleaned work copy (these don't change with the sliders). */
  prepare(pic) {
    const st = this.state;
    const M = StudioCleanArtMath;
    const s = StudioCanvas.limit(pic.width, pic.height, this.WORK_SIDE);
    const W = Math.max(1, Math.round(pic.width * s));
    const H = Math.max(1, Math.round(pic.height * s));
    const c = StudioCanvas.make(W, H);
    const ctx = StudioCanvas.context(c, true);
    ctx.fillStyle = "#ffffff"; // see through parts of a picture count as white paper
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(pic.image, 0, 0, W, H);
    const src = ctx.getImageData(0, 0, W, H).data;
    const block = Math.max(4, Math.round(Math.max(W, H) / 90));
    const grid = M.paperGrid(src, W, H, block);
    const paper = StudioCanvas.make(grid.gw, grid.gh);
    paper.getContext("2d").putImageData(new ImageData(grid.rgb, grid.gw, grid.gh), 0, 0);
    st.pic = pic;
    st.paper = { canvas: paper, block, gw: grid.gw, gh: grid.gh };
    st.work = { W, H, ax: W / pic.width, ay: H / pic.height };
    const field = this.paperField({ x0: 0, y0: 0 }, s, W, H, st.work.ax, st.work.ay);
    st.work.norm = M.normalize(src, field, W * H);
    Object.assign(st.work, M.lightChroma(st.work.norm, W * H));
    st.autoInk = this.autoInk(st.work.L, st.work.C);
    st.pieces = [];
    st.selected = 0;
    st.inkAuto = true;
    this.setInk(st.autoInk);
    this.els.inkAuto.disabled = true;
  },

  /*
   * The paper map for part of the picture: an RGBA array for an ow × oh canvas whose pixel (u, v)
   * shows picture pixel (box.x0 + u / s, box.y0 + v / s). Smoothly stretched from the small map.
   */
  paperField(box, s, ow, oh, ax = this.state.work.ax, ay = this.state.work.ay) {
    const { canvas, block, gw, gh } = this.state.paper;
    const f = StudioCanvas.make(ow, oh);
    const ctx = StudioCanvas.context(f, true);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low"; // plain bilinear: smooth, and never overshoots
    ctx.drawImage(canvas, -box.x0 * s, -box.y0 * s, ((gw * block) / ax) * s, ((gh * block) / ay) * s);
    return ctx.getImageData(0, 0, ow, oh).data;
  },

  /* Otsu's cut between dark and light over the plain pixels, as an "Ink strength" position. */
  autoInk(L, C) {
    const plain = new Uint8Array(L.length);
    let m = 0;
    for (let p = 0; p < L.length; p++) if (C[p] < 40) plain[m++] = L[p];
    if (m < 100) return 55;
    const cut = Math.min(215, Math.max(70, StudioImage.otsu(plain.subarray(0, m))));
    return Math.round((cut - 40) / 1.9);
  },

  setInk(value) {
    this.els.ink.value = String(value);
    this.els.inkOut.textContent = String(value);
  },

  useAutoInk() {
    this.state.inkAuto = true;
    this.setInk(this.state.autoInk);
    this.els.inkAuto.disabled = true;
    this.analyze();
    this.els.ink.focus();
  },

  /* ---------- Finding ink, color and drawings on the work copy ---------- */

  analyze() {
    const st = this.state;
    const e = this.els;
    const M = StudioCleanArtMath;
    this.covers(this.LATER.analyze);
    if (!st.work) return;
    const { W, H, L, C } = st.work;
    const n = W * H;
    const inkCut = 40 + 1.9 * Number(e.ink.value);
    const chromaCut = 70 - 0.6 * Number(e.sense.value);
    const ink = new Uint8Array(n);
    const color = new Uint8Array(n);
    for (let p = 0; p < n; p++) if (L[p] <= inkCut && C[p] < chromaCut) ink[p] = 1;
    // Colorful pixels right beside ink are often just the camera's color fringes: they must be
    // clearly colorful to count.
    const nearInk = M.dilate(ink, W, H, 1);
    for (let p = 0; p < n; p++) {
      const k = C[p];
      if (k >= chromaCut && L[p] < 252 && (k >= 2 * chromaCut || !nearInk[p])) color[p] = 1;
    }
    let union = new Uint8Array(n);
    for (let p = 0; p < n; p++) union[p] = ink[p] | color[p];
    const minAreaFrac = (Number(e.specks.value) / 100) ** 2 * 0.0004;
    union = StudioImage.removeSpecks(union, W, H, Math.round(minAreaFrac * n));
    const edge = this.edgeBackground(union, W, H);
    for (let p = 0; p < n; p++) {
      if (edge && edge[p]) union[p] = 0;
      ink[p] &= union[p];
      color[p] &= union[p];
    }
    // The ink's darkest typical level (where the soft edge ramp reaches full ink), its color, and
    // about how wide the lines are (for carrying colors under them).
    // (The darkest fifth of the ink, plus room for the camera's noise, so solid lines stay solid.)
    let inkCore = M.percentile(L, ink, 0.2);
    inkCore = inkCore < 0 ? 40 : inkCore + 15;
    inkCore = Math.max(0, Math.min(inkCore, inkCut - 25));
    let area = 0;
    let rim = 0;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let sn = 0;
    const norm = st.work.norm;
    for (let p = 0; p < n; p++) {
      if (!ink[p]) continue;
      area += 1;
      const x = p % W;
      if (x === 0 || x === W - 1 || p < W || p >= n - W || !ink[p - 1] || !ink[p + 1] || !ink[p - W] || !ink[p + W]) rim += 1;
      if (L[p] <= inkCore + 12) {
        sr += norm[4 * p];
        sg += norm[4 * p + 1];
        sb += norm[4 * p + 2];
        sn += 1;
      }
    }
    const inkHalf = 1.5 * (area / Math.max(1, rim));
    st.analysis = {
      inkCut,
      chromaCut,
      hi: Math.min(250, Math.max(inkCut + 15, 236)),
      inkCore,
      inkRGB: sn ? [sr / sn, sg / sn, sb / sn] : [17, 17, 17],
      inkHalfSrc: inkHalf / st.work.ax,
      // Half a typical line's width (in picture pixels): ink much thicker than this is a filled area.
      lineHalfSrc: M.lineHalfWidth(M.inkBody(ink, L, inkCut, W, H, 1), W, H) / st.work.ax,
      minAreaFrac,
      union,
      ink,
      color,
      edge,
      keep: e.keep.checked,
    };
    this.makeWorkArt();
    this.findPieces();
  },

  /* A dark area running along the edge of a photo (the table around the paper) isn't a drawing. */
  edgeBackground(mask, W, H) {
    const { labels, list } = StudioImage.pieces(mask, W, H);
    if (!list.length) return null;
    const border = new Map();
    const count = (p) => {
      const id = labels[p];
      if (id) border.set(id, (border.get(id) || 0) + 1);
    };
    for (let x = 0; x < W; x++) {
      count(x);
      count((H - 1) * W + x);
    }
    for (let y = 1; y < H - 1; y++) {
      count(y * W);
      count(y * W + W - 1);
    }
    const n = W * H;
    const perimeter = 2 * (W + H);
    const drop = new Set(list.filter((p) => (border.get(p.id) || 0) >= 0.15 * perimeter && p.area >= 0.01 * n).map((p) => p.id));
    if (!drop.size) return null;
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (labels[i] && drop.has(labels[i])) out[i] = 1;
    return out;
  },

  /* How much ink a pixel near the ink is (0-1): darker means more; colorful pixels aren't ink. */
  inkAlpha(l, c, an) {
    const a = Math.min((an.hi - l) / (an.hi - an.inkCore), 2 - c / an.chromaCut, 1);
    return a > 0 ? a : 0;
  },

  /* The cleaned work copy (colors and ink together): for the overview and the small pictures. */
  makeWorkArt() {
    const st = this.state;
    const an = st.analysis;
    const { W, H, norm, L, C } = st.work;
    const n = W * H;
    const img = new ImageData(W, H);
    const d = img.data;
    const [ir, ig, ib] = an.keep ? an.inkRGB : StudioCleanArtMath.rgb(this.els.color.value);
    const band = StudioCleanArtMath.dilate(an.ink, W, H, 1);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      let a = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      if (an.color[p]) {
        a = 1;
        if (an.keep) {
          r = norm[i];
          g = norm[i + 1];
          b = norm[i + 2];
        } else {
          r = ir;
          g = ig;
          b = ib;
        }
      }
      const k = band[p] ? this.inkAlpha(L[p], C[p], an) : 0;
      if (k > 0) {
        const ao = k + a * (1 - k);
        r = (ir * k + r * a * (1 - k)) / ao;
        g = (ig * k + g * a * (1 - k)) / ao;
        b = (ib * k + b * a * (1 - k)) / ao;
        a = ao;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = a * 255;
    }
    const c = StudioCanvas.make(W, H);
    c.getContext("2d").putImageData(img, 0, 0);
    st.work.art = c;
  },

  /* Group ink and color into drawings (or one drawing when splitting is off). */
  findPieces() {
    const st = this.state;
    const e = this.els;
    const M = StudioCleanArtMath;
    const an = st.analysis;
    this.covers(this.LATER.pieces);
    if (!an) return;
    const { W, H, ax, ay } = st.work;
    const n = W * H;
    let grown;
    if (e.split.checked) {
      const r = Math.max(2, (Number(e.gap.value) / 100) * 0.06 * Math.hypot(W, H));
      grown = StudioImage.grow(an.union, W, H, r);
    } else {
      grown = StudioImage.grow(an.union, W, H, 3);
      for (let p = 0; p < n; p++) if (grown[p]) grown[p] = 1;
    }
    let labels;
    if (e.split.checked) {
      labels = StudioImage.pieces(grown, W, H).labels;
    } else {
      labels = new Int32Array(n);
      for (let p = 0; p < n; p++) labels[p] = grown[p];
    }
    // Each drawing's box: around its ink and color, not the gap around them.
    const boxes = new Map();
    for (let p = 0; p < n; p++) {
      if (!an.union[p]) continue;
      const id = labels[p];
      const x = p % W;
      const y = (p - x) / W;
      let b = boxes.get(id);
      if (!b) {
        b = { label: id, x0: x, y0: y, x1: x, y1: y, area: 0 };
        boxes.set(id, b);
      }
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      b.y1 = y;
      b.area += 1;
    }
    const tiny = 0.02 * Math.max(W, H);
    let found = [...boxes.values()];
    if (e.split.checked) found = found.filter((b) => Math.max(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1) >= tiny);
    found = M.readingOrder(found);
    const base = st.pic.name || "drawing";
    const old = st.pieces;
    const oldSelected = old[st.selected];
    const pieces = found.map((b) => {
      const pad = Math.max(4, 0.03 * Math.max(b.x1 - b.x0 + 1, b.y1 - b.y0 + 1));
      const abox = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + 1 + pad, y1: b.y1 + 1 + pad };
      return {
        label: b.label,
        abox,
        box: { x0: abox.x0 / ax, y0: abox.y0 / ay, x1: abox.x1 / ax, y1: abox.y1 / ay },
        name: "",
        named: false,
        include: true,
      };
    });
    // Keep the names and choices of drawings that are still there.
    const taken = new Set();
    let selected = 0;
    pieces.forEach((p, i) => {
      let best = null;
      let bestOverlap = 0.5;
      old.forEach((o) => {
        const v = M.overlap(o.box, p.box);
        if (!taken.has(o) && v > bestOverlap) {
          best = o;
          bestOverlap = v;
        }
      });
      if (best) {
        taken.add(best);
        p.include = best.include;
        if (best.named) {
          p.name = best.name;
          p.named = true;
        }
        if (best === oldSelected) selected = i;
      }
      if (!p.named) p.name = pieces.length === 1 ? base : `${base}-${i + 1}`;
    });
    st.labels = labels;
    st.pieces = pieces;
    st.selected = selected;
    st.preview = null;
    this.renderPieces();
    this.renderOverview();
    this.showSelected();
    this.updateButtons();
    this.sayFound();
  },

  sayFound() {
    const st = this.state;
    const count = st.pieces.length;
    let text;
    if (!count) text = "No drawing found. Try turning up the ink strength or the color sensitivity.";
    else if (!this.els.split.checked) text = "Your drawing is ready.";
    else if (count === 1) text = "Found 1 drawing.";
    else text = `Found ${count} drawings. Pick one to see it bigger.`;
    if (count && st.analysis.edge) text += " A dark area along the edge of the photo was left out.";
    StudioUI.say(this.els.status, text, count ? "" : "error");
  },

  /* ---------- Making one drawing's layers (any size) ---------- */

  /* Which pixels of a drawing's box belong to that drawing (looked up on the work copy). */
  membership(piece, s, ow, oh) {
    const st = this.state;
    const { W, H, ax, ay } = st.work;
    const edge = st.analysis.edge;
    const b = piece.box;
    const out = new Uint8Array(ow * oh);
    const cols = new Int32Array(ow);
    for (let u = 0; u < ow; u++) {
      const x = Math.floor((b.x0 + (u + 0.5) / s) * ax);
      cols[u] = x >= 0 && x < W ? x : -1;
    }
    for (let v = 0; v < oh; v++) {
      const y = Math.floor((b.y0 + (v + 0.5) / s) * ay);
      if (y < 0 || y >= H) continue;
      const row = y * W;
      for (let u = 0; u < ow; u++) {
        if (cols[u] < 0) continue;
        const k = row + cols[u];
        if (st.labels[k] === piece.label && !(edge && edge[k])) out[v * ow + u] = 1;
      }
    }
    return out;
  },

  /*
   * A drawing at scale s (output pixels per picture pixel): { w, h, color, ink } where color is the
   * color layer canvas (null when "Keep colors" is off) and ink the ink layer canvas (black + alpha).
   */
  renderPiece(piece, s) {
    const M = StudioCleanArtMath;
    const st = this.state;
    const an = st.analysis;
    const pic = st.pic;
    const b = piece.box;
    const ow = Math.max(1, Math.round((b.x1 - b.x0) * s));
    const oh = Math.max(1, Math.round((b.y1 - b.y0) * s));
    const n = ow * oh;
    // The photo, on white where the box reaches past its edges.
    const c = StudioCanvas.make(ow, oh);
    const ctx = StudioCanvas.context(c, true);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, ow, oh);
    const sx0 = Math.max(0, b.x0);
    const sy0 = Math.max(0, b.y0);
    const sx1 = Math.min(pic.width, b.x1);
    const sy1 = Math.min(pic.height, b.y1);
    if (sx1 > sx0 && sy1 > sy0) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(pic.image, sx0, sy0, sx1 - sx0, sy1 - sy0, (sx0 - b.x0) * s, (sy0 - b.y0) * s, (sx1 - sx0) * s, (sy1 - sy0) * s);
    }
    const norm = M.normalize(ctx.getImageData(0, 0, ow, oh).data, this.paperField(b, s, ow, oh), n);
    const { L, C } = M.lightChroma(norm, n);
    const member = this.membership(piece, s, ow, oh);

    // Ink and color, with the same cuts as on the work copy.
    const ink = new Uint8Array(n);
    for (let p = 0; p < n; p++) if (member[p] && L[p] <= an.inkCut && C[p] < an.chromaCut) ink[p] = 1;
    const nearInk = M.dilate(ink, ow, oh, Math.max(1, Math.round(s / st.work.ax)));
    const color = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      const k = C[p];
      if (member[p] && k >= an.chromaCut && L[p] < 252 && (k >= 2 * an.chromaCut || !nearInk[p])) color[p] = 1;
    }
    let union = new Uint8Array(n);
    for (let p = 0; p < n; p++) union[p] = ink[p] | color[p];
    union = StudioImage.removeSpecks(union, ow, oh, Math.round(an.minAreaFrac * pic.width * pic.height * s * s));
    for (let p = 0; p < n; p++) {
      ink[p] &= union[p];
      color[p] &= union[p];
    }

    // The ink's soft edges: near the ink, each pixel is as much ink as it is dark.
    const band = M.dilate(ink, ow, oh, Math.max(1, Math.round(2.5 * s)));
    const inkA = new Float32Array(n);
    for (let p = 0; p < n; p++) if (band[p] && member[p]) inkA[p] = this.inkAlpha(L[p], C[p], an);
    const soft = M.box3(color, ow, oh);
    const colorA = new Float32Array(n);
    const hasColor = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      colorA[p] = Math.max(0, Math.min(1, 1.5 * soft[p] - 0.25));
      hasColor[p] = colorA[p] > 0 ? 1 : 0;
    }
    const nearColor = M.dilate(hasColor, ow, oh, 1);

    if (!an.keep) {
      // One ink color: the lines and the colors together, solid where a line meets a color.
      const solid = new Uint8Array(n);
      for (let p = 0; p < n; p++) solid[p] = color[p] || (inkA[p] > 0 && nearColor[p]) ? 1 : 0;
      const solidSoft = M.box3(solid, ow, oh);
      const one = new Uint8ClampedArray(n * 4);
      for (let p = 0, i = 3; p < n; p++, i += 4) one[i] = 255 * Math.max(inkA[p], Math.min(1, 1.5 * solidSoft[p] - 0.25));
      const single = this.toCanvas(one, ow, oh);
      return { w: ow, h: oh, color: null, ink: single, allInk: single };
    }

    // Colors carried in from the inside of each color area: out to its soft edges (so the paper's
    // white doesn't show there) and under the lines (so there's no gap between the colors and the lines).
    const inside = new Uint8Array(n);
    for (let y = 1; y < oh - 1; y++) {
      for (let x = 1, p = y * ow + 1; x < ow - 1; x++, p++) {
        if (color[p] && color[p - 1] && color[p + 1] && color[p - ow] && color[p + ow]) inside[p] = 1;
      }
    }
    const into = new Uint8Array(n);
    for (let p = 0; p < n; p++) {
      if (!inside[p] && (hasColor[p] || inkA[p] >= 0.95 || (inkA[p] > 0 && nearColor[p]))) into[p] = 1;
    }
    const steps = Math.min(60, Math.max(4, Math.ceil(2 * an.inkHalfSrc * s) + 3));
    const got = M.spread(norm, inside, into, ow, oh, steps);
    for (let p = 0, i = 3; p < n; p++, i += 4) norm[i] = 255 * (got[p] && inkA[p] > 0 ? 1 : colorA[p]);

    // Filled black areas (an eye, a dot, a solid shape) go in the color layer in the pen's own black,
    // laid over whatever color is under them, so they stay black on the dark page too. The ink layer
    // keeps the lines. allInk keeps all the ink, lines and filled areas, for the SVG.
    const solid = this.solidAreas(M.inkBody(ink, L, an.inkCut, ow, oh, Math.max(1, Math.round(2 * s)), member),
      inkA, ow, oh, an.lineHalfSrc * s, Math.max(1, Math.round(2.5 * s)));
    const inkLayer = new Uint8ClampedArray(n * 4);
    const all = solid ? new Uint8ClampedArray(n * 4) : inkLayer;
    const [kr, kg, kb] = an.inkRGB;
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      const a = inkA[p];
      all[i + 3] = 255 * a;
      if (!solid || !solid[p] || a <= 0) {
        inkLayer[i + 3] = 255 * a;
        continue;
      }
      const under = norm[i + 3] / 255;
      const out = a + under * (1 - a);
      norm[i] = (kr * a + norm[i] * under * (1 - a)) / out;
      norm[i + 1] = (kg * a + norm[i + 1] * under * (1 - a)) / out;
      norm[i + 2] = (kb * a + norm[i + 2] * under * (1 - a)) / out;
      norm[i + 3] = 255 * out;
    }
    const lines = this.toCanvas(inkLayer, ow, oh);
    return { w: ow, h: oh, color: this.toCanvas(norm, ow, oh), ink: lines, allInk: solid ? this.toCanvas(all, ow, oh) : lines };
  },

  /*
   * The drawing's filled areas as a 0/1 mask (null when there are none): ink (`body`, see
   * StudioCleanArtMath.inkBody) deeper than about twice a typical line's half width (`half`, in these
   * pixels) from the nearest pixel that isn't ink, grown back out to the edge of the area (round, like
   * the area), then a little further along the ink (corners the round growth misses) and out over the
   * soft edge (`soft` pixels) so no light rim is left in the ink layer. Lines touching a filled area
   * keep all but a short stub.
   */
  solidAreas(body, inkA, w, h, half, soft) {
    const M = StudioCleanArtMath;
    const n = w * h;
    const deep = Math.max(2.5, 2.2 * half);
    const d = M.depth(body, w, h);
    const core = new Uint8Array(n);
    let any = false;
    for (let p = 0; p < n; p++) {
      if (d[p] > deep) {
        core[p] = 1;
        any = true;
      }
    }
    if (!any) return null;
    const grown = StudioImage.grow(core, w, h, deep);
    const solid = new Uint8Array(n);
    for (let p = 0; p < n; p++) solid[p] = grown[p] && body[p] ? 1 : 0;
    M.reach(solid, body, w, h, Math.ceil(0.6 * deep));
    const rim = M.dilate(solid, w, h, soft);
    for (let p = 0; p < n; p++) if (rim[p] && inkA[p] > 0) solid[p] = 1;
    return solid;
  },

  toCanvas(rgba, w, h) {
    const c = StudioCanvas.make(w, h);
    c.getContext("2d").putImageData(new ImageData(rgba, w, h), 0, 0);
    return c;
  },

  /* The ink layer in one color (black + alpha in, color + alpha out). */
  tint(ink, color) {
    const c = StudioCanvas.make(ink.width, ink.height);
    const ctx = c.getContext("2d");
    ctx.drawImage(ink, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  },

  /* The lines' color in the PNG: the pen's own color, or the chosen one when "Keep colors" is off. */
  inkHex() {
    const an = this.state.analysis;
    return an && an.keep ? StudioCleanArtMath.hex(...an.inkRGB) : this.els.color.value;
  },

  /* Both layers together: the PNG. */
  composite(layers) {
    const c = StudioCanvas.make(layers.w, layers.h);
    const ctx = c.getContext("2d");
    if (layers.color) ctx.drawImage(layers.color, 0, 0);
    ctx.drawImage(this.tint(layers.ink, this.inkHex()), 0, 0);
    return c;
  },

  /* ---------- Showing the drawings ---------- */

  boxSize(piece) {
    return { w: piece.box.x1 - piece.box.x0, h: piece.box.y1 - piece.box.y0 };
  },

  fullScale(piece) {
    const { w, h } = this.boxSize(piece);
    return Math.min(1, Math.sqrt(this.FULL_PIXELS / (w * h)));
  },

  /* The size a drawing downloads at: { w, h, small (narrower than the website size), capped }. */
  outputSize(piece) {
    const { w, h } = this.boxSize(piece);
    const sf = this.fullScale(piece);
    const fw = Math.max(1, Math.round(w * sf));
    const fh = Math.max(1, Math.round(h * sf));
    if (this.choice("size") === "web") {
      if (fw <= this.WEB_WIDTH) return { w: fw, h: fh, small: fw < this.WEB_WIDTH, capped: false };
      return { w: this.WEB_WIDTH, h: Math.max(1, Math.round((fh * this.WEB_WIDTH) / fw)), small: false, capped: false };
    }
    return { w: fw, h: fh, small: false, capped: sf < 1 };
  },

  choice(name) {
    const checked = this.root.querySelector(`input[name="t-clean-art-${name}"]:checked`);
    return checked ? checked.value : "";
  },

  renderPieces() {
    const st = this.state;
    const e = this.els;
    e.found.hidden = !st.pieces.length;
    e.pieces.innerHTML = st.pieces.map((p, i) => `
      <li class="t-clean-art__piece${p.include ? "" : " is-left-out"}" data-index="${i}">
        <button type="button" class="t-clean-art__thumb" aria-pressed="false" aria-label="Show drawing ${i + 1}">
          <span class="t-clean-art__num" aria-hidden="true">${i + 1}</span><canvas aria-hidden="true"></canvas>
        </button>
        <div class="t-field">
          <label for="t-clean-art-name-${i}">Name<span class="t-visually-hidden"> of drawing ${i + 1}</span></label>
          <input type="text" id="t-clean-art-name-${i}" value="${StudioUI.escape(p.name)}" spellcheck="false" autocomplete="off" autocapitalize="off">
        </div>
        <label class="t-check"><input type="checkbox" id="t-clean-art-use-${i}"${p.include ? " checked" : ""}><span>In the ZIP<span class="t-visually-hidden">, drawing ${i + 1}</span></span></label>
      </li>`).join("");
    this.drawThumbs();
    this.markSelected();
  },

  drawThumbs() {
    const st = this.state;
    if (!st.work || !st.work.art) return;
    this.els.pieces.querySelectorAll("li").forEach((li) => {
      const piece = st.pieces[Number(li.dataset.index)];
      const canvas = li.querySelector("canvas");
      if (!piece || !canvas) return;
      const a = piece.abox;
      const w = a.x1 - a.x0;
      const h = a.y1 - a.y0;
      const k = Math.min(1.5, this.THUMB_SIDE / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(st.work.art, a.x0, a.y0, w, h, 0, 0, canvas.width, canvas.height);
    });
  },

  markSelected() {
    this.els.pieces.querySelectorAll("li").forEach((li) => {
      const on = Number(li.dataset.index) === this.state.selected;
      li.classList.toggle("is-selected", on);
      li.querySelector(".t-clean-art__thumb").setAttribute("aria-pressed", String(on));
    });
  },

  /* The whole cleaned page, with a numbered box around each drawing. */
  renderOverview() {
    const st = this.state;
    const c = this.els.overview;
    if (!st.work || !st.work.art || !st.pieces.length) return;
    const { W, H } = st.work;
    const k = Math.min(1, 900 / Math.max(W, H));
    c.width = Math.max(1, Math.round(W * k));
    c.height = Math.max(1, Math.round(H * k));
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(st.work.art, 0, 0, c.width, c.height);
    const dot = Math.max(9, Math.round(Math.max(c.width, c.height) / 55));
    st.pieces.forEach((p, i) => {
      const on = i === st.selected;
      const x = p.abox.x0 * k;
      const y = p.abox.y0 * k;
      const w = (p.abox.x1 - p.abox.x0) * k;
      const h = (p.abox.y1 - p.abox.y0) * k;
      ctx.save();
      ctx.strokeStyle = on ? "#d6336c" : "#3b5bdb";
      ctx.lineWidth = on ? 3 : 1.5;
      ctx.setLineDash(on ? [] : [6, 4]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      ctx.fillStyle = on ? "#d6336c" : "#3b5bdb";
      ctx.beginPath();
      ctx.arc(x + dot, y + dot, dot, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = `600 ${Math.round(dot * 1.1)}px Rubik, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(i + 1), x + dot, y + dot + 1);
      ctx.restore();
    });
  },

  pickFromOverview(ev) {
    const st = this.state;
    if (!st.work || !st.pieces.length) return;
    const rect = this.els.overview.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * st.work.W;
    const y = ((ev.clientY - rect.top) / rect.height) * st.work.H;
    let best = -1;
    let bestArea = Infinity;
    st.pieces.forEach((p, i) => {
      const a = p.abox;
      const area = (a.x1 - a.x0) * (a.y1 - a.y0);
      if (x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1 && area < bestArea) {
        best = i;
        bestArea = area;
      }
    });
    if (best >= 0) this.select(best);
  },

  select(index) {
    const st = this.state;
    if (!st.pieces[index]) return;
    st.selected = index;
    this.markSelected();
    this.renderOverview();
    this.showSelected();
    this.updateButtons();
  },

  /* Make the selected drawing's layers at preview size, then show them. */
  showSelected() {
    const st = this.state;
    const piece = st.pieces[st.selected];
    if (!piece) {
      st.preview = null;
      this.showPreview();
      return;
    }
    const { w, h } = this.boxSize(piece);
    const s = Math.min(1, this.PREVIEW_SIDE / Math.max(w, h));
    st.preview = { layers: this.renderPiece(piece, s) };
    this.showPreview();
    this.updateSizeNote();
  },

  /* Draw the preview with the chosen layers on the chosen background. */
  showPreview() {
    const st = this.state;
    const e = this.els;
    const bg = this.choice("bg");
    const show = this.choice("show");
    e.bgHint.hidden = bg !== "black";
    e.frame.classList.remove("t-checker", "t-on-dark", "t-on-cream", "t-clean-art__frame--white");
    if (!st.preview) {
      e.canvas.hidden = true;
      e.empty.hidden = false;
      e.empty.textContent = st.work
        ? "No drawing found in this picture. Try turning up the ink strength or the color sensitivity."
        : "Your clean drawing shows up here. Add a scan or photo of your drawings to start.";
      e.sizeNote.textContent = "";
      return;
    }
    e.frame.classList.add({ clear: "t-checker", black: "t-on-dark", cream: "t-on-cream", white: "t-clean-art__frame--white" }[bg] || "t-checker");
    const layers = st.preview.layers;
    const c = e.canvas;
    c.width = layers.w;
    c.height = layers.h;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    if (show !== "ink" && layers.color) ctx.drawImage(layers.color, 0, 0);
    if (show !== "color") ctx.drawImage(this.tint(layers.ink, bg === "black" ? this.CREAM : this.inkHex()), 0, 0);
    c.hidden = false;
    e.empty.hidden = true;
    this.describePreview();
  },

  describePreview() {
    const st = this.state;
    const piece = st.pieces[st.selected];
    if (!piece) return;
    const show = { both: "colors and lines", ink: "lines only", color: "colors only" }[this.choice("show")] || "";
    const bg = { clear: "a see through background", black: "black", cream: "cream", white: "white" }[this.choice("bg")] || "";
    this.els.canvas.setAttribute("aria-label", `Drawing ${st.selected + 1} of ${st.pieces.length}, “${piece.name}”, cleaned: ${show} on ${bg}`);
  },

  updateSizeNote() {
    const st = this.state;
    const piece = st.pieces[st.selected];
    if (!piece) {
      this.els.sizeNote.textContent = "";
      return;
    }
    const o = this.outputSize(piece);
    let text = `This drawing downloads at ${o.w} × ${o.h} px.`;
    if (o.small) text += ` It's narrower than ${this.WEB_WIDTH} px in your photo, so it keeps its full size.`;
    if (o.capped) text += " That's as big as this tool makes a drawing.";
    this.els.sizeNote.textContent = text;
  },

  /* "Ink color" changed (Keep colors off): only the colors on screen change. */
  recolor() {
    this.covers(this.LATER.recolor);
    if (!this.state.analysis) return;
    this.makeWorkArt();
    this.drawThumbs();
    this.renderOverview();
    this.showPreview();
  },

  syncKeep() {
    const e = this.els;
    const keep = e.keep.checked;
    e.colorField.hidden = keep;
    e.svgColors.disabled = !keep;
    e.showColor.disabled = !keep;
    if (!keep && e.showColor.checked) e.showBoth.checked = true;
  },

  includeAll(on) {
    this.state.pieces.forEach((p) => { p.include = on; });
    this.els.pieces.querySelectorAll("li").forEach((li) => {
      li.classList.toggle("is-left-out", !on);
      const box = li.querySelector('input[type="checkbox"]');
      if (box) box.checked = on;
    });
    this.updateButtons();
  },

  updateButtons() {
    const st = this.state;
    const e = this.els;
    const has = !!st.pieces[st.selected];
    const keep = st.analysis ? st.analysis.keep : e.keep.checked;
    e.png.disabled = !has;
    e.inkLayer.disabled = !has;
    e.svg.disabled = !has;
    e.colorLayer.disabled = !has || !keep;
    e.zip.disabled = !st.pieces.some((p) => p.include) || !(e.zipPng.checked || e.zipLayers.checked || e.zipSvg.checked);
  },

  /* ---------- Downloads ---------- */

  /* A drawing at its download size: rendered from the full size photo, then made smaller for the website. */
  output(piece) {
    const sf = this.fullScale(piece);
    const { w } = this.boxSize(piece);
    const web = this.choice("size") === "web";
    // For the website, twice the final size is plenty to make smooth edges from.
    const layers = this.renderPiece(piece, web ? Math.min(sf, (2 * this.WEB_WIDTH) / w) : sf);
    if (!web || layers.w <= this.WEB_WIDTH) return layers;
    const M = StudioCleanArtMath;
    const ink = M.shrink(layers.ink, this.WEB_WIDTH);
    return {
      w: ink.width,
      h: ink.height,
      ink,
      allInk: layers.allInk === layers.ink ? ink : M.shrink(layers.allInk, this.WEB_WIDTH),
      color: layers.color ? M.shrink(layers.color, this.WEB_WIDTH) : null,
    };
  },

  fileName(piece) {
    return StudioFiles.baseName(piece.name || "drawing");
  },

  /* The files for one drawing: kinds from "png", "color", "ink", "svg". */
  async files(piece, out, kinds) {
    const name = this.fileName(piece);
    const list = [];
    for (const kind of kinds) {
      if (kind === "png") {
        list.push({ name: `${name}.png`, blob: await StudioCanvas.toBlob(this.composite(out), "image/png") });
      } else if (kind === "color" && out.color) {
        const r = await StudioCanvas.toWebpOrPng(out.color);
        list.push({ name: `${name}-color.${r.ext}`, blob: r.blob });
      } else if (kind === "ink") {
        const r = await StudioCanvas.toWebpOrPng(out.ink);
        list.push({ name: `${name}-ink.${r.ext}`, blob: r.blob });
      } else if (kind === "svg") {
        list.push({ name: `${name}.svg`, blob: new Blob([this.svg(out, piece.name)], { type: "image/svg+xml" }) });
      }
    }
    return list;
  },

  async downloadOne(kind, button) {
    const st = this.state;
    const e = this.els;
    this.flush();
    const piece = st.pieces[st.selected];
    if (!piece) return;
    await StudioUI.busy(button, e.status, async () => {
      const files = await this.files(piece, this.output(piece), [kind]);
      if (!files.length) return;
      StudioDownload.save(files[0].blob, files[0].name);
      StudioUI.say(e.status, `Downloaded ${files[0].name}.`, "done");
    });
    this.updateButtons();
  },

  async downloadZip() {
    const st = this.state;
    const e = this.els;
    this.flush();
    const chosen = st.pieces.filter((p) => p.include);
    const kinds = [];
    if (e.zipPng.checked) kinds.push("png");
    if (e.zipLayers.checked) kinds.push("color", "ink");
    if (e.zipSvg.checked) kinds.push("svg");
    if (!chosen.length || !kinds.length) {
      StudioUI.say(e.status, chosen.length ? "Pick at least one kind of file for the ZIP." : "Check “In the ZIP” for at least one drawing first.", "error");
      return;
    }
    await StudioUI.busy(e.zip, e.status, async () => {
      const zip = StudioZip.create();
      for (let i = 0; i < chosen.length; i++) {
        StudioUI.say(e.status, `Making drawing ${i + 1} of ${chosen.length}…`);
        await StudioUI.nextFrame();
        const files = await this.files(chosen[i], this.output(chosen[i]), kinds);
        files.forEach((f) => zip.add(f.name, f.blob));
      }
      const name = `${st.pic.name || "drawings"}.zip`;
      StudioDownload.save(await zip.blob(), name);
      StudioUI.say(e.status, `Downloaded ${name} with ${chosen.length === 1 ? "1 drawing" : `${chosen.length} drawings`}.`, "done");
    });
    this.updateButtons();
  },

  /* ---------- SVG ---------- */

  /* How see through a canvas is, as a 0-1 field at w × h. */
  alphaField(canvas, w, h) {
    const c = StudioCanvas.make(w, h);
    const ctx = StudioCanvas.context(c, true);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const out = new Float32Array(w * h);
    for (let p = 0, i = 3; p < out.length; p++, i += 4) out[p] = d[i] / 255;
    return out;
  },

  /* All the ink (lines and filled areas) traced into shapes (black, or the ink color when "Keep
     colors" is off), optionally over a few flat color shapes. Traced at up to 2000 pixels and written
     at the output size. */
  svg(out, title) {
    const keep = this.state.analysis.keep;
    const t = Math.min(1, 2000 / Math.max(out.w, out.h));
    const tw = Math.max(1, Math.round(out.w * t));
    const th = Math.max(1, Math.round(out.h * t));
    const scale = out.w / tw;
    const paths = [];
    if (keep && out.color && this.els.svgColors.checked) {
      // Flat colors don't need as many pixels as the lines.
      const tc = Math.min(1, 1200 / Math.max(out.w, out.h));
      const cw = Math.max(1, Math.round(out.w * tc));
      const ch = Math.max(1, Math.round(out.h * tc));
      paths.push(...this.colorShapes(out.color, cw, ch, out.w / cw));
    }
    const loops = StudioTrace.loops(this.alphaField(out.allInk || out.ink, tw, th), tw, th, 0.5)
      .filter((l) => Math.abs(StudioTrace.area(l)) >= 2)
      .map((l) => StudioTrace.simplify(l, 0.4));
    const d = StudioCleanArtMath.pathData(loops, { scale });
    if (d) paths.push({ d, fill: keep ? "#000000" : this.els.color.value });
    return StudioTrace.svg(paths, out.w, out.h, { title });
  },

  /* The color layer as a few flat color shapes (k-means colors), biggest first. Each shape is grown
     by a pixel so neighbouring colors overlap instead of leaving hairline gaps. */
  colorShapes(color, tw, th, scale) {
    const M = StudioCleanArtMath;
    const c = StudioCanvas.make(tw, th);
    const ctx = StudioCanvas.context(c, true);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(color, 0, 0, tw, th);
    const d = ctx.getImageData(0, 0, tw, th).data;
    const n = tw * th;
    let count = 0;
    for (let p = 0; p < n; p++) if (d[4 * p + 3] >= 128) count += 1;
    if (!count) return [];
    const step = Math.max(1, Math.floor(count / 20000));
    const samples = new Float32Array(3 * Math.ceil(count / step));
    let m = 0;
    for (let p = 0, seen = 0; p < n; p++) {
      if (d[4 * p + 3] < 128) continue;
      if (seen++ % step === 0) {
        samples[3 * m] = d[4 * p];
        samples[3 * m + 1] = d[4 * p + 1];
        samples[3 * m + 2] = d[4 * p + 2];
        m += 1;
      }
    }
    const centers = M.mergeColors(M.kmeans(samples.subarray(0, 3 * m), 8), m);
    if (!centers.length) return [];
    const k = centers.length;
    const cc = Float32Array.from(centers.flatMap((c) => c.slice(0, 3)));
    let labels = new Uint8Array(n).fill(255);
    for (let p = 0, i = 0; p < n; p++, i += 4) {
      if (d[i + 3] < 128) continue;
      let best = 0;
      let bd = Infinity;
      for (let j = 0; j < k; j++) {
        const dr = d[i] - cc[3 * j];
        const dg = d[i + 1] - cc[3 * j + 1];
        const db = d[i + 2] - cc[3 * j + 2];
        const v = dr * dr + dg * dg + db * db;
        if (v < bd) {
          bd = v;
          best = j;
        }
      }
      labels[p] = best;
    }
    labels = M.majority(labels, tw, th);
    // Each color's box, so it's traced on just its own part of the picture.
    const boxes = centers.map(() => ({ x0: tw, y0: th, x1: -1, y1: -1, size: 0 }));
    for (let p = 0; p < n; p++) {
      const j = labels[p];
      if (j === 255) continue;
      const b = boxes[j];
      const x = p % tw;
      const y = (p - x) / tw;
      if (x < b.x0) b.x0 = x;
      if (x > b.x1) b.x1 = x;
      if (y < b.y0) b.y0 = y;
      b.y1 = y;
      b.size += 1;
    }
    const order = centers.map((c, j) => j).sort((a, b) => boxes[b].size - boxes[a].size);
    const shapes = [];
    for (const j of order) {
      const b = boxes[j];
      if (!b.size) continue;
      const x0 = Math.max(0, b.x0 - 3);
      const y0 = Math.max(0, b.y0 - 3);
      const bw = Math.min(tw, b.x1 + 4) - x0;
      const bh = Math.min(th, b.y1 + 4) - y0;
      const mask = new Uint8Array(bw * bh);
      for (let y = 0; y < bh; y++) {
        for (let x = 0, p = (y + y0) * tw + x0; x < bw; x++, p++) if (labels[p] === j) mask[y * bw + x] = 1;
      }
      const field = StudioImage.blur(M.dilate(mask, bw, bh, 1), bw, bh, 0.8);
      const loops = StudioTrace.loops(field, bw, bh, 0.5)
        .filter((l) => Math.abs(StudioTrace.area(l)) >= 12)
        .map((l) => StudioTrace.simplify(l, 0.6));
      const path = M.pathData(loops, { scale, dx: x0 * scale, dy: y0 * scale });
      if (path) shapes.push({ d: path, fill: M.hex(cc[3 * j], cc[3 * j + 1], cc[3 * j + 2]) });
    }
    return shapes;
  },
};
